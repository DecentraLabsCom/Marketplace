import { ServiceProvider, IdentityProvider } from 'saml2-js'
import { X509Certificate } from 'node:crypto'
import xml2js from 'xml2js'
import './xmldomCompatibility'
import countries from 'i18n-iso-countries'
import enLocale from 'i18n-iso-countries/langs/en.json'
import esLocale from 'i18n-iso-countries/langs/es.json'
import devLog from '@/utils/dev/logger'
import { createSessionCookie } from './sessionCookie'
import { deleteServerSession } from './sessionStore'
import { registerSamlSessionBinding } from './samlSessionStateStore'
import { resolveInstitutionDomain } from './institutionDomain'
import { shouldIncludeEduPersonTargetedId } from './puc'
import { getSamlServiceProviderUrls } from './samlServiceProviderUrls'
import { PROVIDER_ALLOWED_ROLES } from './roleValidation'

let countriesInitialized = false

const SCOPED_AFFILIATION_KEYS = [
  'eduPersonScopedAffiliation', 'urn:oid:1.3.6.1.4.1.5923.1.1.1.9', 'ePSA',
]
const SCOPED_AFFILIATION_PRIORITY = [
  ...PROVIDER_ALLOWED_ROLES, 'student', 'member', 'affiliate', 'alum', 'library-walk-in',
]
const SAML_DNS_DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

// Expected attributes for current RedIRIS/REFEDS R&S profile integration.
// We only log key names (never values) to avoid leaking personal data.
const EXPECTED_SAML_ATTRIBUTE_KEYS = new Set([
  // REFEDS R&S / common identity attributes
  'eduPersonPrincipalName',
  'eduPersonTargetedID',
  'mail',
  'displayName',
  'givenName',
  'sn',
  'cn',
  // Required in current integration contract
  'eduPersonScopedAffiliation',
  'eduPersonEntitlement',
  // Optional institutional attributes
  'schacHomeOrganization',
  'organizationName',
  'eduPersonAffiliation',
  'c',
  'co',
  'country',
  'countryCode',
  'countryName',
  // OID aliases currently supported by the parser
  'urn:oid:1.3.6.1.4.1.25178.1.2.9',
  'urn:oid:1.3.6.1.4.1.25178.1.2.6',
  'urn:oid:1.3.6.1.4.1.5923.1.1.1.6',
  'urn:oid:1.3.6.1.4.1.5923.1.1.1.10',
  'urn:oid:0.9.2342.19200300.100.1.3',
  'urn:oid:1.3.6.1.4.1.5923.1.1.1.9',
  'urn:oid:1.3.6.1.4.1.5923.1.1.1.7',
  'urn:oid:1.3.6.1.4.1.5923.1.1.1.1',
  'urn:oid:2.16.840.1.113730.3.1.241',
  'urn:oid:2.5.4.42',
  'urn:oid:2.5.4.4',
  'urn:oid:2.5.4.10',
  'urn:oid:2.5.4.6',
  'o',
  // RedIRIS SIR federation abbreviated attribute names (only for attributes we parse)
  'ePPN',   // eduPersonPrincipalName
  'ePTI',   // eduPersonTargetedID
  'ePSA',   // eduPersonScopedAffiliation
  'ePE',    // eduPersonEntitlement
  'ePA',    // eduPersonAffiliation
  'sHO',    // schacHomeOrganization
  'dispN',  // displayName
  'gn',     // givenName
])

// Mirrors the lookup keys used in parseSAMLResponse, grouped by logical attribute.
// Used only for diagnostic logging — never for access control decisions.
const SAML_ATTRIBUTE_GROUPS = {
  required: [
    { label: 'eduPersonPrincipalName', keys: ['eduPersonPrincipalName', 'urn:oid:1.3.6.1.4.1.25178.1.2.6', 'urn:oid:1.3.6.1.4.1.5923.1.1.1.6', 'ePPN'] },
  ],
  // personName is derived: displayName OR (givenName AND sn)
  personName: {
    displayName: ['displayName', 'urn:oid:2.16.840.1.113730.3.1.241', 'dispN', 'cn'],
    givenName:   ['givenName',   'urn:oid:2.5.4.42', 'gn'],
    sn:          ['sn',          'urn:oid:2.5.4.4'],
  },
  optional: [
    { label: 'mail',                       keys: ['mail', 'urn:oid:0.9.2342.19200300.100.1.3'] },
    { label: 'eduPersonTargetedID',      keys: ['eduPersonTargetedID',      'urn:oid:1.3.6.1.4.1.5923.1.1.1.10', 'ePTI'] },
    { label: 'schacHomeOrganization',    keys: ['schacHomeOrganization',    'urn:oid:1.3.6.1.4.1.25178.1.2.9',   'sHO'] },
    { label: 'eduPersonScopedAffiliation', keys: SCOPED_AFFILIATION_KEYS },
    { label: 'eduPersonEntitlement',      keys: ['eduPersonEntitlement', 'urn:oid:1.3.6.1.4.1.5923.1.1.1.7', 'ePE'] },
    { label: 'eduPersonAffiliation',     keys: ['eduPersonAffiliation',     'urn:oid:1.3.6.1.4.1.5923.1.1.1.1',  'ePA'] },
    { label: 'organizationName',         keys: ['organizationName',         'o', 'urn:oid:2.5.4.10'] },
    { label: 'country',                  keys: ['c', 'co', 'country', 'countryCode', 'countryName', 'urn:oid:2.5.4.6'] },
  ],
}

function logReceivedAttributeKeys(attrs) {
  try {
    const keys = Object.keys(attrs || {}).sort()
    const unexpected = keys.filter((key) => !EXPECTED_SAML_ATTRIBUTE_KEYS.has(key))

    const hasAny = (keyList) => keyList.some((k) => k in attrs)

    const missingRequired = SAML_ATTRIBUTE_GROUPS.required
      .filter(({ keys: k }) => !hasAny(k))
      .map(({ label }) => label)
    const { displayName: dnKeys, givenName: gnKeys, sn: snKeys } = SAML_ATTRIBUTE_GROUPS.personName
    if (!hasAny(dnKeys) && !(hasAny(gnKeys) && hasAny(snKeys))) {
      missingRequired.push('personName (displayName or givenName+sn)')
    }

    const missingOptional = SAML_ATTRIBUTE_GROUPS.optional
      .filter(({ keys: k }) => !hasAny(k))
      .map(({ label }) => label)

    devLog.info('[SAML] Received attribute keys', {
      count: keys.length,
      keys,
      unexpectedCount: unexpected.length,
      unexpectedKeys: unexpected,
      missingRequiredCount: missingRequired.length,
      missingRequired,
      missingOptionalCount: missingOptional.length,
      missingOptional,
    })
  } catch (error) {
    devLog.warn('[SAML] Unable to log received attribute keys', error?.message || error)
  }
}

function normalizeSamlDomain(value) {
  const domain = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return SAML_DNS_DOMAIN.test(domain) ? domain : null
}

function parseScopedAffiliation(value) {
  const parts = value.toLowerCase().split('@')
  const [role, scope] = parts
  const rawDomain = normalizeSamlDomain(scope)
  if (parts.length !== 2 || !rawDomain || !SCOPED_AFFILIATION_PRIORITY.includes(role)) return null
  return { role, rawDomain }
}

function logInstitutionDiagnostics({ correlationId, assertedInstitutionId, email, homeOrganization, receivedAffiliations, validAffiliations, institutionId, effectiveScopedAffiliation }) {
  const domains = process.env.SAML_DIAGNOSTICS_DOMAINS
  if (!domains || typeof email !== 'string') return

  const at = email.lastIndexOf('@')
  const mailDomain = at > 0 ? normalizeSamlDomain(email.slice(at + 1)) : null
  if (!mailDomain || !domains.split(',').map(normalizeSamlDomain).includes(mailDomain)) return

  console.info('[SAML] Institution diagnostics', {
    ...(correlationId && { correlationId }),
    ...(assertedInstitutionId && { assertedInstitutionId: normalizeSamlDomain(assertedInstitutionId) }),
    mailDomain,
    schacHomeOrganizationPresent: Boolean(homeOrganization),
    schacHomeOrganization: normalizeSamlDomain(homeOrganization),
    eduPersonScopedAffiliationCount: receivedAffiliations.length,
    eduPersonScopedAffiliations: validAffiliations.map(({ role, rawDomain }) => `${role}@${rawDomain}`),
    institutionId: normalizeSamlDomain(institutionId),
    effectiveScopedAffiliation,
  })
}

function ensureCountryLocales() {
  if (countriesInitialized) return
  countries.registerLocale(enLocale)
  countries.registerLocale(esLocale)
  countriesInitialized = true
}

function normalizeCountryCode(value) {
  if (!value || typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length === 2) return trimmed.toUpperCase()
  ensureCountryLocales()
  return (
    countries.getAlpha2Code(trimmed, 'en') ||
    countries.getAlpha2Code(trimmed, 'es') ||
    null
  )
}

export async function createSession(response, userData) {
  // Persist the session server-side and set only its opaque identifier.
  const cookieConfigs = await createSessionCookie(userData);
  const configs = Array.isArray(cookieConfigs) ? cookieConfigs : [cookieConfigs];
  const samlNameId = String(userData?.samlNameId || '').trim()
  const samlSessionIndex = String(userData?.samlSessionIndex || '').trim()
  const sessionId = configs[0]?.value
  if (samlNameId && samlSessionIndex && sessionId) {
    try {
      await registerSamlSessionBinding({
        sessionId,
        nameId: samlNameId,
        sessionIndex: samlSessionIndex,
        ttlSeconds: configs[0]?.maxAge,
      })
    } catch (error) {
      await deleteServerSession(sessionId).catch(() => {})
      throw error
    }
  }
  configs.forEach((cookieConfig) => {
    response.cookies.set(cookieConfig.name, cookieConfig.value, {
      httpOnly: cookieConfig.httpOnly,
      secure: cookieConfig.secure,
      sameSite: cookieConfig.sameSite,
      path: cookieConfig.path,
      maxAge: cookieConfig.maxAge,
    });
  });
}

export function createServiceProvider() {
  const privateKey = process.env.SAML_SP_PRIVATE_KEY?.replace(/\\n/g, "\n") ?? "";
  const certificate = process.env.SAML_SP_CERTIFICATE?.replace(/\\n/g, "\n") ?? "";

  if (process.env.NODE_ENV === 'production') {
    if (!privateKey || !certificate) {
      throw new Error('SAML SP private key and certificate are required in production')
    }

    let parsedCertificate
    try {
      parsedCertificate = new X509Certificate(certificate)
    } catch {
      throw new Error('SAML SP certificate is invalid')
    }

    const validFrom = Date.parse(parsedCertificate.validFrom)
    const validTo = Date.parse(parsedCertificate.validTo)
    const now = Date.now()
    if (!Number.isFinite(validFrom) || !Number.isFinite(validTo)) {
      throw new Error('SAML SP certificate has invalid validity dates')
    }
    if (now < validFrom) {
      throw new Error('SAML SP certificate is not valid yet')
    }
    if (now >= validTo) {
      throw new Error('SAML SP certificate is expired')
    }
  }
  
  const { metadata, callback, logout: spLogoutUrl } = getSamlServiceProviderUrls();
  const sp = new ServiceProvider({
    entity_id: metadata,
    assert_endpoint: callback,
    private_key: privateKey,
    certificate: certificate,
    allow_unencrypted_assertion: true,
  });

  if (spLogoutUrl) {
    sp.createSingleLogoutServiceUrl = function (options) {
      const requestBody = options?.request_body || {};
      const { SAMLRequest, RelayState } = requestBody;
      const params = new URLSearchParams();
      if (SAMLRequest) params.set('SAMLRequest', SAMLRequest);
      if (RelayState) params.set('RelayState', RelayState);

      const query = params.toString();
      return query ? `${spLogoutUrl}${spLogoutUrl.includes('?') ? '&' : '?'}${query}` : spLogoutUrl;
    };
  }

  return sp;
}

function getSamlIdpMetadataUrl() {
  const prodMetadataUrl = process.env.NEXT_PUBLIC_SAML_IDP_METADATA_URL;
  const testMetadataUrl = process.env.NEXT_PUBLIC_SAML_TEST_IDP_METADATA_URL;
  const vercelEnv = process.env.VERCEL_ENV;

  const shouldUseTestMetadata = Boolean(testMetadataUrl) && (
    vercelEnv === 'preview' ||
    vercelEnv === 'development' ||
    process.env.NODE_ENV !== 'production'
  );

  const selectedMetadataUrl = shouldUseTestMetadata ? testMetadataUrl : prodMetadataUrl;
  if (!selectedMetadataUrl) {
    throw new Error('SAML IdP metadata URL is not configured');
  }

  devLog.info('[SAML] Selected IdP metadata URL', {
    selectedMetadataUrl,
    vercelEnv,
    nodeEnv: process.env.NODE_ENV,
  });

  return selectedMetadataUrl;
}

export async function createIdentityProvider() {
  const metadataUrl = getSamlIdpMetadataUrl();
  const res = await fetch(metadataUrl);
  if (res.ok === false) throw new Error('IdP metadata unavailable');
  const metadata = await res.text();
  
  // Parse XML
  const parsed = await xml2js.parseStringPromise(metadata, { explicitArray: false });

  // Navigate through the object to extract values
  const entityDescriptor = parsed["md:EntityDescriptor"] || parsed.EntityDescriptor;
  const idpSSO = entityDescriptor["md:IDPSSODescriptor"] || entityDescriptor.IDPSSODescriptor;
  const ssoServices = Array.isArray(idpSSO["md:SingleSignOnService"])
    ? idpSSO["md:SingleSignOnService"]
    : [idpSSO["md:SingleSignOnService"]];
  const sso_login_url = ssoServices.find(s => s.$.Binding.includes("HTTP-Redirect")).$.Location;

  const sloServices = idpSSO["md:SingleLogoutService"];
  const sso_logout_url = Array.isArray(sloServices)
    ? sloServices[0].$.Location
    : sloServices?.$.Location;

  const keyDescriptors = Array.isArray(idpSSO["md:KeyDescriptor"])
    ? idpSSO["md:KeyDescriptor"]
    : [idpSSO["md:KeyDescriptor"]];
  
  const certificates = keyDescriptors
    .map(k => k["ds:KeyInfo"]["ds:X509Data"]["ds:X509Certificate"])
    .filter(Boolean)
    .map(cert => {
      const clean = cert.replace(/\s+/g, '');
      const formatted = clean.match(/.{1,64}/g).join('\n');
      return `-----BEGIN CERTIFICATE-----\n${formatted}\n-----END CERTIFICATE-----`;
    });

  const signingCertificates = keyDescriptors
    .filter(k => !k.$?.use || k.$.use === 'signing')
    .map(k => k["ds:KeyInfo"]?.["ds:X509Data"]?.["ds:X509Certificate"])
    .filter(Boolean)
    .map(cert => {
      const clean = cert.replace(/\s+/g, '');
      const formatted = clean.match(/.{1,64}/g).join('\n');
      return `-----BEGIN CERTIFICATE-----\n${formatted}\n-----END CERTIFICATE-----`;
    });

  const identityProvider = new IdentityProvider({
    sso_login_url,
    sso_logout_url,
    certificates: signingCertificates.length > 0 ? signingCertificates : certificates,
  });

  // The entity ID is the trust identifier for requests received from this IdP.
  identityProvider.entity_id = entityDescriptor.$?.entityID;
  identityProvider.signing_certificates = signingCertificates.length > 0
    ? signingCertificates
    : certificates;
  return identityProvider;
}

export async function parseSAMLResponse(samlResponse, correlationId) {
  let sp
  let idp
  try {
    sp = createServiceProvider()
    idp = await createIdentityProvider()
  } catch (cause) {
    throw Object.assign(new Error('SAML configuration unavailable', { cause }), {
      code: sp ? 'SAML_METADATA_UNAVAILABLE' : 'SAML_SP_UNAVAILABLE',
    })
  }

  // Build a lowercase-keyed mirror of attributes for case-insensitive lookup
  const normalizeAttrs = (attributes) => {
    const normalized = {};
    for (const key of Object.keys(attributes || {})) {
      normalized[key.toLowerCase()] = attributes[key];
    }
    return normalized;
  };

  const getFirstAttribute = (attributes, keys) => {
    const normalizedAttributes = normalizeAttrs(attributes);
    for (const key of keys) {
      const raw = normalizedAttributes[key.toLowerCase()];
      const value = Array.isArray(raw) ? raw[0] : raw;
      if (value) return value;
    }
    return null;
  };

  const getAllAttributes = (attributes, keys) => {
    const normalizedAttributes = normalizeAttrs(attributes);
    const values = [];
    for (const key of keys) {
      const raw = normalizedAttributes[key.toLowerCase()];
      const candidates = Array.isArray(raw) ? raw : [raw];
      for (const value of candidates) {
        if (typeof value === 'string' && value.trim()) {
          values.push(value.trim());
        }
      }
    }
    return [...new Set(values)];
  };

  return new Promise((resolve, reject) => {
    sp.post_assert(idp, { request_body: { SAMLResponse: samlResponse } }, (err, samlAssertion) => {
      if (err) {
        devLog.error("SAML Assertion Error:", err);
        return reject(err);
      }

      const attrs = samlAssertion?.user?.attributes || {};
      logReceivedAttributeKeys(attrs)
      const samlNameId = typeof samlAssertion?.user?.name_id === 'string'
        ? samlAssertion.user.name_id.trim()
        : ''
      const samlSessionIndex = typeof samlAssertion?.user?.session_index === 'string'
        ? samlAssertion.user.session_index.trim()
        : ''
      
      const country = getFirstAttribute(attrs, [
        'c',
        'co',
        'country',
        'countryCode',
        'countryName',
        'urn:oid:2.5.4.6',
      ]);
      const normalizedCountry = normalizeCountryCode(country);

      const schacHomeOrganization = getFirstAttribute(attrs, [
        'schacHomeOrganization',
        'urn:oid:1.3.6.1.4.1.25178.1.2.9', // SCHAC OID for schacHomeOrganization
        'sHO',                             // RedIRIS SIR abbreviated form
      ])

      // extract eduPersonPrincipalName if provided
      const eduPersonPrincipalName = getFirstAttribute(attrs, [
        'eduPersonPrincipalName',
        'urn:oid:1.3.6.1.4.1.25178.1.2.6',
        'urn:oid:1.3.6.1.4.1.5923.1.1.1.6',
        'ePPN',                             // RedIRIS SIR abbreviated form
      ])
      const eduPersonTargetedID = getFirstAttribute(attrs, [
        'eduPersonTargetedID',
        'urn:oid:1.3.6.1.4.1.5923.1.1.1.10',
        'ePTI',                             // RedIRIS SIR abbreviated form
      ])
      if (!eduPersonPrincipalName) {
        return reject(Object.assign(new Error('Missing required SAML attribute: eduPersonPrincipalName'), { code: 'MISSING_PRINCIPAL' }))
      }
      const email = getFirstAttribute(attrs, ['mail', 'urn:oid:0.9.2342.19200300.100.1.3'])
      const displayName = getFirstAttribute(attrs, ['displayName', 'urn:oid:2.16.840.1.113730.3.1.241', 'dispN', 'cn']) // dispN/cn: RedIRIS SIR abbreviated forms
      const givenName = getFirstAttribute(attrs, ['givenName', 'urn:oid:2.5.4.42', 'gn'])                               // gn: RedIRIS SIR abbreviated form
      const sn = getFirstAttribute(attrs, ['sn', 'urn:oid:2.5.4.4'])
      const personName = displayName || ((givenName && sn) ? `${givenName} ${sn}` : null)
      if (!personName) {
        return reject(Object.assign(new Error('Missing required SAML attribute: personName (displayName or givenName+sn)'), { code: 'MISSING_NAME' }))
      }
      const receivedScopedAffiliations = getAllAttributes(attrs, SCOPED_AFFILIATION_KEYS)
      const validScopedAffiliations = receivedScopedAffiliations.map(parseScopedAffiliation).filter(Boolean)
      const eduPersonAffiliation = getFirstAttribute(attrs, ['eduPersonAffiliation', 'urn:oid:1.3.6.1.4.1.5923.1.1.1.1', 'ePA'])     // ePA: RedIRIS SIR abbreviated form
      const entitlements = getAllAttributes(attrs, [
        'eduPersonEntitlement',
        'urn:oid:1.3.6.1.4.1.5923.1.1.1.7',
        'ePE',
      ])
      const homeOrganizationDomain = resolveInstitutionDomain([schacHomeOrganization])
      const affiliation = resolveInstitutionDomain([
        homeOrganizationDomain || schacHomeOrganization,
        getFirstAttribute(attrs, SCOPED_AFFILIATION_KEYS),
        email,
      ])
      const scopedDomains = new Set(validScopedAffiliations.map(({ rawDomain }) => rawDomain))
      // Keep role scopes exact; only the institutional identity key collapses
      // department domains. Without a home organization, infer a role only
      // when every valid scoped affiliation has the same asserted domain.
      const roleDomain = normalizeSamlDomain(schacHomeOrganization) || (
        scopedDomains.size === 1 ? [...scopedDomains][0] : null
      )
      // Do not promote a department-scoped role to the institution scope.
      const roles = new Set(validScopedAffiliations
        .filter(({ rawDomain }) => roleDomain && rawDomain === roleDomain)
        .map(({ role }) => role))
      const effectiveRole = SCOPED_AFFILIATION_PRIORITY.find((role) => roles.has(role))
      const selectedAffiliation = validScopedAffiliations.find(({ role, rawDomain }) => (
        role === effectiveRole && rawDomain === roleDomain
      ))
      const scopedAffiliation = selectedAffiliation
        ? `${selectedAffiliation.role}@${selectedAffiliation.rawDomain}`
        : null

      logInstitutionDiagnostics({
        correlationId,
        // Informational only. The canonical institution always comes from the verified attributes above.
        assertedInstitutionId: getFirstAttribute(attrs, ['institutionId']),
        email,
        homeOrganization: schacHomeOrganization,
        receivedAffiliations: receivedScopedAffiliations,
        validAffiliations: validScopedAffiliations,
        institutionId: affiliation,
        effectiveScopedAffiliation: scopedAffiliation,
      })

      if (!homeOrganizationDomain && affiliation) {
        devLog.log('[SAML] Derived affiliation domain from fallback attributes:', affiliation);
      }

      const stableId = shouldIncludeEduPersonTargetedId() && eduPersonTargetedID
        ? `${eduPersonPrincipalName}|${eduPersonTargetedID}`
        : eduPersonPrincipalName

      // Build user information from the assertion
      const userData = {
        id: stableId,
        eduPersonPrincipalName: eduPersonPrincipalName || null,
        email,
        name: personName,
        authType: 'sso',
        isSSO: true,
        affiliation,
        schacHomeOrganization: homeOrganizationDomain,
        scopedRole: scopedAffiliation,
        eduPersonScopedAffiliation: scopedAffiliation,
        eduPersonScopedAffiliations: receivedScopedAffiliations,
        role: receivedScopedAffiliations.length ? scopedAffiliation : eduPersonAffiliation,
        organizationName: getFirstAttribute(attrs, ['organizationName', 'o', 'urn:oid:2.5.4.10']),
      };

      if (eduPersonTargetedID) {
        userData.eduPersonTargetedID = eduPersonTargetedID;
      }

      if (samlNameId) userData.samlNameId = samlNameId;
      if (samlSessionIndex) userData.samlSessionIndex = samlSessionIndex;

      if (entitlements.length > 0) {
        userData.entitlements = entitlements;
      }

      if (normalizedCountry) {
        userData.country = normalizedCountry;
      }

      resolve(userData);
    });
  });
}
