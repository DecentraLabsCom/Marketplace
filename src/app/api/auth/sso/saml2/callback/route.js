/**
 * API endpoint for handling SAML2 SSO callback from identity provider
 * Processes SAML response and creates user session
 */
import { randomUUID } from 'node:crypto'
import { samlAccessFailure } from '@/utils/auth/samlAccessFailure'
import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { parseSAMLResponse, createSession } from '@/utils/auth/sso'
import { reconcileFmuContextsForSession } from '@/utils/auth/reconcileFmuContexts'
import { getNormalizedPucFromSession, getStableUserIdModeFromSession } from '@/utils/auth/puc'
import { resolveInstitutionalBackendUrl } from '@/utils/onboarding/institutionalBackend'
import { createInstitutionalSessionCredential } from '@/utils/auth/institutionalSessionClient'
import { MAX_SAML_FORM_BYTES, extractSamlResponseIdentifiers } from '@/utils/auth/samlResponseSecurity'
import {
  consumeSamlAssertionId,
  consumeSamlLoginTransaction,
  consumeSamlResponseId,
  normalizeSamlReturnTo,
} from '@/utils/auth/samlTransactionStore'

export async function POST(request) {
  const trace = { correlationId: randomUUID(), stage: 'response' }
  const fail = (status, error) => samlAccessFailure(request, trace, status, error)
  try {
    const contentLength = Number(request.headers.get('content-length'))
    if (contentLength > MAX_SAML_FORM_BYTES) return fail(413)
    const text = await request.text()
    if (Buffer.byteLength(text, 'utf8') > MAX_SAML_FORM_BYTES) return fail(413)
    const params = new URLSearchParams(text)
    const samlResponse = params.get('SAMLResponse')
    const identifiers = extractSamlResponseIdentifiers(samlResponse)

    trace.stage = 'login-transaction'
    const transaction = await consumeSamlLoginTransaction({
      requestId: identifiers.inResponseTo, relayState: params.get('RelayState'),
    })
    if (!transaction) return fail(400)
    trace.returnTo = normalizeSamlReturnTo(transaction.returnTo)

    trace.stage = 'assertion'
    const identity = await parseSAMLResponse(samlResponse, trace.correlationId)
    if (!identity) return fail(400)
    let userData = { ...identity, samlAssertionExpiresAt: identifiers.samlAssertionExpiresAt }
    trace.institutionId = String(identity.affiliation || identity.schacHomeOrganization || '').trim()

    trace.stage = 'response-replay'
    if (!await consumeSamlResponseId(identifiers.responseId)) return fail(400)
    trace.stage = 'assertion-replay'
    if (!await consumeSamlAssertionId(identifiers.assertionId)) return fail(400)

    trace.stage = 'registry'
    const backendUrl = await resolveInstitutionalBackendUrl(trace.institutionId)
    if (backendUrl) {
      trace.stage = 'institutional-session'
      const institutionalSession = await createInstitutionalSessionCredential({
        backendUrl,
        correlationId: trace.correlationId,
        institutionId: trace.institutionId,
        samlAssertion: samlResponse,
        stableUserIdMode: getStableUserIdModeFromSession(userData),
        puc: getNormalizedPucFromSession(userData),
      })
      userData = { ...userData, ...institutionalSession }
    }

    trace.stage = 'session-context'
    const completeUrl = new URL('/api/auth/sso/saml2/complete', request.nextUrl.origin)
    if (trace.returnTo) completeUrl.searchParams.set('returnTo', trace.returnTo)
    const response = NextResponse.redirect(completeUrl, 303)
    response.headers.set('X-Correlation-ID', trace.correlationId)
    await reconcileFmuContextsForSession(response, await cookies(), userData)
    trace.stage = 'session-store'
    await createSession(response, userData)
    return response
  } catch (error) {
    if (error?.code === 'SAML_METADATA_UNAVAILABLE') trace.stage = 'metadata'
    if (error?.code === 'SAML_SP_UNAVAILABLE') trace.stage = 'service-provider'
    const invalid = trace.stage === 'response' || trace.stage === 'assertion'
    return fail(invalid ? 400 : 503, error)
  }
}
