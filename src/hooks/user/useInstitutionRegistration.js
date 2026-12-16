import { useInstitutionResolve } from '@/hooks/user/useUsers'

/**
 * Resolves whether the user's institution is registered on-chain and derives
 * the associated wallet address and backend URL.
 *
 * @param {boolean|undefined} isSSO - Whether the current session is SSO
 * @param {Object|null} user - Current SSO user object
 * @param {string|null} institutionDomain - e.g. "uned.es"
 * @returns {{ institutionRegistrationStatus: string|null, institutionRegistrationWallet: string|null, institutionBackendUrl: string|null }}
 */
export function useInstitutionRegistration(isSSO, user, institutionDomain) {
  const enabled = Boolean(isSSO && user)
  const { data, isLoading, error, refetch } = useInstitutionResolve(institutionDomain, {
    enabled: enabled && Boolean(institutionDomain),
  })

  // Derive from the current query so a previous account's URL is never used
  // while a new institution is resolving.
  let status = null
  if (enabled) {
    if (!institutionDomain || error) status = 'error'
    else if (isLoading || !data) status = 'checking'
    else status = data.registered ? 'registered' : 'unregistered'
  }
  return {
    institutionRegistrationStatus: status,
    institutionRegistrationWallet: status === 'registered' ? data.wallet || null : null,
    institutionBackendUrl: status === 'registered' ? data.backendUrl || null : null,
    retryInstitution: refetch,
  }
}
