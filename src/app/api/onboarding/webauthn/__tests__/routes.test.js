/** @jest-environment node */

jest.mock('@/utils/api/gatewayProxy', () => ({
  institutionalBackendFetch: jest.fn(),
}))

jest.mock('@/utils/onboarding/serverOnboarding', () => ({
  createOnboardingBackendHeaders: jest.fn(),
  getOnboardingContext: jest.fn(),
  OnboardingContextError: class OnboardingContextError extends Error {},
  publicOnboardingMeta: jest.fn(() => ({ stableUserId: 'user-1', institutionId: 'example.edu' })),
}))

jest.mock('@/utils/security/publicError', () => ({
  publicErrorResponse: jest.fn(({ status, code, message, error }) => Response.json({
    status,
    code,
    message,
    loggedError: error?.message,
  }, { status })),
}))

import { institutionalBackendFetch } from '@/utils/api/gatewayProxy'
import {
  createOnboardingBackendHeaders,
  getOnboardingContext,
} from '@/utils/onboarding/serverOnboarding'
import { publicErrorResponse } from '@/utils/security/publicError'
import { GET as getKeyStatus } from '../key-status/route'
import { POST as postOptions } from '../options/route'

const context = {
  backendUrl: 'https://backend.example.edu',
  stableUserId: 'user-1',
  institutionId: 'example.edu',
  payload: { stableUserId: 'user-1', institutionId: 'example.edu' },
}

describe('institutional WebAuthn proxy routes', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    getOnboardingContext.mockResolvedValue(context)
    createOnboardingBackendHeaders.mockResolvedValue({ Authorization: 'Bearer server-token' })
  })

  test('preserves local circuit cooldown and correlates the request before forwarding', async () => {
    institutionalBackendFetch.mockRejectedValueOnce(Object.assign(new Error('circuit'), {
      code: 'INSTITUTIONAL_CIRCUIT_OPEN', retryAfter: 60, status: 503,
    }))
    const response = await getKeyStatus()
    expect(response.status).toBe(503)
    const id = institutionalBackendFetch.mock.calls[0][1].headers['X-Correlation-ID']
    expect(id).toMatch(/^[a-f0-9-]{36}$/)
    expect(publicErrorResponse).toHaveBeenCalledWith(expect.objectContaining({
      correlationId: id, headers: { 'Retry-After': '60' }, institutionId: 'example.edu',
    }))
  })

  test('records the upstream status when key-status is unavailable', async () => {
    institutionalBackendFetch.mockResolvedValue(new Response('{}', { status: 404 }))

    const response = await getKeyStatus()

    expect(response.status).toBe(502)
    expect(publicErrorResponse).toHaveBeenCalledWith(expect.objectContaining({
      code: 'ONBOARDING_STATUS_UNAVAILABLE',
      error: new Error('Institutional onboarding backend responded with status 404'),
    }))
  })

  test('records the upstream status when options preparation is unavailable', async () => {
    institutionalBackendFetch.mockResolvedValue(new Response('{}', { status: 403 }))

    const response = await postOptions()

    expect(response.status).toBe(502)
    expect(publicErrorResponse).toHaveBeenCalledWith(expect.objectContaining({
      code: 'ONBOARDING_OPTIONS_UNAVAILABLE',
      error: new Error('Institutional onboarding backend responded with status 403'),
    }))
  })

  test('keeps an explicit no-credential key-status response as not onboarded', async () => {
    institutionalBackendFetch.mockResolvedValue(new Response('{"hasCredential":false}', { status: 200 }))

    const response = await getKeyStatus()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      stableUserId: 'user-1',
      institutionId: 'example.edu',
      hasCredential: false,
      hasPlatformCredential: null,
    })
    expect(publicErrorResponse).not.toHaveBeenCalled()
  })
})
