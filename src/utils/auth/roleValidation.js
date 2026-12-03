/**
 * Role-based access control utilities for SSO users
 * Uses SAML2 standard roles from eduPerson schema and SAML attribute standards
 * 
 * Reference: https://spaces.at.internet2.edu/display/federation/user-attr-edupersonaffiliation
 * eduPersonAffiliation standard values:
 * - faculty: Academic staff members
 * - student: Students at all levels  
 * - staff: Non-academic staff members
 * - alum: Alumni
 * - member: Members of the institution
 * - affiliate: Affiliates of the institution
 * - employee: Employees (both academic and non-academic)
 * - library-walk-in: Walk-in library users
 */

// Define roles that are allowed to register as providers (SSO context)
// Based on eduPersonAffiliation standard values
export const PROVIDER_ALLOWED_ROLES = [
  'faculty',
  'staff',
  'employee'
];

// Define roles that are explicitly denied (students, etc.)
// Based on eduPersonAffiliation standard values
export const PROVIDER_DENIED_ROLES = [
  'student',
  'alum',
  'library-walk-in'  // Walk-in library users should not be providers
];

export const INSTITUTION_ADMIN_ENTITLEMENT =
  'urn:decentralabs:entitlement:institution-admin';

export const CANONICAL_PROVIDER_ROLE = 'provider';
export const CANONICAL_ADMIN_ROLE = 'admin';

export function getAffiliationRole(value) {
  return typeof value === 'string' ? value.trim().toLowerCase().split('@', 1)[0] : '';
}

export function hasFacultyAffiliation(user) {
  return [user?.role, user?.scopedRole].some((value) => getAffiliationRole(value) === 'faculty');
}

/**
 * Check if a user role is allowed for provider registration
 * @param {string} role - Primary role from SSO
 * @param {string} scopedRole - Scoped role from SSO (optional)
 * @returns {Object} - {isValid: boolean, reason: string}
 */
export function validateProviderRole(role, scopedRole = '') {
  const canonicalRoles = new Set(
    `${role || ''},${scopedRole || ''}`
      .split(/[\s,]+/)
      .map(getAffiliationRole)
      .filter(Boolean),
  );
  
  // Check if explicitly denied first
  const isDenied = PROVIDER_DENIED_ROLES.some(deniedRole =>
    [...canonicalRoles].some((value) => value.includes(deniedRole))
  );
  
  if (isDenied) {
    return {
      isValid: false,
      reason: `Students and learners are not eligible for provider registration.`
    };
  }

  if (canonicalRoles.has(CANONICAL_PROVIDER_ROLE) || canonicalRoles.has(CANONICAL_ADMIN_ROLE)) {
    return {
      isValid: true,
      reason: '',
    };
  }
  
  // Check if role is in allowed list
  const isAllowed = PROVIDER_ALLOWED_ROLES.some(allowedRole =>
    [...canonicalRoles].some((value) => value.includes(allowedRole))
  );
  
  if (!isAllowed) {
    return {
      isValid: false,
      reason: `Your role "${role || 'Unknown'}" does not have institutional registration privileges. Only faculty, staff, and employees can register an institution.`
    };
  }
  
  return {
    isValid: true,
    reason: ''
  };
}

/**
 * Check if user has any administrative privileges
 * @param {string|string[]} entitlements - eduPersonEntitlement values from SSO
 * @returns {boolean}
 */
export function hasAdminRole(entitlements) {
  const values = Array.isArray(entitlements) ? entitlements : [entitlements];
  return values.some(
    (value) => typeof value === 'string' && value.trim() === INSTITUTION_ADMIN_ENTITLEMENT
  );
}

/**
 * Temporary authorization policy for creating an institutional registration.
 *
 * This deliberately does not grant platform or destructive administration
 * privileges. Those operations must continue to use hasAdminRole().
 *
 * @param {{role?: string, scopedRole?: string, entitlements?: string|string[]}} sessionRoles
 * @returns {boolean}
 */
export function hasInstitutionRegistrationPrivilege({
  role,
  scopedRole,
  entitlements,
} = {}) {
  if (hasAdminRole(entitlements)) {
    return true;
  }

  return validateProviderRole(role, scopedRole).isValid;
}

/**
 * Get a user-friendly role display name
 * Based on standard eduPersonAffiliation values
 * @param {string} role - Role from SSO
 * @returns {string}
 */
export function getRoleDisplayName(role) {
  if (!role) return 'Unknown';
  
  // Mapping based on standard eduPersonAffiliation values
  const roleMap = {
    'faculty': 'Faculty',
    'staff': 'Staff',
    'employee': 'Employee',
    'student': 'Student',
    'member': 'Member',
    'affiliate': 'Affiliate',
    'alum': 'Alumni',
    'library-walk-in': 'Library Walk-in User'
  };
  
  const lowerRole = role.toLowerCase();
  for (const [key, value] of Object.entries(roleMap)) {
    if (lowerRole.includes(key)) {
      return value;
    }
  }
  
  // Capitalize first letter if no mapping found
  return role.charAt(0).toUpperCase() + role.slice(1).toLowerCase();
}
