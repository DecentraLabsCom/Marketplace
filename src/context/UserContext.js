"use client";
import { useMemo, useState, useEffect, useCallback, useContext, useRef } from 'react'
import PropTypes from 'prop-types'
import { useQueryClient } from '@tanstack/react-query'
import { 
  useSSOSessionQuery, 
  useIsLabProvider, 
  useGetLabProviders,
  useUserCacheUpdates,
} from '@/hooks/user/useUsers'
import { useInstitutionRegistration } from '@/hooks/user/useInstitutionRegistration'
import { providerQueryKeys } from '@/utils/hooks/queryKeys'
import { useErrorHandler } from '@/utils/errorBoundaries'
import UserAreaBoundary from '@/components/auth/UserAreaBoundary'
import { createOptimizedContext } from '@/utils/optimizedContext'
import devLog from '@/utils/dev/logger'
import { createKeyStatusReader } from '@/utils/onboarding/keyStatusReader'
import {
    markBrowserCredentialAdvisoryDismissed,
    markBrowserCredentialVerified,
} from '@/utils/onboarding/browserCredentialMarker'
import {
    MARKETPLACE_SAML_REAUTH_MARGIN_SECONDS,
    resolveSessionReauthenticationAt,
} from '@/utils/auth/sessionConfig'

export function isSessionReauthenticationDue(sessionData, now = Date.now()) {
    const reauthenticationAt = resolveSessionReauthenticationAt(sessionData)
    return reauthenticationAt !== null
        && reauthenticationAt - now <= MARKETPLACE_SAML_REAUTH_MARGIN_SECONDS * 1000
}

export function buildSamlReauthenticationUrl(locationLike) {
    const currentPath = `${locationLike.pathname}${locationLike.search}${locationLike.hash}`
    const loginUrl = new URL('/api/auth/sso/saml2/login', locationLike.origin)
    loginUrl.searchParams.set('returnTo', currentPath)
    return loginUrl.toString()
}

// Create optimized context with automatic memoization
const { Context: UserContextInternal, Provider: OptimizedUserProvider, useContext: useUserContext } =
  createOptimizedContext('UserContext');

/**
 * Get the institution display name from SAML attributes
 * @param {Object} userData - User data from SAML assertion
 * @returns {string} Institution identifier (e.g., "UNED" from organizationName or "uned.es" -> "UNED" from affiliation)
 */
function getInstitutionName(userData) {
    // First priority: use organizationName if available (more direct)
    if (typeof userData.organizationName === 'string' && userData.organizationName) {
        return userData.organizationName.toUpperCase();
    }
    
    // Fallback: extract from affiliation domain
    if (typeof userData.affiliation === 'string' && userData.affiliation) {
        return userData.affiliation.split('.')[0].toUpperCase();
    }

    if (typeof userData.institutionName === 'string' && userData.institutionName) {
        return userData.institutionName;
    }
    
    return null;
}

/**
 * Core user data provider component with React Query integration
 * Manages user state, SSO authentication, and provider status
 * @param {Object} props
 * @param {React.ReactNode} props.children - Child components to wrap with user context
 * @returns {JSX.Element} Provider with user data and authentication state
 */
function UserDataCore({ children }) {
    const queryClient = useQueryClient();
    const { handleError: originalHandleError } = useErrorHandler();
    // undefined = unknown/initializing until the SSO session resolves
    const [isSSO, setIsSSO] = useState(undefined);
    const [user, setUser] = useState(null);
    const logoutPending = useRef(false)
    const [isLoggingOut, setIsLoggingOut] = useState(false);
    // Institutional onboarding state (WebAuthn credential at IB)
    const [institutionalOnboardingStatus, setInstitutionalOnboardingStatus] = useState(null); // null, 'pending', 'required', 'completed', 'advisory', 'no_backend', 'unavailable'
    const [showOnboardingModal, setShowOnboardingModal] = useState(false);
    const [isAddingPasskey, setIsAddingPasskey] = useState(false);
    const onboardingStableUserIdRef = useRef(null);
    const samlReauthenticationStartedRef = useRef(false);

    // React Query hooks for data fetching
    const { 
        data: ssoData, 
        isLoading: ssoLoading,
        error: ssoError,
        refetch: refetchSSO
    } = useSSOSessionQuery({
        enabled: !isLoggingOut, // Disable completely during logout
        refetchOnWindowFocus: !isLoggingOut, // Disable window focus refetch during logout
        refetchInterval: isLoggingOut ? false : 30000, // Disable interval during logout
        retry: isLoggingOut ? false : 1, // Disable retries during logout
    });

    // Handle SSO login callback - force immediate refetch when returning from IdP
    useEffect(() => {
        const urlParams = new URLSearchParams(window.location.search);
        if (urlParams.get('sso_login') === '1') {
            // Clear the URL parameter
            const newUrl = new URL(window.location);
            newUrl.searchParams.delete('sso_login');
            window.history.replaceState({}, '', newUrl);
            
            // Force immediate refetch of SSO session data
            refetchSSO();
        }
    }, [queryClient, refetchSSO]);

    const institutionDomain = ssoData?.user?.affiliation || ssoData?.user?.schacHomeOrganization || null
    const { institutionRegistrationStatus, institutionRegistrationWallet, institutionBackendUrl, retryInstitution } =
        useInstitutionRegistration(isSSO && !isLoggingOut, ssoData?.user, institutionDomain)

    // The nonce changes on a new login, even for the same account. Do not key
    // this effect on the entire profile, which changes as wallet data arrives.
    const sessionKey = ssoData?.logoutNonce || ssoData?.user?.id || ssoData?.user?.eduPersonPrincipalName
    const keyReader = useMemo(() => {
        if (!isSSO || !sessionKey || !institutionBackendUrl || !institutionDomain) return null
        return createKeyStatusReader(institutionDomain)
    }, [isSSO, sessionKey, institutionDomain, institutionBackendUrl])

    const checkInstitutionalKeyStatus = useCallback(async (refresh = false) => {
        if (!keyReader || logoutPending.current) return null
        const result = await keyReader.read(refresh)
        if (!result || logoutPending.current) return null
        onboardingStableUserIdRef.current = result.stableUserId || null
        setInstitutionalOnboardingStatus(result.status)
        if (result.status === 'completed') setShowOnboardingModal(false)
        return result
    }, [keyReader])

    useEffect(() => {
        let active = true
        setInstitutionalOnboardingStatus(null)
        setShowOnboardingModal(false)
        setIsAddingPasskey(false)
        onboardingStableUserIdRef.current = null
        if (!keyReader) return
        checkInstitutionalKeyStatus().then(result => {
            if (active && result && result.status !== 'completed') setShowOnboardingModal(true)
        })
        return () => {
            active = false
            keyReader.cancel()
        }
    }, [keyReader, checkInstitutionalKeyStatus])

    // Reauthenticate against the backend credential horizon. Activity triggers
    // the redirect so an idle user is not interrupted by a timer.
    useEffect(() => {
        const reauthenticationAt = resolveSessionReauthenticationAt(user)
        if (isLoggingOut || !isSSO || !reauthenticationAt) {
            samlReauthenticationStartedRef.current = false;
            return undefined;
        }

        const startReauthentication = () => {
            if (samlReauthenticationStartedRef.current) return;
            samlReauthenticationStartedRef.current = true;
            devLog.log('[SAML] Reauthentication required before SSO session expiry');
            window.location.assign(buildSamlReauthenticationUrl(window.location));
        };
        const handleActivity = (event) => {
            if (logoutPending.current || event.target?.closest?.('[data-sso-logout]')) return
            if (isSessionReauthenticationDue(user)) {
                startReauthentication();
            }
        };
        const events = ['pointerdown', 'keydown', 'touchstart'];
        events.forEach((eventName) => window.addEventListener(eventName, handleActivity, { passive: true }));
        return () => events.forEach((eventName) => window.removeEventListener(eventName, handleActivity));
    }, [
        isLoggingOut,
        isSSO,
        user?.institutionalReauthenticationAt,
        user?.institutionalBackendSessionExpiresAt,
        user?.samlAssertionExpiresAt,
    ]);

    const currentIsSSO = !isLoggingOut && Boolean(ssoData?.user);
    const address = institutionRegistrationWallet || null;
    const isConnected = Boolean(address);

    const { 
        data: providerStatus, 
        isLoading: isProviderLoading,
        error: providerError 
    } = useIsLabProvider(address, {
        isSSO: currentIsSSO, // Pass explicitly to avoid context dependency
        enabled: currentIsSSO && Boolean(address),
        retry: false, // Don't retry failed provider status queries
    });

    // Get provider details only if user is a provider
    const { data: providersData } = useGetLabProviders({
        isSSO: currentIsSSO, // Pass explicitly to avoid context dependency
        enabled: currentIsSSO && Boolean(providerStatus?.isLabProvider), // Only fetch if user is confirmed provider
        staleTime: 10 * 60 * 1000, // 10 minutes for provider list
    });

    // Cache update utilities
    const { refreshProviderStatus: refreshProviderStatusFromCache, clearSSOSession } = useUserCacheUpdates();

    // Safe error handler wrapper
    const handleError = useCallback((error, context = {}) => {
        // Skip null/undefined errors
        if (!error) {
            return;
        }

        // Skip empty error objects (common with React Query in certain scenarios)
        if (typeof error === 'object' && Object.keys(error).length === 0) {
            return;
        }

        // Skip errors that are just empty strings or meaningless
        if (typeof error === 'string' && error.trim() === '') {
            return;
        }

        // For React Query errors, check if there's meaningful content
        if (typeof error === 'object') {
            const hasMessage = error.message && error.message.trim().length > 0;
            const hasName = error.name && error.name.trim().length > 0;
            const hasCode = error.code !== undefined;
            const hasResponse = error.response !== undefined;
            
            // If it's an object but has no meaningful error information, skip it
            if (!hasMessage && !hasName && !hasCode && !hasResponse) {
                return;
            }
        }

        // If we get here, it's a legitimate error worth reporting
        originalHandleError(error, context);
    }, [originalHandleError]);

      // Computed values
      const isProvider = Boolean(providerStatus?.isLabProvider ?? user?.isProvider);
      const isLoggedIn = Boolean(user) && isSSO;
    const hasIncompleteData = isLoggedIn && (isProviderLoading || ssoLoading);
    
    // Combined loading state - wait for SSO session resolution to prevent early redirects
    const isAuthInitializing = isSSO === undefined;
    const isLoading =
        ssoLoading ||
        isAuthInitializing ||
        (Boolean(address) && isProviderLoading);

    // Combined effect to handle both SSO and provider data with proper name priority
    useEffect(() => {
        // Only log during important state changes for cleaner debugging
        const hasSSO = ssoData && (ssoData.user || ssoData.isSSO === false);
        if (isLoggingOut || hasSSO) {
            devLog.log('📊 UserContext useEffect triggered:', {
                isLoggingOut,
                ssoData: ssoData ? { hasUser: !!ssoData.user, isSSO: ssoData.isSSO } : null,
                address,
                hasProviderStatus: !!providerStatus
            });
        }
        
        // Don't update state during logout process
        if (isLoggingOut) {
            devLog.log('🚫 Skipping useEffect - logout in progress');
            return;
        }
        
        let updatedUser = {};
        let shouldUpdate = false;

        // Handle SSO session data - authentication is institutional-only.
        if (ssoData) {

            
            // Only update isSSO if it has changed to prevent infinite loops
            const newIsSSO = Boolean(ssoData.user);
            if (isSSO !== newIsSSO) {
                setIsSSO(newIsSSO);
            }
            
            if (ssoData.user) {
                updatedUser = {
                    ...updatedUser,
                    ...ssoData.user,
                    // Use the best available institution name from SAML attributes
                    institutionName: getInstitutionName(ssoData.user),
                    address
                };
                shouldUpdate = true;
                devLog.log('👤 Will update user with SSO data');
            } else if (ssoData.isSSO === false || ssoData.user === null) {
                devLog.log('🚪 SSO data indicates logout or no SSO session');
                
                // Only update isSSO if it has changed
                if (isSSO !== false) {
                    setIsSSO(false);
                }
                
                setUser(null);
                return;
            }
        }

        // Provider state is resolved against the institution-managed wallet.
        if (address && providerStatus) {
            updatedUser = {
                ...updatedUser,
                address,
                isProvider: providerStatus.isLabProvider
            };
            
            // Get provider name from providers list if available
            if (providerStatus.isLabProvider && Array.isArray(providersData?.providers)) {
                const providerInfo = providersData.providers.find(p => 
                    typeof p?.account === 'string' && p.account.toLowerCase() === address.toLowerCase()
                );
                if (providerInfo?.name) {
                    updatedUser.name = providerInfo.name;
                }
            }
            
            // If no provider name and SSO name available, use SSO name as fallback
            if (!updatedUser.name && ssoData?.user?.name) {
                updatedUser.name = ssoData.user.name;
            }
            
            shouldUpdate = true;
        }

        // Keep the SSO profile even before the institution wallet is resolved.
        if (ssoData?.user && !address) {
            updatedUser = {
                ...ssoData.user,
                // Use the best available institution name from SAML attributes
                institutionName: getInstitutionName(ssoData.user),
                address: null,
                isProvider: false,
            };
            shouldUpdate = true;
        }

        // Update user state only if there are changes
        if (shouldUpdate) {
            setUser(prev => {
                // Deep comparison to avoid unnecessary updates
                if (JSON.stringify(prev) !== JSON.stringify(updatedUser)) return updatedUser;
                return prev;
            });
        }
    }, [ssoData, address, providerStatus, providersData?.providers, isLoggingOut, isSSO]);

    useEffect(() => {
        if (address) {
            queryClient.invalidateQueries({
                queryKey: providerQueryKeys.isLabProvider(address)
            });
            return;
        }

        queryClient.removeQueries({
            queryKey: ['providers', 'isLabProvider'],
            exact: false,
        });
    }, [address, queryClient]);

    // Handle errors
    useEffect(() => {
        if (ssoError) {
            handleError(ssoError, { context: 'SSO session fetch' });
        }
        if (providerError) {
            handleError(providerError, { context: 'Provider status fetch' });
        }
    }, [ssoError, providerError, handleError]);

    // Refresh provider status function
    const refreshProviderStatus = useCallback(async () => {
        if (!address) return;
        
        try {
            await refreshProviderStatusFromCache(address);
        } catch (error) {
            handleError(error, { context: 'Refresh provider status' });
        }
    }, [address, refreshProviderStatusFromCache, handleError]);

    // Do not announce a successful logout until the server confirms the session is gone.
    const logoutSSO = useCallback(async () => {
        if (logoutPending.current) return false
        logoutPending.current = true
        keyReader?.cancel()
        setIsLoggingOut(true)
        setShowOnboardingModal(false)
        try {
            const response = await fetch('/api/auth/logout', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': ssoData?.logoutNonce || '' },
                credentials: 'include',
            })
            if (!response.ok && response.status !== 401) throw new Error('Logout rejected')
            const verify = await fetch('/api/auth/sso/session', {
                method: 'GET', credentials: 'include', cache: 'no-store',
            })
            if (!verify.ok) throw new Error('Session verification failed')
            const session = await verify.json()
            if (session?.user !== null || session.isSSO) throw new Error('Logout not confirmed')
            clearSSOSession()
            setIsSSO(false)
            setUser(null)
            return true
        } catch {
            // Recover the authoritative account and nonce for a later retry.
            await Promise.resolve(refetchSSO()).catch(() => {})
            return false
        } finally {
            logoutPending.current = false
            setIsLoggingOut(false)
        }
    }, [keyReader, clearSSOSession, ssoData?.logoutNonce, refetchSSO])

    // Institutional onboarding handlers
    const resolveBrowserMarkerIdentity = useCallback(() => ({
        stableUserId:
            onboardingStableUserIdRef.current ||
            user?.schacPersonalUniqueCode ||
            user?.personalUniqueCode ||
            user?.personal_unique_code ||
            null,
        institutionId: institutionDomain || null,
    }), [user, institutionDomain]);

    const markBrowserPasskeyVerified = useCallback(() => {
        const markerIdentity = resolveBrowserMarkerIdentity();
        if (!markerIdentity.stableUserId) return;
        markBrowserCredentialVerified(markerIdentity);
    }, [resolveBrowserMarkerIdentity]);

    const dismissBrowserAdvisory = useCallback(() => {
        const markerIdentity = resolveBrowserMarkerIdentity();
        if (!markerIdentity.stableUserId) return;
        markBrowserCredentialAdvisoryDismissed(markerIdentity);
    }, [resolveBrowserMarkerIdentity]);

    const handleOnboardingComplete = useCallback(() => {
        devLog.log('[InstitutionalOnboarding] Onboarding completed successfully');
        keyReader?.cancel()
        markBrowserPasskeyVerified();
        setIsAddingPasskey(false);
        setInstitutionalOnboardingStatus('completed');
        setShowOnboardingModal(false);
    }, [keyReader, markBrowserPasskeyVerified]);

    const handleOnboardingSkip = useCallback(() => {
        devLog.log('[InstitutionalOnboarding] User skipped onboarding');
        setIsAddingPasskey(false);
        setInstitutionalOnboardingStatus('pending');
        setShowOnboardingModal(false);
    }, []);

    const openOnboardingModal = useCallback(() => {
        if (institutionalOnboardingStatus === 'no_backend') return;
        setIsAddingPasskey(false);
        if (institutionalOnboardingStatus === 'completed') {
            setInstitutionalOnboardingStatus('advisory');
        }
        setShowOnboardingModal(true);
    }, [institutionalOnboardingStatus]);

    const openPasskeyRegistration = useCallback(() => {
        if (institutionRegistrationStatus !== 'registered') return;
        setIsAddingPasskey(true);
        setShowOnboardingModal(true);
    }, [institutionRegistrationStatus]);

    const closeOnboardingModal = useCallback(() => {
        if (institutionalOnboardingStatus === 'advisory') {
            dismissBrowserAdvisory();
        }
        if (institutionalOnboardingStatus === 'completed') {
            markBrowserPasskeyVerified();
        }
        setIsAddingPasskey(false);
        setShowOnboardingModal(false);
    }, [dismissBrowserAdvisory, institutionalOnboardingStatus, markBrowserPasskeyVerified]);

    const providerAuthURI = Array.isArray(providersData?.providers) && address
        ? providersData.providers.find(provider => typeof provider?.account === 'string'
            && provider.account.toLowerCase() === address.toLowerCase())?.authURI || ''
        : ''

    const value = {
        // User state
        user,
        isSSO,
        isProvider,
        isProviderLoading, // Only provider loading, not combined with SSO
        isLoggedIn,
        isLoggingOut,
        isConnected,
        address,
        hasIncompleteData,
        isLoading,
        
        // Institutional onboarding state
        institutionalOnboardingStatus,
        checkInstitutionalKeyStatus,
        retryInstitution,
        showOnboardingModal,
        isAddingPasskey,
        needsInstitutionalOnboarding: institutionalOnboardingStatus === 'required' || institutionalOnboardingStatus === 'pending',
        isInstitutionallyOnboarded: institutionalOnboardingStatus === 'completed' || institutionalOnboardingStatus === 'advisory',
        institutionRegistrationStatus,
        institutionRegistrationWallet,
        institutionBackendUrl,
        institutionDomain,
        providerAuthURI,
        isInstitutionRegistered: institutionRegistrationStatus === 'registered',
        isInstitutionRegistrationLoading: institutionRegistrationStatus === 'checking',
        
        // Actions
        refreshProviderStatus,
        logoutSSO,
        
        // Institutional onboarding actions
        openOnboardingModal,
        openPasskeyRegistration,
        closeOnboardingModal,
        handleOnboardingComplete,
        handleOnboardingSkip,
        
        // Error handling
        handleError,
    };

    return (
        <OptimizedUserProvider value={value}>
            {children}
        </OptimizedUserProvider>
    );
}

/**
 * User data provider with error boundary
 * Main export for user context with error handling wrapper
 * @param {Object} props
 * @param {React.ReactNode} props.children - Child components to wrap with user context
 * @returns {JSX.Element} User context provider wrapped with error boundary
 */
export function UserData({ children }) {
    return (
        <UserAreaBoundary area="account">
            <UserDataCore>
                {children}
            </UserDataCore>
        </UserAreaBoundary>
    );
}

/**
 * Hook to access user context data
 * Provides user state, authentication status, and user management functions
 * @returns {Object} User context data including address, SSO status, and helper functions
 * @returns {string|null} returns.address - Institution-managed wallet address when registered
 * @returns {boolean} returns.isConnected - Whether an institution-managed wallet is available
 * @returns {boolean} returns.isSSO - Whether user is authenticated via SSO
 * @returns {Object|null} returns.user - User data object
 * @returns {boolean} returns.isLoading - General loading state for user data
 * @returns {string|null} returns.institutionalOnboardingStatus - Status: null, 'pending', 'required', 'completed', 'advisory', 'no_backend', 'unavailable', 'error'
 * @returns {boolean} returns.showOnboardingModal - Whether to show the onboarding modal
 * @returns {boolean} returns.needsInstitutionalOnboarding - Whether user needs institutional onboarding
 * @returns {boolean} returns.isInstitutionallyOnboarded - Whether user has completed institutional onboarding
 * @returns {string|null} returns.institutionRegistrationStatus - Status: null, 'checking', 'registered', 'unregistered', 'error'
 * @returns {string|null} returns.institutionRegistrationWallet - Wallet address if institution is registered
 * @returns {string} returns.providerAuthURI - Provider auth endpoint from the on-chain registry
 * @returns {boolean} returns.isInstitutionRegistered - Whether institution is registered
 * @returns {boolean} returns.isInstitutionRegistrationLoading - Whether institution registration check is in progress
 * @returns {Function} returns.refreshProviderStatus - Function to refresh provider status
 * @returns {Function} returns.openOnboardingModal - Function to open the onboarding modal
 * @returns {Function} returns.closeOnboardingModal - Function to close the onboarding modal
 * @returns {Function} returns.handleOnboardingComplete - Callback for when onboarding completes
 * @returns {Function} returns.handleOnboardingSkip - Callback for when user skips onboarding
 * @throws {Error} When used outside of UserData provider
 */
export function useUser() {
    const context = useUserContext();
    if (!context) {
        throw new Error('useUser must be used within a UserData provider');
    }
    return context;
}

/**
 * Optional user hook for utilities that can work without the provider being mounted.
 * Use this in helpers that can gracefully fall back (e.g., analytics, routing helpers) and
 * keep `useUser` for components that require the presence of the provider.
 * Returns null when the context isn't available instead of throwing.
 */
export function useOptionalUser() {
    return useContext(UserContextInternal) || null;
}

// PropTypes
UserDataCore.propTypes = {
    children: PropTypes.node.isRequired
}

UserData.propTypes = {
    children: PropTypes.node.isRequired
}

