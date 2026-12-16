import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  buildSamlReauthenticationUrl,
  isSessionReauthenticationDue,
  UserData,
  useUser,
} from "../UserContext";
import * as userHooks from "@/hooks/user/useUsers";
import * as errorBoundaries from "@/utils/errorBoundaries";

jest.mock("@/hooks/user/useUsers", () => ({
  useSSOSessionQuery: jest.fn(),
  useIsLabProvider: jest.fn(),
  useGetLabProviders: jest.fn(),
  useUserCacheUpdates: jest.fn(),
  useInstitutionResolve: jest.fn(),
}));

jest.mock("@/utils/errorBoundaries", () => ({
  ErrorBoundary: ({ children }) => children,
  useErrorHandler: jest.fn(),
  ErrorSeverity: {},
  ErrorCategory: {},
}));

jest.mock("@/utils/optimizedContext", () => ({
  createOptimizedContext: () => {
    const React = require("react");
    const Context = React.createContext(null);
    return {
      Context,
      Provider: Context.Provider,
      useContext: () => React.useContext(Context),
    };
  },
}));

jest.mock("@/utils/dev/logger", () => ({
  __esModule: true,
  default: {
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
  },
}));

global.fetch = jest.fn();

const createTestQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

const createWrapper = (queryClient) => ({ children }) => (
  <QueryClientProvider client={queryClient}>
    <UserData>{children}</UserData>
  </QueryClientProvider>
);

describe("UserData Context", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch.mockReset();

    errorBoundaries.useErrorHandler.mockReturnValue({
      handleError: jest.fn(),
    });

    userHooks.useUserCacheUpdates.mockReturnValue({
      refreshProviderStatus: jest.fn(),
      clearSSOSession: jest.fn(),
    });

    userHooks.useSSOSessionQuery.mockReturnValue({
      data: null,
      isLoading: false,
      error: null,
      refetch: jest.fn(),
    });

    userHooks.useIsLabProvider.mockReturnValue({
      data: { isLabProvider: false },
      isLoading: false,
      error: null,
    });

    userHooks.useGetLabProviders.mockReturnValue({
      data: [],
      isLoading: false,
      error: null,
    });

    userHooks.useInstitutionResolve.mockReturnValue({
      data: null,
      isLoading: false,
      error: null,
    });
  });

  function mockInstitutionalSession(nonce = 'nonce') {
    userHooks.useSSOSessionQuery.mockReturnValue({
      data: { user: { id: 'principal', affiliation: 'pucv.cl' }, logoutNonce: nonce }, refetch: jest.fn(),
    })
    userHooks.useInstitutionResolve.mockReturnValue({
      data: { registered: true, wallet: '0x123', backendUrl: 'https://gateway.example' },
    })
  }

  test("shares one initial lookup with the modal, including failures, and accepts an explicit retry", async () => {
    mockInstitutionalSession()
    let finish
    global.fetch.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const { result, rerender } = renderHook(() => useUser(), { wrapper: createWrapper(createTestQueryClient()) })
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1))
    userHooks.useIsLabProvider.mockReturnValue({ data: { isLabProvider: true } })
    rerender()
    await act(async () => finish({ ok: false, status: 502 }))
    await waitFor(() => expect(result.current.institutionalOnboardingStatus).toBe('unavailable'))
    await act(async () => { await result.current.checkInstitutionalKeyStatus() })
    expect(global.fetch).toHaveBeenCalledTimes(1)
    global.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ stableUserId: 'principal', hasCredential: false }) })
    await act(async () => { await result.current.checkInstitutionalKeyStatus(true) })
    expect(global.fetch).toHaveBeenCalledTimes(2)
    expect(result.current.institutionalOnboardingStatus).toBe('required')
  })

  test("discards a missing-passkey result when the ceremony succeeds", async () => {
    mockInstitutionalSession()
    global.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ stableUserId: 'principal', hasCredential: false }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ stableUserId: 'principal', hasCredential: true }) })
    const { result } = renderHook(() => useUser(), { wrapper: createWrapper(createTestQueryClient()) })
    await waitFor(() => expect(result.current.institutionalOnboardingStatus).toBe('required'))
    act(() => result.current.handleOnboardingComplete())
    await act(async () => { await result.current.checkInstitutionalKeyStatus() })
    expect(result.current.institutionalOnboardingStatus).toBe('completed')
    expect(global.fetch).toHaveBeenCalledTimes(2)
  })

  test("aborts pending checks on logout and does not reopen the modal", async () => {
    mockInstitutionalSession()
    let finish
    global.fetch.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const { result } = renderHook(() => useUser(), { wrapper: createWrapper(createTestQueryClient()) })
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1))
    const { signal } = global.fetch.mock.calls[0][1]
    global.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ success: true }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ user: null }) })
    await act(async () => {
      const logout = result.current.logoutSSO()
      finish({ ok: false })
      expect(await logout).toBe(true)
      userHooks.useSSOSessionQuery.mockReturnValue({ data: { user: null, isSSO: false } })
    })
    expect(signal.aborted).toBe(true)
    expect(result.current.showOnboardingModal).toBe(false)
    expect(global.fetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/onboarding/webauthn/key-status', '/api/auth/logout', '/api/auth/sso/session',
    ])
  })

  test.each([403, 200])("refuses to report an unconfirmed logout (HTTP %i)", async status => {
    userHooks.useSSOSessionQuery.mockReturnValue({
      data: { user: { id: 'principal' }, logoutNonce: 'nonce' }, refetch: jest.fn(),
    })
    const { result } = renderHook(() => useUser(), { wrapper: createWrapper(createTestQueryClient()) })
    global.fetch.mockResolvedValueOnce({ ok: status === 200, status, json: async () => ({ success: true }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ user: { id: 'principal' } }) })
    await act(async () => { expect(await result.current.logoutSSO()).toBe(false) })
    expect(result.current.isSSO).toBe(true)
  })

  test("provides default unauthenticated state", () => {
    const queryClient = createTestQueryClient();
    const { result } = renderHook(() => useUser(), {
      wrapper: createWrapper(queryClient),
    });

    expect(result.current.user).toBeNull();
    expect(result.current.isSSO).toBeUndefined();
    expect(result.current.isLoggedIn).toBe(false);
    expect(result.current.isLoading).toBe(true);
  });

  test("hydrates institutional SSO user data", async () => {
    userHooks.useSSOSessionQuery.mockReturnValue({
      data: {
        user: {
          name: "Test User",
          email: "test@uned.es",
          affiliation: "uned.es",
          organizationName: "UNED",
        },
        isSSO: true,
      },
      isLoading: false,
      error: null,
      refetch: jest.fn(),
    });

    const queryClient = createTestQueryClient();
    const { result } = renderHook(() => useUser(), {
      wrapper: createWrapper(queryClient),
    });

    await waitFor(() => {
      expect(result.current.isSSO).toBe(true);
      expect(result.current.isLoggedIn).toBe(true);
      expect(result.current.user).toMatchObject({
        name: "Test User",
        email: "test@uned.es",
        institutionName: "UNED",
      });
    });
  });

  test("marks provider state from provider query", async () => {
    userHooks.useSSOSessionQuery.mockReturnValue({
      data: {
        user: {
          name: "Faculty User",
          email: "faculty@example.edu",
          affiliation: "example.edu",
        },
        isSSO: true,
      },
      isLoading: false,
      error: null,
      refetch: jest.fn(),
    });

    userHooks.useIsLabProvider.mockReturnValue({
      data: { isLabProvider: true },
      isLoading: false,
      error: null,
    });

    const queryClient = createTestQueryClient();
    const { result } = renderHook(() => useUser(), {
      wrapper: createWrapper(queryClient),
    });

    await waitFor(() => {
      expect(result.current.isProvider).toBe(true);
      expect(result.current.isLoggedIn).toBe(true);
    });
  });

  test("detects the backend credential margin and preserves the current route", () => {
    const now = Date.now();
    const session = {
      institutionalBackendSessionToken: "session-token",
      institutionalBackendSessionExpiresAt: now + 60 * 60 * 1000,
      institutionalReauthenticationAt: now + 60 * 1000,
    };

    expect(isSessionReauthenticationDue(session, now)).toBe(true);
    expect(isSessionReauthenticationDue({
      ...session,
      institutionalReauthenticationAt: now + 6 * 60 * 1000,
    }, now)).toBe(false);
    expect(buildSamlReauthenticationUrl({
      origin: "https://marketplace.example",
      pathname: "/dashboard",
      search: "?tab=reservations",
      hash: "#upcoming",
    })).toBe(
      "https://marketplace.example/api/auth/sso/saml2/login?returnTo=%2Fdashboard%3Ftab%3Dreservations%23upcoming",
    );
  });
});
