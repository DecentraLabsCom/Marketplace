import { NextResponse } from 'next/server';
import { readWithRpcRecovery } from '@/server/contract/readWithRpcRecovery'
import { getContractInstance } from '../../utils/contractInstance';
import { resolveInstitutionalBackendUrl } from '@/utils/onboarding/institutionalBackend'
import { publicErrorResponse } from '@/utils/security/publicError'
import { normalizeInstitutionDomain } from '@/utils/auth/institutionDomain'

/**
 * Resolve an institution wallet from schacHomeOrganization-like domain.
 * GET /api/contract/institution/resolve?domain=example.edu
 */
export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const domain = searchParams.get('domain');

    if (!domain) {
      return NextResponse.json(
        { error: 'Missing domain parameter' },
        { status: 400 },
      );
    }

    let normalized;
    try {
      normalized = normalizeInstitutionDomain(domain);
      if (!normalized) throw new Error('Invalid institution domain');
    } catch (err) {
      return publicErrorResponse({
        status: 400,
        code: 'INVALID_INSTITUTION_DOMAIN',
        message: 'The institution domain is invalid.',
        error: err,
        context: 'institution-resolve-validation',
      });
    }

    const contract = await getContractInstance();

    // InstitutionalOrgRegistryFacet.resolveSchacHomeOrganization(string)
    const wallet = await readWithRpcRecovery(contract, current => current.resolveSchacHomeOrganization(normalized))
    if (!wallet || wallet === '0x0000000000000000000000000000000000000000') {
      return NextResponse.json(
        {
          domain: normalized,
          wallet: null,
          registered: false,
          backendUrl: null,
          hasBackend: false,
        },
        { status: 200 },
      );
    }

    const backendUrl = await resolveInstitutionalBackendUrl(normalized)
    return NextResponse.json(
      {
        domain: normalized,
        wallet: wallet.toLowerCase(),
        registered: true,
        backendUrl,
        hasBackend: Boolean(backendUrl),
      },
      { status: 200 },
    );
  } catch {
    return publicErrorResponse({
      status: 503,
      code: 'INSTITUTION_REGISTRY_UNAVAILABLE',
      message: 'The institution could not be resolved.',
      error: new Error('Institution registry unavailable'),
      context: 'institution-resolve',
    });
  }
}

