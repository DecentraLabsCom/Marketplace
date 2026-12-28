---
description: Troubleshoot common Marketplace login, onboarding, booking, metadata and access problems.
---

# Troubleshooting

Use the route below that matches the visible failure. Include the laboratory,
institution, approximate time and any correlation ID when contacting support.

| Symptom | First check | Escalate to |
| --- | --- | --- |
| Institutional Login is unavailable | Confirm that the institution provides the configured SSO access. | Institution identity administrator |
| An SSO user sees “Your institution is not registered yet” | Check the registrable institution domain Marketplace used and confirm that the same key is registered on-chain and mapped to a backend. | Marketplace operator or institution identity administrator |
| Registration is denied | The SSO account needs the institutional-admin entitlement or an allowed temporary faculty/staff/employee affiliation. | Institution administrator |
| Pairing offer does not appear | Check that the operator used the current challenge, the challenge has not expired and the backend can reach Marketplace. Generate a new challenge if needed. | Backend operator |
| Wallet or backend origin is wrong | Cancel the pairing. Correct the backend configuration and generate a new challenge; never approve a mismatched read-only value. | Institution administrator/backend operator |
| No credit account or insufficient credits | Ask the institution administrator to confirm the account, funding order and spending limit. | Institution administrator/backend operator |
| Reservation stays pending | Check the dashboard and provider availability. An external provider must confirm the request before it becomes confirmed. | Provider operator or institution support |
| Reservation cannot be cancelled | Refresh the reservation. Completed, expired, access-authorized and already-cancelled states are not consumer-cancellable. | Institution/provider support |
| Access button is unavailable | Check that the reservation is confirmed or active, the current time is inside the access window and the SSO session is still valid. | Provider Gateway/operator |
| Access opens but the lab is unavailable | The provider must check Gateway health, backend authorization, Guacamole/Station or FMU configuration. | Provider operator |
| Metadata is rejected or not displayed | Validate the document with the [Lab-Metadata schema](https://github.com/DecentraLabsCom/Lab-Metadata/blob/main/docs/metadata-schema.md) and verify exact HTTPS origin trust. | Provider/backend operator |
| FMU cannot be found | Confirm that the `.fmu` file is provisioned in Lab Gateway/Lab Station and that the filename matches the provider configuration. | Provider Gateway/Station operator |

Do not send passwords, SAML assertions, bearer tokens, private keys, backend
credentials or full personal-data exports in a support request. The Marketplace
contact route is the live [Contact page](https://www.decentralabs-marketplace.app/contact).

## SAML diagnostics for Marketplace operators

When sign-in fails, ask for the support reference and the time including the
time zone. Search Vercel Runtime Logs for that reference and `[SAML] Access failed`.
The `stage` field identifies the last operation attempted. A failure at
`institutional-session` means that Marketplace validated the assertion locally
and reached the institutional exchange step. Only `upstreamStatus` confirms
that an HTTP response came back. A registry failure leaves the institution's
registration status unknown. Start a fresh sign-in from the recovery page.
Reloading that page leaves the original SAML submission untouched.

For attribute checks, set `SAML_DIAGNOSTICS_DOMAINS` to the exact email domains
under investigation, separated by commas (for example `pucv.cl,mail.pucv.cl`),
and deploy. Filter for `POST /api/auth/sso/saml2/callback` and search for
`[SAML] Institution diagnostics`. This entry requires a matching mail domain
and a successfully parsed identity. Compare `schacHomeOrganization` and the
optional `assertedInstitutionId` with the computed registry key `institutionId`.
The custom IdP attribute is diagnostic only. The log also shows the received
scopes, the effective affiliation and the callback reference. It omits full
email addresses, personal identifiers and the SAML response. Clear the variable
and redeploy after the test.

For failures after login, use the reference shown by the passkey or credit
panel to find `[API error]`. Marketplace forwards the request reference as
`X-Correlation-ID` to the institutional service. Each request gets a new
reference. An upstream 502 indicates a failed service call. A local
`INSTITUTIONAL_CIRCUIT_OPEN` response (503) skips the call until the affected
service can be retried. Session creation, passkey checks and billing have
independent circuits.

Marketplace uses `schacHomeOrganization` first and resolves institution IDs to
the registrable domain using public-suffix data. For example, `dept.example.edu`
resolves to `example.edu`. Registry and backend entries must use that canonical
institution key.

Marketplace keeps the received scoped affiliations in the server session.
A role must match the exact home organization domain. When that attribute is
absent, all valid scoped affiliations must agree on one domain for role
selection. `faculty` takes precedence, followed by `staff`, `employee`, and
affiliations without provider registration privileges.

Last reviewed: 2026-12-16
