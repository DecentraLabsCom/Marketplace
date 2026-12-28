/**
 * API endpoint for initiating SAML2 SSO login process
 * Handles GET requests to redirect users to SSO identity provider
 */
import { NextResponse } from 'next/server'
import { samlAccessFailure } from '@/utils/auth/samlAccessFailure'
import { randomBytes, randomUUID } from 'node:crypto'
import { createServiceProvider, createIdentityProvider } from '@/utils/auth/sso'
import {
  createSamlLoginTransaction,
  normalizeSamlReturnTo,
} from '@/utils/auth/samlTransactionStore'

/**
 * Initiates SAML2 SSO login by redirecting to identity provider
 * @returns {Response} Redirect response to SSO login URL or error
 */
export async function GET(request) {
  const trace = { correlationId: randomUUID(), stage: 'service-provider' }
  try {
    const returnTo = normalizeSamlReturnTo(new URL(request.url).searchParams.get('returnTo'))
    trace.returnTo = returnTo
    const sp = createServiceProvider()
    trace.stage = 'metadata'
    const idp = await createIdentityProvider()
    trace.stage = 'login-request'
    const relayState = randomBytes(32).toString('base64url')

    return await new Promise((resolve) => {
      sp.create_login_request_url(idp, {
        relay_state: relayState,
        force_authn: false,
      }, async (error, loginUrl, requestId) => {
        if (error || !loginUrl || !requestId) {
          resolve(samlAccessFailure(request, trace, 503))
          return
        }
        try {
          trace.stage = 'login-store'
          const transaction = { requestId, relayState }
          if (returnTo) transaction.returnTo = returnTo
          await createSamlLoginTransaction(transaction)
          resolve(NextResponse.redirect(loginUrl))
        } catch (error) {
          resolve(samlAccessFailure(request, trace, 503, error))
        }
      })
    })
  } catch (error) {
    return samlAccessFailure(request, trace, 503, error)
  }
}
