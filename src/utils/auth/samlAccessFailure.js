import { NextResponse } from 'next/server'
import { normalizeSamlReturnTo } from './samlTransactionStore'

// Only log bounded, non-personal diagnostics. Upstream messages and assertions
// can contain identifiers, signed material or service credentials.
const reasons = new Set([
  'INSTITUTION_REGISTRY_UNAVAILABLE', 'INSTITUTIONAL_CIRCUIT_OPEN',
  'SAML_METADATA_UNAVAILABLE', 'SAML_SP_UNAVAILABLE', 'MISSING_PRINCIPAL', 'MISSING_NAME',
  'institutional_identity_mismatch', 'invalid_saml', 'SESSION_STORE_UNAVAILABLE',
])

export function isSamlNavigation(request) {
  return request.headers.get('sec-fetch-mode') === 'navigate' || request.headers.get('accept')?.includes('text/html')
}

export function samlAccessFailure(request, trace, status, error) {
  const { correlationId, stage, institutionId } = trace
  const reason = reasons.has(error?.code) ? error.code : undefined
  const upstreamStatus = Number.isInteger(error?.upstreamStatus) ? error.upstreamStatus : undefined
  const rejected = stage === 'institutional-session' && [400, 401, 403].includes(upstreamStatus)
  const kind = rejected ? 'institution' : status === 503 ? 'unavailable' : 'invalid'
  console.error('[SAML] Access failed', {
    correlationId, stage, status, reason, upstreamStatus,
    ...(typeof institutionId === 'string' && /^[a-z0-9.-]{1,253}$/i.test(institutionId) && { institutionId }),
  })

  let response
  if (isSamlNavigation(request)) {
    const url = new URL('/api/auth/sso/saml2/recovery', request.nextUrl?.origin || request.url)
    url.searchParams.set('kind', kind)
    url.searchParams.set('ref', correlationId)
    const returnTo = normalizeSamlReturnTo(trace.returnTo)
    if (returnTo) url.searchParams.set('returnTo', returnTo)
    // Switch to GET even on failure. A reload must never submit the assertion twice.
    response = NextResponse.redirect(url, 303)
  } else {
    const message = status === 503 ? 'SSO is temporarily unavailable'
      : status === 413 ? 'SAML response is too large' : 'Invalid SAML response'
    response = NextResponse.json({ error: message, correlationId }, { status })
    if (reason === 'INSTITUTIONAL_CIRCUIT_OPEN') response.headers.set('Retry-After', '60')
  }
  response.headers.set('Cache-Control', 'no-store')
  response.headers.set('X-Correlation-ID', correlationId)
  return response
}
