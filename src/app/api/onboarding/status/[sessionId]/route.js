/**
 * API Route: GET /api/onboarding/status/[sessionId]
 * 
 * Relays the institutional status through the authenticated same-origin
 * boundary. The institutional backend is the source of truth.
 * 
 * @module app/api/onboarding/status/[sessionId]
 */

import { randomUUID } from 'node:crypto'
import { institutionalFailure } from '@/utils/api/institutionalFailure'
import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { getSessionFromCookies } from '@/utils/auth/sessionCookie'
import devLog from '@/utils/dev/logger'
import { publicErrorResponse, sanitizeErrorForLog } from '@/utils/security/publicError'
import { toPublicOnboardingResult } from '@/utils/onboarding/publicResult'
import { createRateLimiter, createRateLimitResponse } from '@/utils/api/rateLimit'
import { institutionalBackendFetch } from '@/utils/api/gatewayProxy'
import { createOnboardingBackendHeaders, getOnboardingContext, OnboardingContextError } from '@/utils/onboarding/serverOnboarding'

const checkRate = createRateLimiter({ operation: 'onboarding-status', windowMs: 60_000, maxRequests: 30 })

/**
 * GET /api/onboarding/status/[sessionId]
 * Checks onboarding session status from the institutional backend
 * 
 * @param {Request} request - HTTP request
 * @param {Object} context - Route context with params
 * @returns {Response} Session status from the institutional backend
 */
export async function GET(request, { params }) {
  const trace = { correlationId: randomUUID() }
  try {
    const { sessionId } = await params

    if (!sessionId) {
      return NextResponse.json(
        { error: 'Missing sessionId parameter' },
        { status: 400 }
      )
    }

    // Verify user has SSO session
    const cookieStore = await cookies()
    const session = await getSessionFromCookies(cookieStore)
    if (!session || !session.isSSO) {
      return NextResponse.json(
        { error: 'SSO session required' },
        { status: 401 }
      )
    }

    const rateLimitResponse = createRateLimitResponse(await checkRate(request, session))
    if (rateLimitResponse) return rateLimitResponse

    const context = await getOnboardingContext()
    trace.institutionId = context.institutionId
    const upstream = await institutionalBackendFetch(
      `${context.backendUrl}/onboarding/webauthn/status/${encodeURIComponent(sessionId)}`,
      { headers: { ...await createOnboardingBackendHeaders(context), 'X-Correlation-ID': trace.correlationId }, cache: 'no-store' },
    )
    if (upstream.status === 404) {
      return NextResponse.json({ sessionId, status: 'PENDING', source: 'marketplace' })
    }
    if (!upstream.ok) {
      return publicErrorResponse({
        ...trace,
        status: 502,
        upstreamStatus: upstream.status,
        code: 'ONBOARDING_STATUS_UNAVAILABLE',
        message: 'The onboarding status could not be checked.',
        error: new Error('Institutional ceremony status unavailable'),
        context: 'onboarding-status',
      })
    }
    return NextResponse.json(toPublicOnboardingResult(await upstream.json(), 'institutional-backend'))

  } catch (error) {
    if (error instanceof OnboardingContextError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
    }
    devLog.error('[Onboarding/Status] Error:', sanitizeErrorForLog(error))
    return publicErrorResponse({
      status: 502,
      code: 'ONBOARDING_STATUS_FAILED',
      message: 'The onboarding status could not be checked.',
      error,
      context: 'onboarding-status',
      ...trace,
      ...institutionalFailure(error),
    })
  }
}
