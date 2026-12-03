/**
 * Shared utilities for institutional session handling
 * Used by API endpoints that need to resolve institution address and PUC from SSO session
 */

import { BadRequestError } from '@/utils/auth/guards'
import { isAddress } from 'viem'
import { getPucHashFromSession } from '@/utils/auth/puc'
import {
  normalizeInstitutionDomain,
  resolveInstitutionDomainFromSession,
} from '@/utils/auth/institutionDomain'

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'

export function getSessionPucHash(session) {
  const pucHash = getPucHashFromSession(session)

  if (!pucHash || typeof pucHash !== 'string') {
    throw new BadRequestError('SSO session missing user identifier hash')
  }

  return pucHash
}

/**
 * Resolves the institution wallet address from an SSO session
 * Uses the affiliation domain to lookup the registered institution address on-chain
 * @param {Object} session - The authenticated session object
 * @param {Object} contract - The contract instance with resolveSchacHomeOrganization method
 * @returns {Promise<{institutionAddress: string, normalizedDomain: string}>}
 * @throws {BadRequestError} If institution is not registered or address is invalid
 */
export async function resolveInstitutionAddressFromSession(session, contract) {
  const affiliationDomain = resolveInstitutionDomainFromSession(session)
  if (!affiliationDomain) {
    throw new BadRequestError('SSO session missing affiliation domain')
  }
  const normalizedDomain = normalizeInstitutionDomain(affiliationDomain)
  if (!normalizedDomain) {
    throw new BadRequestError('SSO session missing a valid affiliation domain')
  }
  const wallet = await contract.resolveSchacHomeOrganization(normalizedDomain)
  const lowerWallet = wallet?.toLowerCase?.() || wallet

  if (!lowerWallet || lowerWallet === ZERO_ADDRESS) {
    throw new BadRequestError('Institution not registered for current session domain')
  }

  if (!isAddress(lowerWallet)) {
    throw new BadRequestError('Resolved institution address is invalid')
  }

  return { institutionAddress: lowerWallet, normalizedDomain }
}
