/**
 * Marketplace JWT Service
 * 
 * Handles JWT generation for secure communication with auth-service.
 * Uses RSA private key to sign JWTs containing user information from SAML2 sessions.
 * 
 * Security Features:
 * - RSA-256 signatures for cryptographic authentication
 * - 1-minute token expiration to prevent replay attacks
 * - Proper claim mapping from SAML2 attributes
 */

import jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';
import devLog from '@/utils/dev/logger';
import { INSTITUTIONAL_ASSERTION_HASH_VERSION } from './assertionHashVersion';
import { getSigningKeyMetadata } from './marketplaceJwks';
import { normalizeInstitutionDomain } from './institutionDomain';

class MarketplaceJwtService {
  constructor() {
    this.privateKey = null;
    this.signingKeyId = null;
    this.keyLoadAttempted = false;
    // Don't load the key in constructor - wait until it's actually needed
  }

  /**
   * Load and cache the RSA private key for JWT signing
   * Only works on server-side (Node.js environment)
   * @private
   */
  async loadPrivateKey() {
    // Browser-side guard - immediately return
    if (typeof window !== 'undefined') {
      throw new Error('JWT key loading is not available in browser environment');
    }

    // Avoid multiple load attempts
    if (this.keyLoadAttempted) {
      return;
    }
    
    this.keyLoadAttempted = true;

    try {
      // Try environment variable first (for Vercel deployment)
      if (process.env.JWT_PRIVATE_KEY) {
        this.privateKey = process.env.JWT_PRIVATE_KEY;
        devLog.log('✅ JWT private key loaded from environment variable');
        return;
      }

      // Fallback to file system (for local development)
      // Use eval to prevent webpack from bundling these modules
      const fs = eval('require')('fs');
      const path = eval('require')('path');

      const privateKeyPath = process.env.JWT_PRIVATE_KEY_PATH || 
        path.join(process.cwd(), 'certificates', 'jwt', 'marketplace-private-key.pem');
      
      if (!fs.existsSync(privateKeyPath)) {
        throw new Error(`Private key not found. Set JWT_PRIVATE_KEY environment variable or place file at: ${privateKeyPath}`);
      }

      this.privateKey = fs.readFileSync(privateKeyPath, 'utf8');
      
      // Validate PEM format
      if (!this.privateKey.includes('-----BEGIN PRIVATE KEY-----')) {
        throw new Error('Invalid private key format. Expected PEM format.');
      }

      devLog.log('✅ JWT private key loaded from file system');
      
    } catch (error) {
      devLog.error('❌ Failed to load JWT private key:', error.message);
      // Don't throw error here - let it be handled when actually needed
      this.privateKey = null;
    }
  }

  /**
   * Expose the PEM-encoded private key once loaded.
   * Ensures the key is available and throws if misconfigured.
   * @returns {Promise<string>} RSA private key in PEM format
   */
  async getPrivateKeyPem() {
    if (!this.privateKey) {
      await this.loadPrivateKey();
    }

    if (!this.privateKey) {
      throw new Error('JWT private key is not available. Check JWT_PRIVATE_KEY or JWT_PRIVATE_KEY_PATH.');
    }

    return this.privateKey;
  }

  /**
   * Return the deterministic JWK thumbprint used as the JWT protected-header
   * kid. The value is cached with the private key for the lifetime of the
   * server instance.
   *
   * @returns {Promise<string>} Current signing key identifier
   */
  async getSigningKeyId() {
    if (!this.privateKey) {
      await this.loadPrivateKey();
    }

    if (!this.privateKey) {
      throw new Error('JWT private key is not available for key identification');
    }

    if (!this.signingKeyId) {
      this.signingKeyId = (await getSigningKeyMetadata(this.privateKey)).kid;
    }

    return this.signingKeyId;
  }

  /**
   * Generate a signed JWT token for user authentication with auth-service
   * 
   * @param {Object} samlAttributes - User attributes from SAML2 session
   * @param {string} samlAttributes.puc - User's PUC from the SAML session
   * @param {string} samlAttributes.email - User's email address
   * @param {string} samlAttributes.displayName - User's display name
   * @param {string} samlAttributes.schacHomeOrganization - User's home organization
   * @param {string} samlAttributes.eduPersonScopedAffiliation - User's scoped affiliation
   * @returns {string} Signed JWT token
   * @throws {Error} If JWT generation fails
   */
  async generateJwtForUser(samlAttributes) {
    try {
      // Load private key if not already loaded
      if (!this.privateKey) {
        await this.loadPrivateKey();
      }

      // Check if key is available after loading attempt
      if (!this.privateKey) {
        throw new Error('JWT private key is not available. Check JWT_PRIVATE_KEY environment variable or key file.');
      }

      const keyId = await this.getSigningKeyId();

      // Validate required attributes
      if (!samlAttributes || !samlAttributes.puc) {
        throw new Error('PUC is required for JWT generation');
      }

      // Create JWT payload with user information
      const payload = {
        sub: samlAttributes.puc,                                         // Subject (PUC)
        email: samlAttributes.email || '',                              // User email
        puc: samlAttributes.puc,
        displayName: samlAttributes.displayName || samlAttributes.puc,   // Display name
        schacHomeOrganization: samlAttributes.schacHomeOrganization || '', // Home organization
        eduPersonScopedAffiliation: samlAttributes.eduPersonScopedAffiliation || '', // Scoped role
        iat: Math.floor(Date.now() / 1000),                            // Issued at
        exp: Math.floor(Date.now() / 1000) + parseInt(process.env.JWT_EXPIRATION_MS || '60000') / 1000 // Expires in
      };

      // Generate signed JWT with issuer in options (not payload)
      const token = jwt.sign(payload, this.privateKey, {
        algorithm: 'RS256',
        issuer: process.env.JWT_ISSUER || 'marketplace',
        keyid: keyId,
      });

      devLog.log('✅ JWT generated successfully for PUC:', samlAttributes.puc);
      devLog.log('JWT payload (sanitized):', {
        sub: payload.sub,
        email: payload.email ? '***@***.***' : '',
        displayName: payload.displayName,
        organization: payload.schacHomeOrganization,
        exp: new Date(payload.exp * 1000).toISOString()
      });

      return token;

    } catch (error) {
      devLog.error('❌ Failed to generate JWT:', error.message);
      throw new Error(`JWT generation failed: ${error.message}`, { cause: error });
    }
  }


  /**
   * Generate a signed JWT token for SAML auth-service access.
   * Includes the claims expected by blockchain-services authorize-and-issue.
   *
   * @param {Object} params
   * @param {string} params.puc - Personal unique code matching SAML assertion
   * @param {string} [params.affiliation] - Institution domain (schacHomeOrganization)
   * @param {string} params.payerInstitutionWallet - Payer institution wallet address
   * @param {string|string[]} [params.scope] - OAuth-style scope for booking info
   * @param {boolean} [params.bookingInfoAllowed] - Allow booking info claims
   * @param {string} [params.purpose] - Purpose binding for backend-side policy
   * @param {string} [params.reservationKey] - Reservation key bound to this token
  * @param {string|number} [params.labId] - Lab id bound to this token
   * @param {string} [params.samlAssertionHash] - Legacy alias for the identity evidence hash
   * @param {string} [params.samlAssertionHashVersion] - Legacy alias for the identity evidence hash version
   * @param {string} [params.identityEvidenceHash] - Provider-neutral identity evidence hash
   * @param {string} [params.identityEvidenceHashVersion] - Provider-neutral identity evidence hash version
   * @param {string} [params.identityProtocol] - Identity protocol (saml2, oidc, or vc)
   * @param {string} [params.identityProvider] - Identity provider identifier
   * @param {string} [params.identityIssuer] - Identity issuer
   * @param {string} [params.identitySubject] - External identity subject
   * @param {string} [params.stableUserIdMode] - PUC derivation mode used by Marketplace
   * @returns {Promise<string>} Signed JWT token
   */
  async generateSamlAuthToken({
    puc,
    affiliation,
    payerInstitutionWallet,
    scope = 'booking:read',
    bookingInfoAllowed = true,
    audience,
    purpose,
    reservationKey,
    labId,
    samlAssertionHash,
    samlAssertionHashVersion,
    identityEvidenceHash,
    identityEvidenceHashVersion,
    identityProtocol,
    identityProvider,
    identityIssuer,
    identitySubject,
    stableUserIdMode,
  } = {}) {
    try {
      if (!this.privateKey) {
        await this.loadPrivateKey();
      }

      if (!this.privateKey) {
        throw new Error('JWT private key is not available. Check JWT_PRIVATE_KEY environment variable or key file.');
      }

      const keyId = await this.getSigningKeyId();

      if (!puc) {
        throw new Error('puc is required for SAML auth token generation');
      }

      if (payerInstitutionWallet) {
        const trimmed = payerInstitutionWallet.trim();
        if (!/^0x[a-fA-F0-9]{40}$/.test(trimmed)) {
          throw new Error('Invalid payerInstitutionWallet address format');
        }
      }

      if (typeof audience !== 'string' || !audience.trim()) {
        throw new Error('SAML auth JWT audience is required');
      }
      const normalizedAffiliation = affiliation
        ? this.normalizeOrganizationDomain(affiliation)
        : '';

      const nowSec = Math.floor(Date.now() / 1000);
      const configuredTtl = Number.parseInt(
        process.env.MARKETPLACE_BACKEND_JWT_TTL_SECONDS || '60',
        10,
      );
      const ttlSeconds = Number.isFinite(configuredTtl) && configuredTtl > 0
        ? Math.min(configuredTtl, 60)
        : 60;
      const expSec = nowSec + ttlSeconds;

      const payload = {
        puc,
        affiliation: normalizedAffiliation,
        bookingInfoAllowed,
        scope,
        iat: nowSec,
        exp: expSec,
      };

      if (payerInstitutionWallet) {
        payload.payerInstitutionWallet = payerInstitutionWallet;
      }

      if (purpose) {
        payload.purpose = purpose;
      }

      if (reservationKey) {
        payload.reservationKey = reservationKey;
      }

      if (labId !== undefined && labId !== null && labId !== '') {
        payload.labId = String(labId);
      }

      const evidenceHash = identityEvidenceHash || samlAssertionHash;
      const evidenceHashVersion = identityEvidenceHashVersion || samlAssertionHashVersion;
      if (evidenceHash) {
        if (!/^0x[0-9a-fA-F]{64}$/.test(evidenceHash)) {
          throw new Error('Invalid identityEvidenceHash');
        }
        if (typeof evidenceHashVersion !== 'string' || !evidenceHashVersion.trim()) {
          throw new Error('Identity evidence hash version is required');
        }
        if (!identityEvidenceHash && evidenceHashVersion !== INSTITUTIONAL_ASSERTION_HASH_VERSION) {
          throw new Error('Unsupported samlAssertionHashVersion');
        }
        payload.samlAssertionHash = evidenceHash.toLowerCase();
        payload.samlAssertionHashVersion = evidenceHashVersion;
        payload.identityEvidenceHash = evidenceHash.toLowerCase();
        payload.identityEvidenceHashVersion = evidenceHashVersion;
      }

      if (identityProtocol) {
        payload.identityProtocol = identityProtocol;
      }
      if (identityProvider) {
        payload.identityProvider = identityProvider;
      }
      if (identityIssuer) {
        payload.identityIssuer = identityIssuer;
      }
      if (identitySubject) {
        payload.identitySubject = identitySubject;
      }

      if (stableUserIdMode) {
        payload.stableUserIdMode = stableUserIdMode;
      }

      const token = jwt.sign(payload, this.privateKey, {
        algorithm: 'RS256',
        issuer: process.env.JWT_ISSUER || 'marketplace',
        audience: audience.trim(),
        subject: puc,
        jwtid: randomUUID(),
        keyid: keyId,
      });

      devLog.log('INFO: SAML auth JWT generated successfully for puc:', puc);

      return token;
    } catch (error) {
      devLog.error('ERROR: Failed to generate SAML auth JWT:', error.message);
      throw new Error(`SAML auth JWT generation failed: ${error.message}`, { cause: error });
    }
  }

  /**
   * Generate a signed JWT token for intent backend authorization.
   * Intended for short-lived service-to-service calls to /intents endpoints.
   *
   * @param {Object} [options]
   * @param {string} options.scope - One concrete operation scope
   * @param {string} options.audience - Exact institutional backend origin
   * @param {string} options.institutionId - Authenticated institution identifier
   * @param {number} [options.expiresInSeconds] - TTL in seconds, capped at 60
   * @param {string} [options.subject] - Must be marketplace
   * @returns {Promise<{ token: string, expiresAt: string }>}
   */
  async generateIntentBackendToken({
    scope,
    audience,
    expiresInSeconds,
    subject = 'marketplace',
    institutionId,
    claims,
  } = {}) {
    try {
      if (!this.privateKey) {
        await this.loadPrivateKey();
      }

      if (!this.privateKey) {
        throw new Error('JWT private key is not available. Check JWT_PRIVATE_KEY environment variable or key file.');
      }

      const keyId = await this.getSigningKeyId();

      if (typeof audience !== 'string' || !audience.trim()) {
        throw new Error('Intent backend JWT audience is required');
      }
      if (typeof scope !== 'string' || !scope.trim() || /\s/.test(scope.trim())) {
        throw new Error('Intent backend JWT scope must be one concrete scope');
      }
      const claimsInstitutionId = claims && typeof claims === 'object' ? claims.institutionId : null;
      const resolvedInstitutionId = institutionId || claimsInstitutionId;
      if (typeof resolvedInstitutionId !== 'string' || !resolvedInstitutionId.trim()) {
        throw new Error('Intent backend JWT institutionId is required');
      }
      const canonicalInstitutionId = this.normalizeOrganizationDomain(resolvedInstitutionId);
      if (subject !== 'marketplace') {
        throw new Error('Intent backend JWT subject must be marketplace');
      }

      const nowSec = Math.floor(Date.now() / 1000);
      const ttlSeconds = parseInt(
        expiresInSeconds ?? process.env.INTENTS_JWT_EXPIRATION_SECONDS ?? '60',
        10,
      );
      const safeTtl = Number.isFinite(ttlSeconds) && ttlSeconds > 0
        ? Math.min(ttlSeconds, 60)
        : 60;
      const expSec = nowSec + safeTtl;

      const extraClaims = claims && typeof claims === 'object' ? { ...claims } : {};
      delete extraClaims.scope;
      delete extraClaims.scopes;
      delete extraClaims.iat;
      delete extraClaims.exp;
      delete extraClaims.iss;
      delete extraClaims.aud;
      delete extraClaims.sub;
      delete extraClaims.jti;
      delete extraClaims.institutionId;
      if (typeof extraClaims.affiliation === 'string' && extraClaims.affiliation.trim()) {
        extraClaims.affiliation = this.normalizeOrganizationDomain(extraClaims.affiliation);
      }

      const payload = {
        ...extraClaims,
        institutionId: canonicalInstitutionId,
        scope: scope.trim(),
        iat: nowSec,
        exp: expSec,
      };

      const token = jwt.sign(payload, this.privateKey, {
        algorithm: 'RS256',
        issuer: process.env.JWT_ISSUER || 'marketplace',
        audience: audience.trim(),
        subject: 'marketplace',
        jwtid: randomUUID(),
        keyid: keyId,
      });

      return {
        token,
        expiresAt: new Date(expSec * 1000).toISOString(),
      };
    } catch (error) {
      devLog.error('ERROR: Failed to generate intent backend JWT:', error.message);
      throw new Error(`Intent backend JWT generation failed: ${error.message}`, { cause: error });
    }
  }

  /**
   * Validate JWT token structure (for testing purposes)
   * Note: This doesn't verify signature, only decodes the token
   * 
   * @param {string} token - JWT token to validate
   * @returns {Object} Decoded token payload
   */
  decodeToken(token) {
    try {
      return jwt.decode(token, { complete: true });
    } catch (error) {
      devLog.error('❌ Failed to decode JWT:', error.message);
      throw new Error(`JWT decode failed: ${error.message}`, { cause: error });
    }
  }

  /**
   * Check if the JWT service is properly configured
   * @returns {Promise<boolean>} True if service is ready to generate JWTs
   */
  async isConfigured() {
    try {
      // Browser-side guard
      if (typeof window !== 'undefined') {
        return false; // Client-side, JWT service not available
      }

      // If key is already loaded, return true
      if (this.privateKey !== null) {
        return true;
      }

      // Check environment variable (without loading)
      if (process.env.JWT_PRIVATE_KEY) {
        return true;
      }

      // Check file system (local development)
      try {
        const fs = eval('require')('fs');
        const path = eval('require')('path');
        
        const privateKeyPath = process.env.JWT_PRIVATE_KEY_PATH || 
          path.join(process.cwd(), 'certificates', 'jwt', 'marketplace-private-key.pem');
        
        return fs.existsSync(privateKeyPath);
      } catch {
        return false;
      }
    } catch {
      return false;
    }
  }

  /**
   * Resolve a schacHomeOrganization-style value to the canonical institution
   * domain (the registrable domain, including private-suffix boundaries).
   * The on-chain registry stores this canonical value as its exact key.
   * @param {string} domain
   * @returns {string} Canonical institution domain
   * @throws {Error} If domain is invalid
   */
  normalizeOrganizationDomain(domain) {
    if (!domain || typeof domain !== 'string') {
      throw new Error('Organization domain is required');
    }

    const input = domain.trim();
    if (input.length < 3 || input.length > 255) {
      throw new Error('Invalid organization domain length');
    }
    if (input.includes('@')) {
      throw new Error('Organization domain must not include a scoped affiliation');
    }

    const normalized = normalizeInstitutionDomain(input);
    if (!normalized) throw new Error('Invalid organization domain');
    return normalized;
  }

  /**
   * Generate a signed JWT invite token for institutional onboarding
   * @param {Object} params
   * @param {Object} params.samlUser - User object from SAML session (src/utils/auth/sso.js)
   * @param {string[]} params.domains - Candidate organization domains (schacHomeOrganization-style)
   * @param {string} [params.expectedWallet] - Optional pre-approved wallet address
   * @returns {Promise<{ token: string, payload: Object }>}
   */
  async generateInstitutionInviteToken({ samlUser, domains, expectedWallet }) {
    try {
      if (!samlUser) {
        throw new Error('SAML user is required for invite token');
      }

      if (!Array.isArray(domains) || domains.length === 0) {
        throw new Error('At least one organization domain is required for invite token');
      }

      // Load signing key
      if (!this.privateKey) {
        await this.loadPrivateKey();
      }
      if (!this.privateKey) {
        throw new Error('JWT private key is not available for invite token');
      }

      const keyId = await this.getSigningKeyId();

      // Normalize and deduplicate domains
      const normalizedDomains = Array.from(new Set(
        domains
          .filter((d) => typeof d === 'string' && d.trim().length > 0)
          .map((d) => this.normalizeOrganizationDomain(d))
      ));

      if (normalizedDomains.length === 0) {
        throw new Error('No valid organization domains after normalization');
      }

      // Optional wallet sanity check
      let wallet = undefined;
      if (expectedWallet) {
        const trimmed = expectedWallet.trim();
        if (!/^0x[a-fA-F0-9]{40}$/.test(trimmed)) {
          throw new Error('Invalid expected wallet address format');
        }
        wallet = trimmed;
      }

      // Basic issuer identity from SAML user
      const issuerId =
        samlUser.id ||
        samlUser.username ||
        samlUser.email ||
        'unknown';

      const issuerEmail = samlUser.email || '';
      const primaryOrgCandidate =
        samlUser.affiliation ||
        samlUser.schacHomeOrganization ||
        normalizedDomains[0];
      const primaryOrg = this.normalizeOrganizationDomain(primaryOrgCandidate);

      const nowSec = Math.floor(Date.now() / 1000);
      const ttlSeconds = parseInt(process.env.INSTITUTION_INVITE_EXPIRATION_SECONDS || '259200', 10); // 3 days
      const inviteAudience = process.env.INSTITUTION_INVITE_AUDIENCE;
      if (typeof inviteAudience !== 'string' || !inviteAudience.trim()) {
        throw new Error('Institution invite JWT audience is required');
      }

      const payload = {
        type: 'institution_invite',
        organizationDomains: normalizedDomains,
        issuerUserId: issuerId,
        issuerEmail,
        issuerInstitution: primaryOrg,
        expectedWallet: wallet,
        nonce: `${issuerId}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        iat: nowSec,
        exp: nowSec + ttlSeconds,
        aud: inviteAudience.trim(),
      };

      const token = jwt.sign(payload, this.privateKey, {
        algorithm: 'RS256',
        issuer: process.env.JWT_ISSUER || 'marketplace',
        keyid: keyId,
      });

      devLog.log('? Institution invite token generated for:', issuerId, 'domains:', normalizedDomains);

      return { token, payload };
    } catch (error) {
      devLog.error('? Failed to generate institution invite token:', error.message);
      throw new Error(`Institution invite token generation failed: ${error.message}`, { cause: error });
    }
  }
}

// Create singleton instance
const marketplaceJwtService = new MarketplaceJwtService();

export default marketplaceJwtService;
