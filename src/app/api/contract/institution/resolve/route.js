import { NextResponse } from 'next/server';
import { getContractInstance } from '../../utils/contractInstance';
import devLog from '@/utils/dev/logger';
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
    const wallet = await contract.resolveSchacHomeOrganization(normalized);
    let backendUrl = null;
    try {
      if (typeof contract.getSchacHomeOrganizationBackend === 'function') {
        const rawBackend = await contract.getSchacHomeOrganizationBackend(normalized);
        if (rawBackend && typeof rawBackend === 'string') {
          let cleaned = rawBackend.trim();
          while (cleaned.endsWith('/')) {
            cleaned = cleaned.slice(0, -1);
          }
          if (cleaned.endsWith('/auth')) {
            cleaned = cleaned.slice(0, -5);
          }
          backendUrl = cleaned || null;
        }
      }
    } catch (err) {
      devLog.warn('[API] institution/resolve: backend lookup failed', err);
    }

    devLog.log(
      '[API] institution/resolve:',
      domain,
      'normalized:',
      normalized,
      'wallet:',
      wallet,
    );

    if (!wallet || wallet === '0x0000000000000000000000000000000000000000') {
      return NextResponse.json(
        {
          domain: normalized,
          wallet: null,
          registered: false,
          backendUrl,
          hasBackend: Boolean(backendUrl),
        },
        { status: 200 },
      );
    }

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
  } catch (error) {
    return publicErrorResponse({
      status: 500,
      code: 'INSTITUTION_RESOLVE_FAILED',
      message: 'The institution could not be resolved.',
      error,
      context: 'institution-resolve',
    });
  }
}

