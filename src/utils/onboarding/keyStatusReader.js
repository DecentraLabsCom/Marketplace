import { hasBrowserCredentialMarkerVerified, markBrowserCredentialVerified } from './browserCredentialMarker'

async function lookup(institutionId, signal) {
  try {
    const response = await fetch('/api/onboarding/webauthn/key-status', {
      method: 'GET', credentials: 'include', signal,
    })
    const data = await response.json()
    if (signal.aborted) return null
    if (!response.ok) return { status: 'unavailable', correlationId: response.headers?.get('X-Correlation-ID') }
    if (!data?.stableUserId || typeof data.hasCredential !== 'boolean'
        || (data.institutionId && data.institutionId !== institutionId)) {
      return { status: 'unavailable' }
    }

    const marker = { institutionId, stableUserId: data.stableUserId }
    if (!data.hasCredential) return { ...marker, status: 'required' }
    if (!hasBrowserCredentialMarkerVerified(marker)) return { ...marker, status: 'advisory' }
    markBrowserCredentialVerified(marker)
    return { ...marker, status: 'completed' }
  } catch {
    return signal.aborted ? null : { status: 'unavailable' }
  }
}

// Owned by a single signed-in context. The modal consumes the same result (including
// temporary failures) until the user explicitly retries or the session changes.
export function createKeyStatusReader(institutionId) {
  let current
  return {
    read(refresh = false) {
      if (!current || (refresh && current.settled)) {
        const controller = new AbortController()
        const operation = { controller, settled: false }
        current = operation
        operation.result = lookup(institutionId, controller.signal).then(result => {
          operation.settled = true
          return controller.signal.aborted ? null : result
        })
      }
      return current.result
    },
    cancel() {
      current?.controller.abort()
      current = null
    },
  }
}
