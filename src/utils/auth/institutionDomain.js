import { getDomain } from 'tldts';

function extractDomainCandidate(rawValue) {
  if (typeof rawValue !== 'string') return null;
  const trimmed = rawValue.trim().toLowerCase();
  if (!trimmed) return null;

  let domain = trimmed;
  if (trimmed.includes('@')) {
    const parts = trimmed.split('@');
    domain = parts[parts.length - 1] || '';
  }

  domain = domain.replace(/^\.+|\.+$/g, '');
  if (!domain || !domain.includes('.')) return null;
  if (!/^[a-z0-9.-]+$/.test(domain)) return null;

  return domain;
}

export function normalizeInstitutionDomain(rawValue) {
  const domain = extractDomainCandidate(rawValue);
  if (!domain) return null;

  // Keep private PSL boundaries (for example, hosted tenant domains) intact.
  return getDomain(domain, { allowPrivateDomains: true }) || null;
}

export function resolveInstitutionDomain(candidates = []) {
  for (const candidate of candidates) {
    const normalized = normalizeInstitutionDomain(candidate);
    if (normalized) return normalized;
  }
  return null;
}

export function resolveInstitutionDomainFromSession(session) {
  return resolveInstitutionDomain([
    session?.affiliation,
    session?.schacHomeOrganization,
    session?.eduPersonScopedAffiliation,
  ]);
}
