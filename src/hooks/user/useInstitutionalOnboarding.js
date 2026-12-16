/**
 * React hook for institutional onboarding flow
 * 
 * Manages the WebAuthn credential registration process with the 
 * Institutional Backend (IB) for SSO users.
 * 
 * @module hooks/useInstitutionalOnboarding
 */

import { useState, useCallback, useRef, useEffect } from 'react'
import { useUser } from '@/context/UserContext'
import devLog from '@/utils/dev/logger'
import {
  markBrowserCredentialVerified,
} from '@/utils/onboarding/browserCredentialMarker'
import { emitPopupBlockedEvent, createPopupBlockedError } from '@/utils/browser/popupBlockerGuidance'

/**
 * Onboarding flow states
 * @readonly
 * @enum {string}
 */
export const OnboardingState = {
  IDLE: 'idle',
  CHECKING: 'checking',
  NOT_NEEDED: 'not_needed',
  REQUIRED: 'required',
  INITIATING: 'initiating',
  REDIRECTING: 'redirecting',
  AWAITING_COMPLETION: 'awaiting_completion',
  POLLING: 'polling',
  COMPLETED: 'completed',
  FAILED: 'failed',
  NO_BACKEND: 'no_backend',
  STATUS_UNAVAILABLE: 'status_unavailable',
}

const isSessionWarmupError = (status, message) => {
  const normalized = String(message || '').toLowerCase()
  if (status !== 401 && status !== 403) return false
  return (
    normalized.includes('sso session required') ||
    normalized.includes('institutional onboarding')
  )
}

function clearStoredCeremony() {
  try {
    sessionStorage.removeItem('onboarding_session')
  } catch {
    // Browsers may deny access to storage. The active ceremony also lives in memory.
  }
}

const ONBOARDING_POPUP_MESSAGE_TYPE = 'institutional-onboarding'

const resolvePopupCeremonyUrl = (ceremonyUrl) => {
  if (typeof window === 'undefined') return ceremonyUrl
  try {
    const normalized = new URL(ceremonyUrl, window.location.origin)
    if (!normalized.searchParams.has('parentOrigin')) {
      normalized.searchParams.set('parentOrigin', window.location.origin)
    }
    return normalized.toString()
  } catch {
    return ceremonyUrl
  }
}

const ONBOARDING_POPUP_FEATURES = 'width=580,height=720'

/**
 * Hook for managing institutional onboarding
 * 
 * @param {Object} options - Hook options
 * @param {boolean} [options.autoCheck=false] - Auto-check status on mount
 * @param {boolean} [options.autoPoll=true] - Auto-poll for completion after redirect
 * @param {number} [options.pollInterval=2000] - Polling interval in ms
 * @param {number} [options.pollTimeout=120000] - Max polling time in ms
 * @returns {Object} Onboarding state and controls
 */
export function useInstitutionalOnboarding({
  autoCheck = false,
  autoPoll = true,
  pollInterval = 2000,
  pollTimeout = 120000,
} = {}) {
  const { isSSO, isLoggingOut, user, institutionBackendUrl, institutionDomain,
    institutionRegistrationStatus, checkInstitutionalKeyStatus } = useUser()
  
  const [state, setState] = useState(OnboardingState.IDLE)
  const [error, setError] = useState(null)
  const [supportReference, setSupportReference] = useState(null)
  const [sessionData, setSessionData] = useState(null)
  const [isOnboarded, setIsOnboarded] = useState(null) // null = unknown
  // keyStatus reflects IB + local-browser presence for passkeys
  // { hasCredential: boolean, hasPlatformCredential: boolean|null }
  const [keyStatus, setKeyStatus] = useState(null)
  
  const optionsControllerRef = useRef(null)
  const pollControllerRef = useRef(null)
  const awaitCompletionRef = useRef(null)
  const sessionDataRef = useRef(null)

  const markBrowserCredentialSeen = useCallback((session = null) => {
    const markerPayload = {
      stableUserId:
        session?.stableUserId ||
        user?.schacPersonalUniqueCode ||
        user?.personalUniqueCode ||
        user?.personal_unique_code ||
        null,
      institutionId: session?.institutionId || institutionDomain || null,
    }
    if (!markerPayload.stableUserId) return
    markBrowserCredentialVerified(markerPayload)
  }, [user, institutionDomain])

  /**
   * Check if user needs onboarding.
   * Uses the authenticated same-origin Marketplace proxy.
   */
  const checkOnboardingStatus = useCallback(async (refresh = true) => {
    if (!isSSO || !user || isLoggingOut) {
      setState(OnboardingState.NOT_NEEDED)
      return { needed: false, reason: 'Not SSO user' }
    }

    if (!institutionBackendUrl && institutionRegistrationStatus !== 'error') {
      setState(OnboardingState.NO_BACKEND)
      setIsOnboarded(false)
      return { needed: false, reason: 'No backend configured', noBackend: true }
    }

    setState(OnboardingState.CHECKING)
    setError(null)
    const result = institutionBackendUrl ? await checkInstitutionalKeyStatus(refresh === true) : { status: 'unavailable' }
    if (!result) return { needed: false, reason: 'Session changed' }
    setSupportReference(result.correlationId || null)
    if (result.status === 'unavailable') {
      setState(OnboardingState.STATUS_UNAVAILABLE)
      setKeyStatus(null)
      setIsOnboarded(null)
      return { needed: false, unavailable: true, reason: 'Status temporarily unavailable', transient: true }
    }
    const needed = result.status === 'required'
    setKeyStatus({ hasCredential: !needed, hasPlatformCredential: needed ? null : result.status === 'completed' })
    setState(needed ? OnboardingState.REQUIRED : OnboardingState.NOT_NEEDED)
    setIsOnboarded(!needed)
    return needed ? { needed, backendUrl: institutionBackendUrl } : { needed, isOnboarded: true }
  }, [isSSO, user, isLoggingOut, institutionBackendUrl, institutionRegistrationStatus, checkInstitutionalKeyStatus])

  /**
   * Start onboarding through the same-origin Marketplace proxy. Only the
   * WebAuthn ceremony itself is opened at the institutional origin.
   * Returns the ceremony URL for redirect.
   */
  const initiateOnboarding = useCallback(async () => {
    if (!isSSO || !user) {
      setError('SSO session required')
      setState(OnboardingState.FAILED)
      return null
    }

    // Check if we have the backend URL from smart contract resolution
    if (!institutionBackendUrl) {
      setError('Institution backend URL not available')
      setState(OnboardingState.NO_BACKEND)
      return null
    }

    optionsControllerRef.current?.abort()
    const controller = new AbortController()
    optionsControllerRef.current = controller
    setState(OnboardingState.INITIATING)
    setSupportReference(null)
    setError(null)

    try {
      const ibResponse = await fetch('/api/onboarding/webauthn/options', {
        method: 'POST',
        credentials: 'include',
        signal: controller.signal,
      })
      if (controller.signal.aborted) return null

      if (!ibResponse.ok) {
        const sessionError = await ibResponse.json().catch(() => ({}))
        if (controller.signal.aborted) return null
        setSupportReference(ibResponse.headers?.get('X-Correlation-ID') || null)
        const message = sessionError.error || `Onboarding preparation failed: ${ibResponse.status}`

        if (isSessionWarmupError(ibResponse.status, message)) {
          devLog.warn('[useInstitutionalOnboarding] Session still warming up during initiate')
          setState(OnboardingState.REQUIRED)
          setError(null)
          return null
        }

        throw new Error(message)
      }

      const ibData = await ibResponse.json()
      if (controller.signal.aborted) return null

      if (!ibData.sessionId) {
        throw new Error('Missing sessionId in IB response')
      }

      const ceremonyUrl = ibData.ceremonyUrl
      if (!ceremonyUrl) throw new Error('Missing ceremony URL')

      const resultData = {
        status: 'initiated',
        sessionId: ibData.sessionId,
        ceremonyUrl,
        backendUrl: institutionBackendUrl,
        stableUserId: ibData.stableUserId,
        institutionId: ibData.institutionId,
        expiresAt: ibData.expiresAt || null,
      }

      setSessionData({
        sessionId: resultData.sessionId,
        ceremonyUrl: resultData.ceremonyUrl,
        backendUrl: resultData.backendUrl,
        stableUserId: resultData.stableUserId,
        institutionId: resultData.institutionId,
      })

      setState(OnboardingState.REDIRECTING)
      return resultData

    } catch (err) {
      if (controller.signal.aborted) return null
      devLog.error('[useInstitutionalOnboarding] Initiate failed:', err)
      setError(err.message)
      setState(OnboardingState.FAILED)
      return null
    }
  }, [isSSO, user, institutionBackendUrl])

  /**
   * Redirect to the IB ceremony page
   */
  const redirectToCeremony = useCallback((ceremonyUrl, popup = null, sessionOverride = null) => {
    if (!ceremonyUrl) {
      setError('No ceremony URL available')
      setState(OnboardingState.FAILED)
      return { opened: false, error: new Error('No ceremony URL available') }
    }
    const popupCeremonyUrl = resolvePopupCeremonyUrl(ceremonyUrl)

    const sessionForTracking = sessionOverride || sessionData || null

    // Store session data for when we return
    if (sessionForTracking) {
      sessionDataRef.current = sessionForTracking
      try {
        sessionStorage.setItem('onboarding_session', JSON.stringify(sessionForTracking))
      } catch {
        // Ignore storage errors
      }
    }

    let onboardingPopup = popup && !popup.closed ? popup : null

    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      try {
        const popupWindow = window.open(
          popupCeremonyUrl,
          'institutional-onboarding',
          ONBOARDING_POPUP_FEATURES
        )
        if (popupWindow) {
          onboardingPopup = popupWindow
          onboardingPopup.focus?.()
        }
      } catch {
        // ignore and handle below
      }
    }

    if (!onboardingPopup) {
      emitPopupBlockedEvent({
        authorizationUrl: popupCeremonyUrl,
        source: 'onboarding-webauthn',
      })
      const popupError = createPopupBlockedError('Onboarding window was blocked')
      setError(popupError.message)
      setState(OnboardingState.FAILED)
      return { opened: false, blocked: true, error: popupError }
    }

    if (autoPoll && sessionForTracking) {
      setState(OnboardingState.AWAITING_COMPLETION)
      awaitCompletionRef.current?.(sessionForTracking)
    }

    return { opened: true, popup: onboardingPopup }
  }, [sessionData, autoPoll])

  /**
   * Poll for onboarding completion
   * Uses the authenticated Marketplace status proxy and backend polling contract.
   */
  const pollForCompletion = useCallback(async (session = sessionData) => {
    if (!session?.sessionId || !session?.backendUrl) {
      setError('No session data for polling')
      return null
    }

    setState(OnboardingState.POLLING)
    pollControllerRef.current?.abort()
    const started = Date.now()
    const controller = new AbortController()
    pollControllerRef.current = controller

    const poll = async () => {
      while (Date.now() - started < pollTimeout) {
        if (controller.signal.aborted) {
          return null
        }

        try {
          const statusUrl = new URL(`/api/onboarding/status/${encodeURIComponent(session.sessionId)}`, window.location.origin)
          const ibResponse = await fetch(statusUrl.toString(), {
            credentials: 'include',
            signal: controller.signal,
          })

          if (ibResponse.ok) {
            const ibData = await ibResponse.json()
            if (controller.signal.aborted) return null

            if (ibData.status === 'SUCCESS' || ibData.status === 'COMPLETED') {
              markBrowserCredentialSeen(session)
              setState(OnboardingState.COMPLETED)
              setIsOnboarded(true)
              setSessionData(null)
              clearStoredCeremony()
              return { success: true, ...ibData }
            }

            if (ibData.status === 'FAILED' || ibData.status === 'EXPIRED') {
              setState(OnboardingState.FAILED)
              setError(ibData.error || 'Onboarding failed')
              return { success: false, ...ibData }
            }
          }

          // Respect the circuit cooldown without extending the ceremony deadline.
          const retryAfter = Number(ibResponse.headers?.get('Retry-After'))
          const delay = retryAfter > 0 ? Math.max(pollInterval, retryAfter * 1000) : pollInterval
          await new Promise(resolve => setTimeout(resolve, Math.min(delay, pollTimeout - (Date.now() - started))))

        } catch (err) {
          if (err.name === 'AbortError') {
            return null
          }
          devLog.warn('[useInstitutionalOnboarding] Poll error:', err)
          await new Promise(resolve => setTimeout(resolve, pollInterval))
        }
      }

      if (controller.signal.aborted) return null
      // Timeout
      setState(OnboardingState.FAILED)
      setError('Onboarding timeout - please try again')
      return { success: false, error: 'timeout' }
    }

    return poll()
  }, [pollInterval, pollTimeout, markBrowserCredentialSeen]) // Removed sessionData since it's passed as parameter

  /**
   * Cancel ongoing polling
   */
  const cancelPolling = useCallback(() => {
    if (pollControllerRef.current) {
      pollControllerRef.current.abort()
      pollControllerRef.current = null
    }

  }, [])

  const awaitCompletion = useCallback(async (session = sessionData) => {
    if (!session?.sessionId || !session?.backendUrl) {
      setError('No session data for polling')
      return null
    }

    return pollForCompletion(session)
  }, [pollForCompletion])

  awaitCompletionRef.current = awaitCompletion

  useEffect(() => {
    sessionDataRef.current = sessionData
  }, [sessionData])

  /**
   * Reset state
   */
  const reset = useCallback(() => {
    cancelPolling()
    optionsControllerRef.current?.abort()
    sessionDataRef.current = null
    setSupportReference(null)
    setState(OnboardingState.IDLE)
    setKeyStatus(null)
    setIsOnboarded(null)
    setError(null)
    setSessionData(null)
    clearStoredCeremony()
  }, [cancelPolling])

  /**
   * Full onboarding flow: check -> initiate -> redirect
   */
  const startOnboarding = useCallback(async () => {
    const status = await checkOnboardingStatus()
    
    if (!status.needed) {
      return { completed: status.isOnboarded, reason: status.reason }
    }

    const initResult = await initiateOnboarding()
    
    if (!initResult) {
      return { completed: false, error: error }
    }

    if (initResult.alreadyOnboarded) {
      return { completed: true }
    }

    // Redirect to ceremony
    const popupResult = redirectToCeremony(initResult.ceremonyUrl, null, {
      sessionId: initResult.sessionId,
      ceremonyUrl: initResult.ceremonyUrl,
      backendUrl: initResult.backendUrl,
      stableUserId: initResult.stableUserId,
      institutionId: initResult.institutionId,
    })

    if (!popupResult?.opened) {
      return {
        completed: false,
        blocked: Boolean(popupResult?.blocked),
        error: popupResult?.error?.message || 'Unable to open onboarding window',
      }
    }

    return { redirecting: true, ceremonyUrl: initResult.ceremonyUrl }
  }, [checkOnboardingStatus, initiateOnboarding, redirectToCeremony, error])

  // The SSO id is the stable principal (including targeted ID when configured).
  // A tab can be reused by a different account at the same institution.
  const ownerId = typeof user?.id === 'string' ? user.id.trim().toLowerCase() : null
  useEffect(() => {
    if (!autoPoll || !institutionBackendUrl || !ownerId || !isSSO || isLoggingOut) return
    try {
      const session = JSON.parse(sessionStorage.getItem('onboarding_session'))
      if (!session) return
      if (!session.sessionId || session.backendUrl !== institutionBackendUrl ||
          session.institutionId !== institutionDomain || session.stableUserId !== ownerId) {
        clearStoredCeremony()
        return
      }
      setSessionData(session)
      setState(OnboardingState.AWAITING_COMPLETION)
      awaitCompletionRef.current?.(session)
    } catch {
      clearStoredCeremony()
    }
    return cancelPolling
  }, [autoPoll, institutionBackendUrl, institutionDomain, ownerId, isSSO, isLoggingOut, cancelPolling])

  useEffect(() => {
    if (typeof window === 'undefined') return undefined

    let expectedOrigin = null
    if (institutionBackendUrl) {
      try {
        expectedOrigin = new URL(institutionBackendUrl).origin
      } catch {
        expectedOrigin = null
      }
    }

    const handlePopupMessage = (event) => {
      if (!expectedOrigin || event.origin !== expectedOrigin) return

      const payload = event?.data
      if (!payload || payload.type !== ONBOARDING_POPUP_MESSAGE_TYPE) return

      const activeSession = sessionDataRef.current
      if (!activeSession?.sessionId || payload.sessionId !== activeSession.sessionId) return

      const status = String(payload.status || '').toUpperCase()
      if (status === 'SUCCESS' || status === 'COMPLETED') {
        if (activeSession) {
          markBrowserCredentialSeen(activeSession)
        }
        cancelPolling()
        setState(OnboardingState.COMPLETED)
        setError(null)
        setIsOnboarded(true)
        setSessionData(null)
        clearStoredCeremony()
        return
      }

      if (status === 'FAILED' || status === 'EXPIRED' || status === 'CANCELLED') {
        cancelPolling()
        setState(OnboardingState.FAILED)
        setError(payload.error || 'Onboarding failed')
      }
    }

    window.addEventListener('message', handlePopupMessage)
    return () => {
      window.removeEventListener('message', handlePopupMessage)
    }
  }, [cancelPolling, institutionBackendUrl, markBrowserCredentialSeen])

  // Auto-check on mount if enabled
  useEffect(() => {
    if (autoCheck && isSSO && user && state === OnboardingState.IDLE) {
      checkOnboardingStatus(false)
    }
  }, [autoCheck, isSSO, user, state, checkOnboardingStatus])

  // Recover from early NO_BACKEND when institutionBackendUrl resolves later.
  useEffect(() => {
    if (autoCheck && state === OnboardingState.NO_BACKEND && institutionBackendUrl) {
      setState(OnboardingState.IDLE)
      setError(null)
    }
  }, [autoCheck, state, institutionBackendUrl])

  // Cancel requests even if there was no stored ceremony on mount.
  useEffect(() => {
    return () => {
      optionsControllerRef.current?.abort()
      cancelPolling()
    }
  }, [cancelPolling, institutionBackendUrl, ownerId])

  return {
    // State
    state,
    error,
    supportReference,
    isOnboarded,
    sessionData,
    institutionBackendUrl,
    institutionDomain,
    keyStatus,
    
    // Computed
    isLoading: [
      OnboardingState.CHECKING,
      OnboardingState.INITIATING,
      OnboardingState.POLLING,
    ].includes(state),
    needsOnboarding: state === OnboardingState.REQUIRED,
    isCompleted: state === OnboardingState.COMPLETED || isOnboarded === true,
    hasBackend: state !== OnboardingState.NO_BACKEND && !!institutionBackendUrl,
    
    // Actions
    checkOnboardingStatus,
    initiateOnboarding,
    redirectToCeremony,
    pollForCompletion,
    startOnboarding,
    cancelPolling,
    reset,
  }
}

export default useInstitutionalOnboarding
