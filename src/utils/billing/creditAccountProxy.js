import { randomUUID } from 'node:crypto'
import { institutionalFailure } from '@/utils/api/institutionalFailure'
import { NextResponse } from 'next/server'
import { getContractInstance } from '@/app/api/contract/utils/contractInstance'
import { resolveInstitutionAddressFromSession } from '@/app/api/contract/utils/institutionSession'
import { resolveBackendUrlForSession, resolveForwardHeaders } from '@/utils/api/backendProxyHelpers'
import { institutionalBackendFetch } from '@/utils/api/gatewayProxy'
import { ForbiddenError, requireProviderRole } from '@/utils/auth/guards'
import { publicErrorResponse } from '@/utils/security/publicError'

const MAX_MOVEMENTS = 100

const parseMovementLimit = (value) => {
  const parsed = Number.parseInt(value, 10)
  if (!Number.isSafeInteger(parsed) || parsed < 1) return 20
  return Math.min(parsed, MAX_MOVEMENTS)
}

export async function proxyCreditAccount(resource, request) {
  const trace = { correlationId: randomUUID() }
  try {
    const { backendUrl, session, institutionDomain } = await resolveBackendUrlForSession()
    trace.institutionId = institutionDomain
    if (!session.isSSO) throw new ForbiddenError('Institutional SSO session required')
    if (resource !== 'summary') requireProviderRole(session)
    if (!backendUrl) {
      return publicErrorResponse({ status: 424, code: 'BACKEND_NOT_CONFIGURED', message: 'The institutional billing service is not configured.', context: 'billing-proxy' })
    }

    const contract = await getContractInstance()
    const { institutionAddress } = await resolveInstitutionAddressFromSession(session, contract)
    const encodedAddress = encodeURIComponent(institutionAddress)
    const base = `${backendUrl}/billing`
    const path = resource === 'summary'
      ? `${base}/credit-accounts/${encodedAddress}`
      : resource === 'lots'
        ? `${base}/credit-accounts/${encodedAddress}/lots`
        : resource === 'movements'
          ? `${base}/credit-accounts/${encodedAddress}/movements?limit=${parseMovementLimit(new URL(request.url).searchParams.get('limit'))}`
          : `${base}/funding-orders?institution=${encodedAddress}`
    const upstream = await institutionalBackendFetch(path, {
      headers: {
        ...await resolveForwardHeaders({ backendUrl, institutionId: institutionDomain, scope: 'billing:read' }),
        'X-Correlation-ID': trace.correlationId,
      },
      cache: 'no-store',
    })
    if (upstream.status === 404) return NextResponse.json(null, { status: 404 })
    if (!upstream.ok) {
      return publicErrorResponse({
        status: 502,
        code: 'BILLING_UNAVAILABLE',
        message: 'The institutional billing service is temporarily unavailable.',
        error: new Error(`Institutional billing backend returned HTTP ${upstream.status}`),
        context: 'billing-proxy',
        ...trace,
        upstreamStatus: upstream.status,
        fields: { upstreamStatus: upstream.status },
      })
    }
    return NextResponse.json(await upstream.json(), { status: 200 })
  } catch (error) {
    if (error?.name === 'UnauthorizedError' || error?.name === 'ForbiddenError' || error?.name === 'BadRequestError') throw error
    return publicErrorResponse({ status: 502, code: 'BILLING_PROXY_FAILED', message: 'The institutional billing service could not be reached.', error, context: 'billing-proxy', ...trace, ...institutionalFailure(error) })
  }
}
