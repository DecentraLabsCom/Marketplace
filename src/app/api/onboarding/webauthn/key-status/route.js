import { randomUUID } from 'node:crypto'
import { institutionalFailure } from '@/utils/api/institutionalFailure'
import { NextResponse } from 'next/server'
import { institutionalBackendFetch } from '@/utils/api/gatewayProxy'
import {
  createOnboardingBackendHeaders,
  getOnboardingContext,
  OnboardingContextError,
  publicOnboardingMeta,
} from '@/utils/onboarding/serverOnboarding'
import { publicErrorResponse } from '@/utils/security/publicError'

export async function GET() {
  const trace = { correlationId: randomUUID() }
  try {
    const context = await getOnboardingContext()
    trace.institutionId = context.institutionId
    const upstream = await institutionalBackendFetch(
      `${context.backendUrl}/onboarding/webauthn/key-status/${encodeURIComponent(context.stableUserId)}?institutionId=${encodeURIComponent(context.institutionId)}`,
      { headers: { ...await createOnboardingBackendHeaders(context), 'X-Correlation-ID': trace.correlationId }, cache: 'no-store' },
    )
    if (!upstream.ok) {
      return publicErrorResponse({
        ...trace,
        upstreamStatus: upstream.status,
        status: 502,
        code: 'ONBOARDING_STATUS_UNAVAILABLE',
        message: 'The onboarding status could not be checked.',
        error: new Error(`Institutional onboarding backend responded with status ${upstream.status}`),
        context: 'onboarding-key-status',
      })
    }
    const data = await upstream.json()
    if (typeof data?.hasCredential !== 'boolean') {
      return publicErrorResponse({
        ...trace,
        upstreamStatus: upstream.status,
        status: 502,
        code: 'ONBOARDING_STATUS_UNAVAILABLE',
        message: 'The onboarding status could not be checked.',
        error: new Error('Institutional onboarding backend returned an invalid credential status.'),
        context: 'onboarding-key-status',
      })
    }
    return NextResponse.json({
      ...publicOnboardingMeta(context),
      hasCredential: data.hasCredential,
      hasPlatformCredential: typeof data?.hasPlatformCredential === 'boolean' ? data.hasPlatformCredential : null,
    })
  } catch (error) {
    if (error instanceof OnboardingContextError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
    }
    return publicErrorResponse({ status: 502, code: 'ONBOARDING_STATUS_FAILED', message: 'The onboarding status could not be checked.', error, context: 'onboarding-key-status', ...trace, ...institutionalFailure(error) })
  }
}
