/**
 * Unit Tests for SSO (SAML) Utilities
 *
 * Tests SAML authentication functions including session management,
 * service provider configuration, identity provider setup, and SAML response parsing.
 *
 * Tests Coverage:
 * - Session creation with proper cookie configuration
 * - Service Provider initialization with environment variables
 * - Identity Provider metadata parsing and configuration
 * - SAML response parsing with various attribute formats
 * - Error handling in SAML assertion process
 * - Edge cases (missing data, malformed XML, optional attributes)
 */

import { ServiceProvider, IdentityProvider } from "saml2-js";
import xml2js from "xml2js";
import { X509Certificate } from "node:crypto";
import {
  createSession,
  createServiceProvider,
  createIdentityProvider,
  parseSAMLResponse,
} from "../sso";

// Mock dependencies
jest.mock("saml2-js");
jest.mock("xml2js");
jest.mock("node:crypto", () => {
  const actual = jest.requireActual("node:crypto");
  return {
    ...actual,
    X509Certificate: jest.fn(),
  };
});
jest.mock("@/utils/dev/logger", () => ({
  __esModule: true,
  default: {
    error: jest.fn(),
    log: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
  },
}));

// Mock jsonwebtoken for sessionCookie
jest.mock("jsonwebtoken", () => ({
  sign: jest.fn((payload, secret, options) => {
    // Return a mock JWT that encodes the payload for testing
    return `mock-jwt-${JSON.stringify(payload)}`;
  }),
  verify: jest.fn((token, secret, options) => {
    // Extract payload from mock JWT
    if (token.startsWith('mock-jwt-')) {
      return JSON.parse(token.replace('mock-jwt-', ''));
    }
    throw new Error('Invalid token');
  }),
}));

// Mock fetch globally
global.fetch = jest.fn();

describe("SSO Utilities", () => {
  // Store original env
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();

    // Reset process.env with default test values
    process.env = {
      ...originalEnv,
      NODE_ENV: "test",
      SAML_SP_PRIVATE_KEY: "test-private-key\\nwith-newlines",
      SAML_SP_CERTIFICATE: "test-certificate\\nwith-newlines",
      MARKETPLACE_BASE_URL: "https://sp.example.com",
      NEXT_PUBLIC_SAML_IDP_METADATA_URL: "https://idp.example.com/metadata",
    };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe("createSession", () => {
    test("creates an opaque server-side session cookie", async () => {
      const mockResponse = {
        cookies: {
          set: jest.fn(),
        },
      };

      const userData = {
        id: "user123",
        email: "user@example.com",
        name: "Test User",
      };

      await createSession(mockResponse, userData);

      // The browser receives only the high-entropy server-session identifier.
      expect(mockResponse.cookies.set).toHaveBeenCalledWith(
        "__Host-user_session",
        expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
        expect.objectContaining({
          httpOnly: true,
          sameSite: "lax",
          path: "/",
          maxAge: 60 * 60,
        })
      );
    });

    test("sets secure flag in production environment", async () => {
      process.env.NODE_ENV = "production";
      // The encryption key is deliberately distinct from any session-signing secret.
      process.env.SESSION_ENCRYPTION_KEY = "a".repeat(64);
      global.fetch.mockResolvedValue({ ok: true, json: async () => ({ result: 'OK' }) });

      const mockResponse = {
        cookies: {
          set: jest.fn(),
        },
      };

      const userData = { id: "user123", email: "user@example.com" };

      process.env.KV_REST_API_URL = "https://session-store.example.com"
      process.env.KV_REST_API_TOKEN = "test-token"
      await createSession(mockResponse, userData);

      expect(mockResponse.cookies.set).toHaveBeenCalledWith(
        "__Host-user_session",
        expect.any(String),
        expect.objectContaining({
          secure: true,
        })
      );
    });

    test("persists complex user data behind an opaque cookie", async () => {
      const mockResponse = {
        cookies: {
          set: jest.fn(),
        },
      };

      const complexUserData = {
        id: "user123",
        email: "user@example.com",
        name: "Test User",
        affiliation: "university.edu",
        role: "student",
        organizationName: "Test University",
      };

      await createSession(mockResponse, complexUserData);

      const callArgs = mockResponse.cookies.set.mock.calls[0];
      const token = callArgs[1];
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(token).not.toContain("user123");
      expect(token).not.toContain("user@example.com");
    });
  });

  describe("createServiceProvider", () => {
    test("rejects an expired SP certificate in production", () => {
      process.env.NODE_ENV = "production";
      X509Certificate.mockImplementation(() => ({
        validFrom: "May 8 20:01:09 2025 GMT",
        validTo: "May 8 20:01:09 2026 GMT",
      }));

      expect(() => createServiceProvider()).toThrow(
        "SAML SP certificate is expired",
      );
      expect(ServiceProvider).not.toHaveBeenCalled();
    });

    test("accepts a currently valid SP certificate in production", () => {
      process.env.NODE_ENV = "production";
      X509Certificate.mockImplementation(() => ({
        validFrom: "May 8 2025 20:01:09 GMT",
        validTo: "May 8 2036 20:01:09 GMT",
      }));
      ServiceProvider.mockImplementation(() => ({}));

      expect(() => createServiceProvider()).not.toThrow();
      expect(ServiceProvider).toHaveBeenCalledTimes(1);
    });

    test("creates ServiceProvider with correct configuration", () => {
      const mockSP = { entity_id: "test-sp" };
      ServiceProvider.mockImplementation(() => mockSP);

      const result = createServiceProvider();

      expect(ServiceProvider).toHaveBeenCalledWith({
        entity_id: "https://sp.example.com/api/auth/sso/saml2/metadata",
        assert_endpoint: "https://sp.example.com/api/auth/sso/saml2/callback",
        private_key: "test-private-key\nwith-newlines",
        certificate: "test-certificate\nwith-newlines",
        allow_unencrypted_assertion: true,
      });

      expect(result).toBe(mockSP);
      expect(typeof mockSP.createSingleLogoutServiceUrl).toBe("function");
      expect(
        mockSP.createSingleLogoutServiceUrl({
          request_body: {
            SAMLRequest: "REQ",
            RelayState: "STATE",
          },
        })
      ).toBe("https://sp.example.com/api/auth/sso/saml2/logout?SAMLRequest=REQ&RelayState=STATE");
    });

    test("replaces escaped newlines in private key and certificate", () => {
      process.env.SAML_SP_PRIVATE_KEY = "line1\\nline2\\nline3";
      process.env.SAML_SP_CERTIFICATE = "cert1\\ncert2\\ncert3";

      ServiceProvider.mockImplementation(() => ({}));

      createServiceProvider();

      expect(ServiceProvider).toHaveBeenCalledWith(
        expect.objectContaining({
          private_key: "line1\nline2\nline3",
          certificate: "cert1\ncert2\ncert3",
        })
      );
    });

    test("handles missing environment variables gracefully", () => {
      delete process.env.SAML_SP_PRIVATE_KEY;
      delete process.env.SAML_SP_CERTIFICATE;

      ServiceProvider.mockImplementation(() => ({}));

      createServiceProvider();

      expect(ServiceProvider).toHaveBeenCalledWith(
        expect.objectContaining({
          private_key: "",
          certificate: "",
        })
      );
    });

    test("handles undefined environment variables", () => {
      process.env.SAML_SP_PRIVATE_KEY = undefined;
      process.env.SAML_SP_CERTIFICATE = undefined;

      ServiceProvider.mockImplementation(() => ({}));

      createServiceProvider();

      expect(ServiceProvider).toHaveBeenCalledWith(
        expect.objectContaining({
          private_key: "",
          certificate: "",
        })
      );
    });

    test("derives SingleLogoutService when only the base URL is configured", () => {
      delete process.env.MARKETPLACE_BASE_URL;
      delete process.env.VERCEL_URL;
      process.env.NODE_ENV = "development";
      const mockSP = {};
      ServiceProvider.mockImplementation(() => mockSP);

      createServiceProvider();

      expect(typeof mockSP.createSingleLogoutServiceUrl).toBe("function");
      expect(mockSP.createSingleLogoutServiceUrl({ request_body: {} }))
        .toBe("http://localhost:3000/api/auth/sso/saml2/logout");
    });
  });

  describe("createIdentityProvider", () => {
    const mockMetadataXML = `<?xml version="1.0"?>
      <md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata">
        <md:IDPSSODescriptor>
          <md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="https://idp.example.com/sso"/>
          <md:SingleLogoutService Location="https://idp.example.com/logout"/>
          <md:KeyDescriptor>
            <ds:KeyInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#">
              <ds:X509Data>
                <ds:X509Certificate>MIIC8DCCAdigAwIBAgIQBQa</ds:X509Certificate>
              </ds:X509Data>
            </ds:KeyInfo>
          </md:KeyDescriptor>
        </md:IDPSSODescriptor>
      </md:EntityDescriptor>`;

    beforeEach(() => {
      global.fetch.mockResolvedValue({
        text: jest.fn().mockResolvedValue(mockMetadataXML),
      });
    });

    test("fetches and parses IDP metadata", async () => {
      xml2js.parseStringPromise.mockResolvedValue({
        "md:EntityDescriptor": {
          $: { entityID: "https://idp.example.com/entity" },
          "md:IDPSSODescriptor": {
            "md:SingleSignOnService": {
              $: {
                Binding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect",
                Location: "https://idp.example.com/sso",
              },
            },
            "md:SingleLogoutService": {
              $: { Location: "https://idp.example.com/logout" },
            },
            "md:KeyDescriptor": {
              "ds:KeyInfo": {
                "ds:X509Data": {
                  "ds:X509Certificate": "MIIC8DCCAdigAwIBAgIQBQa",
                },
              },
            },
          },
        },
      });

      const mockIDP = { sso_login_url: "test-url" };
      IdentityProvider.mockImplementation(() => mockIDP);

      const result = await createIdentityProvider();

      expect(global.fetch).toHaveBeenCalledWith(
        "https://idp.example.com/metadata"
      );
      expect(xml2js.parseStringPromise).toHaveBeenCalledWith(mockMetadataXML, {
        explicitArray: false,
      });
      expect(result).toBe(mockIDP);
      expect(result.entity_id).toBe("https://idp.example.com/entity");
      expect(result.signing_certificates).toEqual([
        "-----BEGIN CERTIFICATE-----\nMIIC8DCCAdigAwIBAgIQBQa\n-----END CERTIFICATE-----",
      ]);
    });

    test("creates IdentityProvider with correct URLs and certificates", async () => {
      xml2js.parseStringPromise.mockResolvedValue({
        "md:EntityDescriptor": {
          "md:IDPSSODescriptor": {
            "md:SingleSignOnService": {
              $: {
                Binding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect",
                Location: "https://idp.example.com/sso",
              },
            },
            "md:SingleLogoutService": {
              $: { Location: "https://idp.example.com/logout" },
            },
            "md:KeyDescriptor": {
              "ds:KeyInfo": {
                "ds:X509Data": {
                  "ds:X509Certificate": "MIIC8DCCAdigAwIBAgIQBQa",
                },
              },
            },
          },
        },
      });

      IdentityProvider.mockImplementation(() => ({}));

      await createIdentityProvider();

      expect(IdentityProvider).toHaveBeenCalledWith({
        sso_login_url: "https://idp.example.com/sso",
        sso_logout_url: "https://idp.example.com/logout",
        certificates: [
          "-----BEGIN CERTIFICATE-----\nMIIC8DCCAdigAwIBAgIQBQa\n-----END CERTIFICATE-----",
        ],
      });
    });

    test("handles multiple SingleSignOnService entries", async () => {
      xml2js.parseStringPromise.mockResolvedValue({
        "md:EntityDescriptor": {
          "md:IDPSSODescriptor": {
            "md:SingleSignOnService": [
              {
                $: {
                  Binding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST",
                  Location: "https://idp.example.com/sso-post",
                },
              },
              {
                $: {
                  Binding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect",
                  Location: "https://idp.example.com/sso-redirect",
                },
              },
            ],
            "md:SingleLogoutService": {
              $: { Location: "https://idp.example.com/logout" },
            },
            "md:KeyDescriptor": {
              "ds:KeyInfo": {
                "ds:X509Data": {
                  "ds:X509Certificate": "ABC123",
                },
              },
            },
          },
        },
      });

      IdentityProvider.mockImplementation(() => ({}));

      await createIdentityProvider();

      expect(IdentityProvider).toHaveBeenCalledWith(
        expect.objectContaining({
          sso_login_url: "https://idp.example.com/sso-redirect",
        })
      );
    });

    test("handles multiple KeyDescriptors", async () => {
      xml2js.parseStringPromise.mockResolvedValue({
        "md:EntityDescriptor": {
          "md:IDPSSODescriptor": {
            "md:SingleSignOnService": {
              $: {
                Binding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect",
                Location: "https://idp.example.com/sso",
              },
            },
            "md:SingleLogoutService": {
              $: { Location: "https://idp.example.com/logout" },
            },
            "md:KeyDescriptor": [
              {
                "ds:KeyInfo": {
                  "ds:X509Data": {
                    "ds:X509Certificate": "CERT1",
                  },
                },
              },
              {
                "ds:KeyInfo": {
                  "ds:X509Data": {
                    "ds:X509Certificate": "CERT2",
                  },
                },
              },
            ],
          },
        },
      });

      IdentityProvider.mockImplementation(() => ({}));

      await createIdentityProvider();

      expect(IdentityProvider).toHaveBeenCalledWith(
        expect.objectContaining({
          certificates: [
            "-----BEGIN CERTIFICATE-----\nCERT1\n-----END CERTIFICATE-----",
            "-----BEGIN CERTIFICATE-----\nCERT2\n-----END CERTIFICATE-----",
          ],
        })
      );
    });

    test("formats certificates correctly with 64-character lines", async () => {
      const longCert = "A".repeat(128); // 128 characters

      xml2js.parseStringPromise.mockResolvedValue({
        "md:EntityDescriptor": {
          "md:IDPSSODescriptor": {
            "md:SingleSignOnService": {
              $: {
                Binding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect",
                Location: "https://idp.example.com/sso",
              },
            },
            "md:SingleLogoutService": {
              $: { Location: "https://idp.example.com/logout" },
            },
            "md:KeyDescriptor": {
              "ds:KeyInfo": {
                "ds:X509Data": {
                  "ds:X509Certificate": `  ${longCert}  `, // With whitespace
                },
              },
            },
          },
        },
      });

      IdentityProvider.mockImplementation(() => ({}));

      await createIdentityProvider();

      const expectedCert = `-----BEGIN CERTIFICATE-----\n${"A".repeat(
        64
      )}\n${"A".repeat(64)}\n-----END CERTIFICATE-----`;

      expect(IdentityProvider).toHaveBeenCalledWith(
        expect.objectContaining({
          certificates: [expectedCert],
        })
      );
    });

    test("handles multiple SingleLogoutService entries", async () => {
      xml2js.parseStringPromise.mockResolvedValue({
        "md:EntityDescriptor": {
          "md:IDPSSODescriptor": {
            "md:SingleSignOnService": {
              $: {
                Binding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect",
                Location: "https://idp.example.com/sso",
              },
            },
            "md:SingleLogoutService": [
              { $: { Location: "https://idp.example.com/logout1" } },
              { $: { Location: "https://idp.example.com/logout2" } },
            ],
            "md:KeyDescriptor": {
              "ds:KeyInfo": {
                "ds:X509Data": {
                  "ds:X509Certificate": "ABC",
                },
              },
            },
          },
        },
      });

      IdentityProvider.mockImplementation(() => ({}));

      await createIdentityProvider();

      expect(IdentityProvider).toHaveBeenCalledWith(
        expect.objectContaining({
          sso_logout_url: "https://idp.example.com/logout1",
        })
      );
    });

    test("uses test IdP metadata URL when test metadata is configured in non-production", async () => {
      process.env.NEXT_PUBLIC_SAML_TEST_IDP_METADATA_URL =
        "https://test-idp.example.com/metadata";
      process.env.NODE_ENV = "development";

      xml2js.parseStringPromise.mockResolvedValue({
        "md:EntityDescriptor": {
          "md:IDPSSODescriptor": {
            "md:SingleSignOnService": {
              $: {
                Binding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect",
                Location: "https://idp.example.com/sso",
              },
            },
            "md:SingleLogoutService": {
              $: { Location: "https://idp.example.com/logout" },
            },
            "md:KeyDescriptor": {
              "ds:KeyInfo": {
                "ds:X509Data": {
                  "ds:X509Certificate": "MIIC8DCCAdigAwIBAgIQBQa",
                },
              },
            },
          },
        },
      });

      IdentityProvider.mockImplementation(() => ({}));

      await createIdentityProvider();

      expect(global.fetch).toHaveBeenCalledWith(
        "https://test-idp.example.com/metadata"
      );
    });
  });

  describe("parseSAMLResponse", () => {
    let mockSP;
    let mockIDP;

    function mockSamlAttributes(attributes) {
      mockSP.post_assert.mockImplementation((_idp, _options, callback) => {
        callback(null, {
          user: {
            attributes: {
              eduPersonPrincipalName: "person@pucv.cl",
              mail: "person@mail.pucv.cl",
              displayName: "Test User",
              ...attributes,
            },
          },
        });
      });
    }

    beforeEach(() => {
      mockSP = {
        post_assert: jest.fn(),
      };
      mockIDP = { sso_login_url: "test" };

      ServiceProvider.mockImplementation(() => mockSP);
      IdentityProvider.mockImplementation(() => mockIDP);

      global.fetch.mockResolvedValue({
        text: jest.fn().mockResolvedValue("<xml/>"),
      });

      xml2js.parseStringPromise.mockResolvedValue({
        "md:EntityDescriptor": {
          "md:IDPSSODescriptor": {
            "md:SingleSignOnService": {
              $: {
                Binding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect",
                Location: "https://idp.example.com/sso",
              },
            },
            "md:SingleLogoutService": {
              $: { Location: "https://idp.example.com/logout" },
            },
            "md:KeyDescriptor": {
              "ds:KeyInfo": {
                "ds:X509Data": {
                  "ds:X509Certificate": "CERT",
                },
              },
            },
          },
        },
      });
    });

    test("parses SAML response and extracts user data", async () => {
      const mockSAMLAssertion = {
        user: {
          name_id: "saml-name-id-1",
          session_index: "saml-session-index-1",
          attributes: {
            eduPersonTargetedID: "targeted-user-1",
            eduPersonPrincipalName: "user@university.edu",
            puc: "ignored-puc",
            mail: "user@example.com",
            displayName: "Test User",
            schacHomeOrganization: "university.edu",
            eduPersonAffiliation: "student",
            eduPersonScopedAffiliation: "student@university.edu",
            eduPersonEntitlement: [
              "urn:example:library-access",
              "urn:decentralabs:entitlement:institution-admin",
            ],
            // note: personalUniqueCode no longer relevant
            organizationName: "Test University",
          },
        },
      };

      mockSP.post_assert.mockImplementation((idp, options, callback) => {
        callback(null, mockSAMLAssertion);
      });

      const result = await parseSAMLResponse("saml-response-data");

      expect(result).toEqual({
        id: "user@university.edu|targeted-user-1",
        eduPersonTargetedID: "targeted-user-1",
        eduPersonPrincipalName: "user@university.edu",
        email: "user@example.com",
        name: "Test User",
        authType: "sso",
        isSSO: true,
        affiliation: "university.edu",
        schacHomeOrganization: "university.edu",
        role: "student@university.edu", // scopedAffiliation takes precedence
        scopedRole: "student@university.edu",
        eduPersonScopedAffiliation: "student@university.edu",
        eduPersonScopedAffiliations: ["student@university.edu"],
        entitlements: [
          "urn:example:library-access",
          "urn:decentralabs:entitlement:institution-admin",
        ],
        organizationName: "Test University",
        samlNameId: "saml-name-id-1",
        samlSessionIndex: "saml-session-index-1",
      });
    });

    test.each([
      [["student@pucv.cl", "staff@pucv.cl"], "staff@pucv.cl"],
      [["staff@pucv.cl", "student@pucv.cl"], "staff@pucv.cl"],
      [["member@pucv.cl", "employee@pucv.cl", "staff@pucv.cl"], "staff@pucv.cl"],
      [["staff@pucv.cl", "faculty@pucv.cl"], "faculty@pucv.cl"],
    ])("chooses one effective role from %j", async (values, effectiveRole) => {
      mockSamlAttributes({ sHO: "pucv.cl", ePSA: values });

      expect(await parseSAMLResponse("saml-response-data")).toMatchObject({
        affiliation: "pucv.cl",
        role: effectiveRole,
        scopedRole: effectiveRole,
        eduPersonScopedAffiliation: effectiveRole,
        eduPersonScopedAffiliations: values,
      });
    });

    test("combines affiliation aliases and only ranks roles scoped to the home organization", async () => {
      mockSamlAttributes({
        sHO: "PUCV.CL",
        ePSA: ["faculty@mail.pucv.cl", "student@pucv.cl"],
        "urn:oid:1.3.6.1.4.1.5923.1.1.1.9": " Staff@PUCV.CL ",
      });

      const result = await parseSAMLResponse("saml-response-data");

      expect(result.role).toBe("staff@pucv.cl");
      expect(result.eduPersonScopedAffiliations).toHaveLength(3);
      expect(result.eduPersonScopedAffiliations).toEqual(expect.arrayContaining([
        "faculty@mail.pucv.cl", "student@pucv.cl", "Staff@PUCV.CL",
      ]));
    });

    test.each([
      ["pucv.cl", ["faculty@example.org"]],
      [undefined, ["faculty@example.org", "student@pucv.cl"]],
      ["pucv.cl", ["student@pucv.cl,faculty@pucv.cl"]],
    ])("does not grant a role when scoped affiliations cannot establish a role for %s", async (home, values) => {
      mockSamlAttributes({ sHO: home, ePSA: values, ePA: "faculty" });

      expect(await parseSAMLResponse("saml-response-data")).toMatchObject({
        role: null,
        scopedRole: null,
        eduPersonScopedAffiliations: values,
      });
    });

    test("collapses department domains for institution identity while preserving role scope", async () => {
      const affiliations = ["faculty@dept.example.edu"];
      mockSamlAttributes({ ePSA: affiliations });

      expect(await parseSAMLResponse("saml-response-data")).toMatchObject({
        affiliation: "example.edu",
        schacHomeOrganization: null,
        role: "faculty@dept.example.edu",
        scopedRole: "faculty@dept.example.edu",
        eduPersonScopedAffiliation: "faculty@dept.example.edu",
        eduPersonScopedAffiliations: affiliations,
      });
    });

    test("uses the unscoped role when the assertion has no scoped affiliations", async () => {
      mockSamlAttributes({ sHO: "pucv.cl", ePA: "staff" });

      expect(await parseSAMLResponse("saml-response-data")).toMatchObject({
        role: "staff",
        scopedRole: null,
        eduPersonScopedAffiliations: [],
      });
    });

    test("marks metadata outages as service failures", async () => {
      global.fetch.mockResolvedValueOnce({ ok: false, status: 503 })
      await expect(parseSAMLResponse("data")).rejects.toMatchObject({ code: "SAML_METADATA_UNAVAILABLE" })
    });

    test("diagnoses the custom institutionId without using it to choose a backend", async () => {
      const log = jest.spyOn(console, "info").mockImplementation(() => {})
      try {
        process.env.SAML_DIAGNOSTICS_DOMAINS = "mail.pucv.cl"
        mockSamlAttributes({ schacHomeOrganization: "pucv.cl", institutionId: "other.example" })
        const result = await parseSAMLResponse("data", "request-ref")
        expect(result.affiliation).toBe("pucv.cl")
        expect(log).toHaveBeenCalledWith("[SAML] Institution diagnostics", expect.objectContaining({
          correlationId: "request-ref", assertedInstitutionId: "other.example", institutionId: "pucv.cl",
        }))
      } finally { log.mockRestore() }
    });

    test("logs only the institutional diagnostic for the configured mail domains", async () => {
      const log = jest.spyOn(console, "info").mockImplementation(() => {});
      const attributes = {
        sHO: "pucv.cl",
        ePSA: ["student@pucv.cl", "staff@pucv.cl", "private-user@pucv.cl"],
      };

      try {
        delete process.env.SAML_DIAGNOSTICS_DOMAINS;
        mockSamlAttributes(attributes);
        await parseSAMLResponse("saml-response-data");
        process.env.SAML_DIAGNOSTICS_DOMAINS = "pucv.cl";
        await parseSAMLResponse("saml-response-data");
        expect(log).not.toHaveBeenCalled();

        process.env.SAML_DIAGNOSTICS_DOMAINS = "pucv.cl,mail.pucv.cl";
        await parseSAMLResponse("saml-response-data");
        expect(log).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledWith("[SAML] Institution diagnostics", {
          mailDomain: "mail.pucv.cl",
          schacHomeOrganizationPresent: true,
          schacHomeOrganization: "pucv.cl",
          eduPersonScopedAffiliationCount: 3,
          eduPersonScopedAffiliations: ["student@pucv.cl", "staff@pucv.cl"],
          institutionId: "pucv.cl",
          effectiveScopedAffiliation: "staff@pucv.cl",
        });
      } finally {
        log.mockRestore();
      }
    });

    test("derives institution domain from scoped affiliation when schacHomeOrganization is missing", async () => {
      const mockSAMLAssertion = {
        user: {
          attributes: {
            eduPersonPrincipalName: "scoped@campus.edu",
            eduPersonTargetedID: "targeted-user-id",
            mail: "scoped@campus.edu",
            displayName: "Scoped User",
            eduPersonScopedAffiliation: "member@campus.edu",
          },
        },
      };

      mockSP.post_assert.mockImplementation((idp, options, callback) => {
        callback(null, mockSAMLAssertion);
      });

      const result = await parseSAMLResponse("saml-response-data");

      expect(result.id).toBe("scoped@campus.edu|targeted-user-id");
      expect(result.email).toBe("scoped@campus.edu");
      expect(result.affiliation).toBe("campus.edu");
      expect(result.schacHomeOrganization).toBeNull();
      expect(result.eduPersonScopedAffiliation).toBe("member@campus.edu");
      expect(result.scopedRole).toBe("member@campus.edu");
    });

    test("uses eduPersonPrincipalName as stable id when eduPersonTargetedID is missing", async () => {
      const mockSAMLAssertion = {
        user: {
          attributes: {
            eduPersonPrincipalName: "user@campus.edu",
            mail: "user@campus.edu",
            displayName: "Campus User",
            schacHomeOrganization: "campus.edu",
          },
        },
      };

      mockSP.post_assert.mockImplementation((idp, options, callback) => {
        callback(null, mockSAMLAssertion);
      });

      const result = await parseSAMLResponse("saml-response-data");

      expect(result.id).toBe("user@campus.edu");
      expect(result.eduPersonPrincipalName).toBe("user@campus.edu");
      expect(result.eduPersonTargetedID).toBeUndefined();
      expect(result.affiliation).toBe("campus.edu");
    });

    test("uses only eduPersonPrincipalName when stable id mode is principal", async () => {
      process.env.NEXT_PUBLIC_SAML_STABLE_USER_ID_MODE = "principal";

      const mockSAMLAssertion = {
        user: {
          attributes: {
            eduPersonPrincipalName: "user@campus.edu",
            eduPersonTargetedID: "targeted-user-id",
            mail: "user@campus.edu",
            displayName: "Campus User",
            schacHomeOrganization: "campus.edu",
          },
        },
      };

      mockSP.post_assert.mockImplementation((idp, options, callback) => {
        callback(null, mockSAMLAssertion);
      });

      const result = await parseSAMLResponse("saml-response-data");

      expect(result.id).toBe("user@campus.edu");
      expect(result.eduPersonTargetedID).toBe("targeted-user-id");
    });

    test("handles array attributes correctly", async () => {
      const mockSAMLAssertion = {
        user: {
          attributes: {
            eduPersonTargetedID: ["targeted-user-array", "targeted-user-2"],
            eduPersonPrincipalName: ["user@org.edu", "other@org.edu"],
            mail: ["primary@example.com", "secondary@example.com"],
            displayName: ["Primary Name", "Alt Name"],
            schacHomeOrganization: ["org1.edu", "org2.edu"],
          },
        },
      };

      mockSP.post_assert.mockImplementation((idp, options, callback) => {
        callback(null, mockSAMLAssertion);
      });

      const result = await parseSAMLResponse("saml-response-data");

      // Should extract first element from arrays
      expect(result.id).toBe("user@org.edu|targeted-user-array");
      expect(result.email).toBe("primary@example.com");
      expect(result.name).toBe("Primary Name");
      expect(result.affiliation).toBe("org1.edu");
    });

    test("handles missing optional organizationName attribute", async () => {
      const mockSAMLAssertion = {
        user: {
          attributes: {
            eduPersonTargetedID: "targeted-user-3",
            eduPersonPrincipalName: "user@example.edu",
            mail: "user@example.com",
            displayName: "Test User",
            schacHomeOrganization: "university.edu",
            // organizationName is missing
          },
        },
      };

      mockSP.post_assert.mockImplementation((idp, options, callback) => {
        callback(null, mockSAMLAssertion);
      });

      const result = await parseSAMLResponse("saml-response-data");

      expect(result.organizationName).toBeNull();
    });

    test("handles organizationName as array", async () => {
      const mockSAMLAssertion = {
        user: {
          attributes: {
            eduPersonTargetedID: "targeted-user-4",
            eduPersonPrincipalName: "user@org.edu",
            puc: "user123",
            mail: "user@example.com",
            displayName: "Test User",
            organizationName: ["University A", "University B"],
          },
        },
      };

      mockSP.post_assert.mockImplementation((idp, options, callback) => {
        callback(null, mockSAMLAssertion);
      });

      const result = await parseSAMLResponse("saml-response-data");

      expect(result.organizationName).toBe("University A");
    });

    test("calls post_assert with correct parameters", async () => {
      mockSP.post_assert.mockImplementation((idp, options, callback) => {
        callback(null, { user: { attributes: {
          eduPersonTargetedID: 'targeted-user-5',
          eduPersonPrincipalName: 'user@test.edu',
          mail: 'user@test.edu',
          displayName: 'User Test',
        } } });
      });

      await parseSAMLResponse("test-saml-response");

      expect(mockSP.post_assert).toHaveBeenCalledWith(
        mockIDP,
        { request_body: { SAMLResponse: "test-saml-response" } },
        expect.any(Function)
      );
    });

    test("rejects promise on SAML assertion error", async () => {
      const assertionError = new Error("Invalid SAML assertion");

      mockSP.post_assert.mockImplementation((idp, options, callback) => {
        callback(assertionError, null);
      });

      await expect(parseSAMLResponse("invalid-saml")).rejects.toThrow(
        "Invalid SAML assertion"
      );
    });

    test("rejects when required eduPersonPrincipalName is missing", async () => {
      const mockSAMLAssertion = {
        user: {
          attributes: {
            // Most attributes missing
          },
        },
      };

      mockSP.post_assert.mockImplementation((idp, options, callback) => {
        callback(null, mockSAMLAssertion);
      });

      await expect(parseSAMLResponse("saml-response")).rejects.toThrow(
        "Missing required SAML attribute: eduPersonPrincipalName"
      );
    });

    test("rejects when attributes object is empty", async () => {
      const mockSAMLAssertion = {
        user: {
          attributes: {},
        },
      };

      mockSP.post_assert.mockImplementation((idp, options, callback) => {
        callback(null, mockSAMLAssertion);
      });

      await expect(parseSAMLResponse("saml-response")).rejects.toThrow(
        "Missing required SAML attribute: eduPersonPrincipalName"
      );
    });

    test("rejects when user object is missing in assertion", async () => {
      const mockSAMLAssertion = {
        // No user object
      };

      mockSP.post_assert.mockImplementation((idp, options, callback) => {
        callback(null, mockSAMLAssertion);
      });

      await expect(parseSAMLResponse("saml-response")).rejects.toThrow(
        "Missing required SAML attribute: eduPersonPrincipalName"
      );
    });
  });

  describe("Edge Cases", () => {
    test("createServiceProvider handles null environment variables", () => {
      process.env.SAML_SP_PRIVATE_KEY = null;
      process.env.SAML_SP_CERTIFICATE = null;

      ServiceProvider.mockImplementation(() => ({}));

      expect(() => createServiceProvider()).not.toThrow();
    });

    test("createIdentityProvider handles fetch failure", async () => {
      global.fetch.mockRejectedValue(new Error("Network error"));

      await expect(createIdentityProvider()).rejects.toThrow("Network error");
    });

    test("createIdentityProvider handles XML parsing failure", async () => {
      global.fetch.mockResolvedValue({
        text: jest.fn().mockResolvedValue("<invalid xml"),
      });

      xml2js.parseStringPromise.mockRejectedValue(new Error("XML parse error"));

      await expect(createIdentityProvider()).rejects.toThrow("XML parse error");
    });

    test("parseSAMLResponse handles null SAML response", async () => {
      ServiceProvider.mockImplementation(() => ({
        post_assert: jest.fn((idp, options, callback) => {
          callback(new Error("Invalid input"), null);
        }),
      }));

      IdentityProvider.mockImplementation(() => ({}));

      global.fetch.mockResolvedValue({
        text: jest.fn().mockResolvedValue("<xml/>"),
      });

      xml2js.parseStringPromise.mockResolvedValue({
        "md:EntityDescriptor": {
          "md:IDPSSODescriptor": {
            "md:SingleSignOnService": {
              $: {
                Binding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect",
                Location: "https://idp.example.com/sso",
              },
            },
            "md:SingleLogoutService": {
              $: { Location: "https://idp.example.com/logout" },
            },
            "md:KeyDescriptor": {
              "ds:KeyInfo": {
                "ds:X509Data": {
                  "ds:X509Certificate": "CERT",
                },
              },
            },
          },
        },
      });

      await expect(parseSAMLResponse(null)).rejects.toThrow("Invalid input");
    });
  });
});
