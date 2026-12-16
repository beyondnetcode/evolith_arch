> **Bilingual Navigation:** [Ver versión en Español](./0134-multitenant-saas-security-baseline.es.md)

# ADR-0134: Security Baseline for Multitenant SaaS Products

## Status

Proposed — 2026-12-16. Not binding until ratified. Drafted by Winston (Principal Architect) from four
independent security reviews of three satellites of the same SaaS suite; ratification by the
Architecture Board is pending and has not happened.

## Date

2026-12-16

## Context and Problem

Three satellites of one multitenant SaaS suite were reviewed on 2026-12-16 against OWASP ASVS 5.0.0,
the OWASP Top 10:2025 and the OWASP API Security Top 10 2023: a launcher and governance plane, a
master-data service, and the identity provider and authorizer every other system trusts. The reviews
produced 84 findings (7 Critical). After adversarial verification against the source code, 29 of the
30 Critical and High findings were confirmed, one was downgraded, and none was refuted.

The findings are not 84 unrelated defects. They collapse into a small number of systemic patterns,
and each pattern traces back to a gap or an ambiguity in this corpus rather than to a single team's
carelessness:

- **The tenant arrives from an unverified source** — a query string, a request body, browser storage —
  and the identity provider does not stamp `tenant_id` on every token it issues.
  [ADR-0010](./0010-multi-tenancy-architecture-strategy.md) §3 suggests verified claims; it does not
  forbid the alternatives.
- **Isolation fails open.** A global query filter that emits no `WHERE` clause when the tenant context
  is missing was a deliberate design choice, because ADR-0010 never says what a missing context must
  mean.
- **Privilege derives from membership or from a bare scope**, not from an explicit permission bound
  to a scope. One identity provider grants suite-wide super-administration to every account of the
  operator tenant. The only authorization ADR in the corpus,
  [nodejs/ADR-0012](../nodejs/0012-advanced-authorization-rbac-abac.md), is a Node.js platform
  decision; all three satellites run on .NET, so no authorization standard binds them.
- **Deployable artefacts default to development**: a Helm chart whose default environment enables an
  anonymous-as-administrator middleware, default passwords in chart values, a 32-zero-byte fallback
  encryption key, mock sign-in compiled into production bundles.
  [ADR-0119](./0119-api-security-configuration-hardening.md) §4 is worded for `NODE_ENV` in three
  internal Evolith services and does not reach charts, images or SPA bundles.
- **Administrative actions leave no immutable trace.** [ADR-0016](./0016-immutable-business-audit-trail.md)
  was written for business data and does not name administrative and security actions.
- **No security gate blocks a merge.** Two satellites have no CI; the third has a CI that has been red
  for every recent run while pull requests merge with zero reviews.
  [ADR-0005](./0005-automated-sast-quality-gates.md) requires gates but not that they be required
  checks behind branch protection.
- **No suite token profile is in force.** [core/ADR-0075](./0075-core-api-auth-strategy.md) is
  Superseded by ADR-0080 and concerned the Core's own API.
- **No decision covers personal data.** Nothing in this corpus mentions Peru's Law 29733 or its
  regulation, Supreme Decree 016-2024-JUS, in force since March 2025.

A suite that is about to take its first paying tenant cannot leave these as per-satellite judgement
calls. Every satellite inherits the weakest link: a tenant leak in the identity provider leaks into
every system that trusts its tokens.

## Objective and Scope

Bind every product that serves more than one tenant to a verifiable security baseline, expressed as a
small set of non-negotiable invariants with an external standard behind each one.

**In scope:** every satellite whose product is multitenant SaaS, its APIs, its web front ends, its
deployable artefacts (images, charts, IaC, SPA bundles) and its delivery pipeline.

**Out of scope:** the Evolith Core itself, which is a stateless evaluation engine and not an
authenticated product boundary ([ADR-0101](./0101-core-stateless-evaluation-engine.md)); the choice of
specific tools, libraries or vendors, which belongs to platform ADRs; the detailed design of MFA and of
the OpenID Connect provider, which needs its own ADRs.

## Options Considered

**Option 1 — Leave security to each satellite's local ADRs.** Rejected: that is the status quo, and
the reviews show three different answers to the same question (where the tenant comes from), two of
them wrong. Local decisions also cannot bind the identity provider that the others depend on.

**Option 2 — Rewrite ADR-0010, ADR-0016, ADR-0119 and ADR-0124 in place.** Rejected: an accepted
decision must not be silently rewritten, and those ADRs remain correct for what they decided. Their
gaps are of scope and precision, which is what an amendment is for.

**Option 3 — Adopt an external standard wholesale (for example ASVS Level 2) with no Evolith-specific
rules.** Rejected as insufficient on its own: ASVS defines *what* to verify but not the suite-level
contracts that cross satellites — which system issues the tenant claim, which one owns the tenant
lifecycle, what a missing tenant context means. Those are architectural decisions only this corpus can
make.

**Option 4 — A baseline ADR that binds satellites to external standards and adds the suite invariants,
plus dated amendments to the existing ADRs (chosen).** The external standards supply the verification
catalogue; the invariants supply the cross-satellite contracts; the amendments close the scope and
precision gaps of the accepted ADRs without erasing their reasoning.

## Decision and Rationale

### Verification levels

- Every multitenant satellite MUST meet **OWASP ASVS 5.0.0 Level 2**.
- A satellite that **issues identities or tokens, or decides authorization for other systems** (an
  identity provider or authorizer) MUST meet **ASVS 5.0.0 Level 3**.
- Every satellite MUST be free of findings, at High or Critical severity, in the categories of the
  **OWASP Top 10:2025** and the **OWASP API Security Top 10 2023**.
- A chapter or requirement is "met" only with linkable evidence (a test, a gate run, a configuration
  file). A claim without evidence counts as not met.

### I-1. The tenant comes only from a verified token

- The effective tenant of a request MUST be read from a claim of a token whose signature, issuer,
  audience and expiry have been verified, or from a server-side session bound to such a token.
- The tenant MUST NOT be taken from a route segment, a query string, a header, a request body, a
  cookie that the server did not issue, or browser storage. A route segment that names a tenant is an
  object identifier to be authorized, never the caller's tenant.
- The identity provider MUST stamp `tenant_id` on every access token it issues, without exception.
- A request authenticated without a resolvable tenant MUST be rejected (401/403).

Closes: ASVS V8, V9; A01:2025; API1:2023.

### I-2. Isolation fails closed, and tests prove it

- A missing tenant context MUST yield **no data**, never all data. Unscoped access (migrations,
  background jobs, operator tooling) MUST be explicit at the call site, MUST be limited to system
  principals, and MUST be audited.
- Repository and data-access methods that receive a tenant MUST use it.
- [ADR-0010](./0010-multi-tenancy-architecture-strategy.md) layer 1 remains primary; the database
  failsafe (layer 2) is RECOMMENDED for every store that holds tenant data.
- Every endpoint that reads or writes tenant-scoped objects MUST have an adversarial test in which a
  principal of tenant A addresses an object of tenant B and receives 403 or 404. The absence of that
  test is itself a finding.

Closes: ASVS V8, V15; A01:2025; API1:2023. Refines ADR-0010 without modifying it.

### I-3. Deny by default, per function, with server-side invariants

- Every API MUST deny unauthenticated access by default (a fallback policy); anonymous endpoints are
  declared one by one.
- Every function MUST require an explicit permission, evaluated against the caller's tenant.
  Permissions are never global (the principle of nodejs/ADR-0012 §2, promoted here to every runtime).
- Platform (operator) privilege MUST derive from an explicit permission granted by role **and** from a
  principal of the operator tenant. It MUST NOT derive from tenant membership alone, nor from a scope
  alone.
- Cross-tenant operations, tenant switching and destructive lifecycle operations (suspend, cancel,
  archive) MUST require a dedicated permission, recent authentication (step-up), a recorded reason and
  an audit event.
- A machine client may only act on the objects bound to its own client identity (for example, a
  system registering itself MUST NOT be able to overwrite another system's registration).
- Business invariants that protect the platform (for example, "the operator tenant cannot be
  cancelled") MUST be enforced in the domain on the server. A client-side check is a usability aid,
  never a control.

Closes: ASVS V2, V4, V8; A01:2025, A06:2025; API5:2023, API6:2023.

### I-4. Deployable artefacts are production by default and carry no test doors

- Every deployable artefact — container image, Helm chart, IaC module, SPA bundle, configuration file
  shipped with the product — MUST resolve an unset or blank environment to **production**, in the
  runtime's own terms (`ASPNETCORE_ENVIRONMENT`, `DOTNET_ENVIRONMENT`, `NODE_ENV`, chart values and
  template defaults alike). Non-production environments are selected explicitly, never by default.
- Development-only mechanisms (development authentication, impersonation headers, test-provider-state
  endpoints, seed data with known credentials) MUST refuse to start outside development, and the
  application MUST fail to start in production when any such switch is on, including "audit-only"
  authorization modes and administrator bypasses.
- A production build MUST NOT contain mock gateways, test users or test credentials. The pipeline
  MUST prove it by inspecting the built artefact (for example, failing the build if a mock module is
  in the module graph, and searching the output for known test markers).
- An environment that holds real people's data MUST NOT be seeded with accounts whose credentials are
  in the source code.

Closes: ASVS V13, V6; A02:2025, A07:2025; NIST SSDF PW.9.1–PW.9.2; CIS v8 4.1, 4.7. Amends ADR-0119 §4
(see below).

### I-5. Secrets and cryptography have no defaults

- No secret, password or key MUST have a default value in code, chart values or images. A missing
  secret MUST stop the start-up outside development.
- A fallback key (zero bytes, constant, derived from a public value) is FORBIDDEN in every environment.
- Data encryption MUST use authenticated encryption (AEAD, for example AES-GCM) with a key version.
- Token-signing keys MUST live in a managed secret store or HSM, and the published key set MUST allow
  rotation with overlap (current and next key).

Closes: ASVS V11, V13; A04:2025; CIS v8 3.11. Amends ADR-0124 (see below).

### I-6. Security gates block the merge, and their evidence is linkable

- The gates of [ADR-0005](./0005-automated-sast-quality-gates.md) and
  [ADR-0009](./0009-strict-dependency-pinning-vulnerability-management.md) (static analysis,
  dependency audit, secret detection), plus image and IaC scanning where those artefacts exist, MUST
  run on every pull request and MUST be **required checks** on the default and release branches.
- Those branches MUST be protected: pull request mandatory, at least one review by someone other than
  the author, no force push. A hosting plan that cannot enforce this is a blocker to be resolved, not
  a reason to waive it.
- Every library that validates tokens for other systems (SDKs) MUST be inside the pipeline.
- A gate that always fails, or that is skipped, counts as absent. A gate documented but not wired
  counts as absent.

Closes: ASVS V15; A03:2025, A08:2025; NIST SSDF PO.3, PS.1, PW.7, PW.8, RV.1; CIS v8 16.1, 16.12;
SOC 2 CC8.1; ISO/IEC 27001:2022 A.8.25, A.8.29, A.8.32.

### I-7. Administrative and security actions are audited immutably

- Every administrative or security action — tenant lifecycle, roles and permissions, configuration,
  identity-provider settings, system registration, tenant switching, credential reset — MUST emit an
  audit event to an append-only store, per [ADR-0016](./0016-immutable-business-audit-trail.md) and
  [dotnet/ADR-0062](../dotnet/0062-dotnet-immutable-audit-trail.md), with the amendment below.
- Reading audit records MUST be scoped to the caller's tenant like any other tenant data (I-2).

Closes: ASVS V16; A09:2025; SOC 2 CC7.2; ISO/IEC 27001:2022 A.8.15. Amends ADR-0016 (see below).

### I-8. Suite token profile

- Access tokens MUST carry and validators MUST check: `iss` (an HTTPS URL), `aud` (**one audience per
  receiving system**; a token for one system MUST NOT be accepted by another), `exp`, `iat`, `sub`,
  `tenant_id`, `sid` and `typ` (`at+jwt`, RFC 9068). `azp` or `client_id` MUST be present when the
  receiving system authorizes per client.
- Validators MUST pin the accepted algorithms, MUST NOT accept symmetric algorithms for tokens signed
  by the identity provider, and MUST NOT run a second, weaker validation path in parallel with the
  framework's.
- Access tokens MUST be short-lived (15 minutes or less). Revocation keys MUST include the tenant and
  the subject identifier, never an attribute that is only unique within a tenant.
- Browser applications MUST NOT keep tokens where JavaScript can read them (`localStorage`,
  `sessionStorage`, non-`HttpOnly` cookies). The Backend-for-Frontend pattern with an `HttpOnly`,
  `Secure`, `SameSite` cookie is the reference.

Closes: ASVS V3, V7, V9, V10; A07:2025; API2:2023. Replaces nothing: core/ADR-0075 is superseded and is
not amended.

### I-9. Personal data follows Law 29733 and Supreme Decree 016-2024-JUS

- Every data field that holds personal data MUST be classified in the contract that carries it, and
  masked in logs ([dotnet/ADR-0065](../dotnet/0065-dotnet-pii-safe-serilog-pipeline.md)) and in
  responses according to permission.
- Before the first real data subject: a documented legal basis and purpose per processing activity,
  a retention period with purge, a data-processing agreement with each tenant (the tenant is the
  controller, the suite operator the processor), the registration of the personal-data banks, and a
  decision on hosting region and cross-border transfer.
- A security incident involving personal data MUST be notified to the national authority (ANPD)
  within the term set by the regulation (48 hours from awareness, per the published analyses cited
  below) and, where the data subjects' rights are affected, to them. The incident runbook MUST make
  this a step with an owner.
- Browser storage MUST NOT hold personal data of other users or other tenants.

Closes: ASVS V14; ISO/IEC 27001:2022 A.5.34. The exact legal thresholds MUST be confirmed by legal
counsel; this ADR sets the engineering obligations, not the legal interpretation.

### I-10. Minimum requirements for an identity provider (ASVS Level 3)

- Multi-factor authentication MUST be a real factor verified at sign-in (TOTP with an encrypted
  secret and replay protection, or WebAuthn), and MUST be mandatory for privileged accounts.
- Changing or resetting a password MUST terminate every live session and token of that subject.
- Authentication endpoints MUST rate-limit per client address (resolved through trusted proxies only)
  and per (tenant, account); a client-supplied header MUST NOT select the rate-limit bucket.
- Responses MUST NOT reveal whether an account exists, is inactive or is locked.
- Satellites MUST NOT receive users' passwords: the provider exposes authorization code with PKCE,
  and the satellites delegate sign-in to it.

Closes: ASVS V6, V7, V10; A07:2025; API2:2023; CIS v8 6.5. The design of each flow needs its own ADR
before implementation.

### Amendments proposed to accepted ADRs

Each amendment is recorded in the target ADR as a dated section that names this ADR and states that
the accepted text stands until this ADR is ratified. On ratification, the amendments become normative
together with it.

| Target ADR | Amendment |
|---|---|
| [ADR-0119](./0119-api-security-configuration-hardening.md) | Scope extended to every multitenant satellite; rate limiting keyed on authenticated identity, anonymous traffic keyed on the client address through trusted proxies only; HSTS only over HTTPS; §4 restated for every runtime and every deployable artefact |
| [ADR-0124](./0124-credential-secret-management-standard.md) | No default secrets in code, charts or images; fallback keys forbidden; AEAD only; production fails closed instead of warning; signing keys in a managed store with rotation overlap |
| [ADR-0016](./0016-immutable-business-audit-trail.md) | Scope extended to administrative and security actions; reason captured; audit reads tenant-scoped; audit writes restricted to the system |
| [ADR-0129](./0129-ums-is-the-tenant-master.md) | Tenant suspension is a security control: a single writer of the lifecycle state, fail-closed projection, reconciliation |
| [dotnet/ADR-0065](../dotnet/0065-dotnet-pii-safe-serilog-pipeline.md) | Security events (authentication, authorization, administrative actions) go through the pipeline as structured events; console writes forbidden in production code paths |

## Evidence and Evaluation Criteria

The criteria were: (1) each invariant must close at least one verified finding; (2) each must map to
an external, citable standard; (3) each must be verifiable by a test, a gate or a configuration
check; (4) none may name a tool as the decision.

| Invariant | Findings it closes (verified 2026-12-16) | External anchors |
|---|---|---|
| I-1 | Tenant from query string in two front ends; tenant from request body in identity-provider configuration and parameters; a token type without `tenant_id` | ASVS V8/V9 · A01:2025 · API1:2023 |
| I-2 | Global filters that emit no `WHERE` without context; a repository overload that ignores its `tenantId`; audit queries without tenant filter; an API with no tenant filter at all | ASVS V8 · A01:2025 · API1:2023 · ISO 27001 A.8.3 |
| I-3 | Super-administration by operator-tenant membership; an API without a fallback policy; parameter writes by any authenticated user; system self-registration not bound to the client; platform scope not bound to the operator tenant; the operator tenant cancellable through the API | ASVS V8 · A01:2025 · API5:2023 · SOC 2 CC6.1 · ISO 27001 A.5.15, A.8.2 |
| I-4 | Helm default environment that enables anonymous-as-administrator; staging seeded with known credentials; mock sign-in and a shared test password in production bundles; authorization switches without a production guard | ASVS V13 · A02:2025 · SSDF PW.9 · CIS v8 4.1, 4.7 · ISO 27001 A.8.9, A.8.31 |
| I-5 | 32-zero-byte fallback AES key with unauthenticated CBC; default passwords in chart values; signing key in configuration with a single key and no rotation | ASVS V11 · A04:2025 · CIS v8 3.11 · ISO 27001 A.8.24 |
| I-6 | Two satellites without CI; a CI red on every recent run with merges at zero reviews; no branch protection; a broken local secret gate; token-validation SDKs outside CI | A03/A08:2025 · SSDF PO.3, PW.7, PW.8, RV.1 · CIS v8 16.1, 16.12 · SOC 2 CC8.1 |
| I-7 | Administrative commands without actor or audit; audit columns overwritten on every change and lifecycle reasons discarded; audit immutability enforced only in the ORM; audit read across tenants by actor id | ASVS V16 · A09:2025 · SOC 2 CC7.2 · ISO 27001 A.8.15 |
| I-8 | Bearer token persisted in `localStorage` under a permissive CSP; one audience for every system; no `typ` validation; a manual validation path without `iss`/`aud`; revocation keyed by e-mail | ASVS V3/V7/V9 · A07:2025 · API2:2023 · RFC 9068 · RFC 9700 |
| I-9 | Contact data without classification or retention; per-person usage analytics without legal basis; administrative data with personal data of every tenant in browser storage | ASVS V14 · ISO 27001 A.5.34 · Law 29733 · DS 016-2024-JUS |
| I-10 | MFA recorded as a state an administrator sets, never verified at sign-in; sessions surviving a password reset; rate limiting evaded with a header; account enumeration | ASVS V6/V7/V10 · A07:2025 · API2:2023 · CIS v8 6.5 |

The findings are recorded in the review reports of the satellites concerned; they are pending
registration in each satellite's gap register.

## Consequences, Risks, and Trade-offs

**Positive.** One answer per cross-satellite question, written where every satellite reads it. Each
invariant is testable, so conformance becomes a gate rather than an opinion. Security conversations
with customers and auditors (SOC 2, ISO/IEC 27001) can point at one baseline.

**Negative and accepted.** The baseline raises the cost of the first paying tenant: real MFA,
OpenID Connect delegation, append-only audit and required checks are weeks of work, not days. Branch
protection on private repositories requires a hosting plan that supports it. Front ends that are
prototypes over mocks remain acceptable as prototypes, but cannot ship until I-4 and I-8 hold.

**Risks.** (1) An invariant without its test decays into prose; the adversarial tests of I-2 and I-3
are the mitigation, and this ADR makes their absence a finding. (2) External standards move: ASVS,
the Top 10 and the API Top 10 have version cycles, and NIST SSDF 1.2 is in draft; the review trigger
below covers it. (3) The legal obligations of I-9 are an engineering reading of the regulation and
need confirmation by counsel.

**Review trigger.** A new major or minor version of ASVS, the OWASP Top 10 or the API Security Top 10;
the final publication of NIST SSDF 1.2; or an amendment to the personal-data regulation.

## References

- OWASP Application Security Verification Standard 5.0.0 (May 2025) — https://owasp.org/www-project-application-security-verification-standard/
- OWASP Top 10:2025 — https://owasp.org/Top10/
- OWASP API Security Top 10 2023 — https://owasp.org/API-Security/editions/2023/en/0x11-t10/
- OWASP Cheat Sheet Series (multitenant, authorization, session and JWT guidance) — https://cheatsheetseries.owasp.org/
- NIST SP 800-218, Secure Software Development Framework 1.1 — https://csrc.nist.gov/pubs/sp/800/218/final
- CIS Critical Security Controls v8 — https://www.cisecurity.org/controls/v8
- ISO/IEC 27001:2022 — https://www.iso.org/standard/27001
- AICPA SOC 2 — Trust Services Criteria — https://www.aicpa-cima.com/topic/audit-assurance/audit-and-assurance-greater-than-soc-2
- RFC 9068, JWT Profile for OAuth 2.0 Access Tokens — https://www.rfc-editor.org/rfc/rfc9068
- RFC 9700, Best Current Practice for OAuth 2.0 Security — https://www.rfc-editor.org/rfc/rfc9700
- Peru, Supreme Decree 016-2024-JUS (regulation of Law 29733) — https://www.congreso.gob.pe/Docs/DGP/DIDP/files/ds_016-2024-jus.pdf
- Ministry of Justice of Peru, announcement of the new regulation — https://www.gob.pe/institucion/minjus/noticias/1067368-ejecutivo-aprueba-nuevo-reglamento-de-la-ley-de-proteccion-de-datos-personales
- CMS, analysis of security-incident notification under the new regulation — https://cms.law/content/download/705947/file/Infografia%20TMC%20-%20Notificacion%20de%20incidentes%20de%20seguridad.pdf

## Related Decisions and Standards

- [ADR-0005](./0005-automated-sast-quality-gates.md) — security gates; I-6 makes them required checks.
- [ADR-0009](./0009-strict-dependency-pinning-vulnerability-management.md) — dependency governance; I-6.
- [ADR-0010](./0010-multi-tenancy-architecture-strategy.md) — dual-layer isolation; refined by I-1 and I-2, not modified.
- [ADR-0016](./0016-immutable-business-audit-trail.md) — amended (I-7).
- [ADR-0020](./0020-identity-provider-abstraction-strategy.md) — identity provider abstraction; I-10 sets the minimum the provider must meet.
- [core/ADR-0075](./0075-core-api-auth-strategy.md) — superseded; its token criteria are not revived, I-8 sets the suite profile.
- [ADR-0101](./0101-core-stateless-evaluation-engine.md) — the Core is out of scope.
- [ADR-0107](./0107-single-cluster-kubernetes-deployment-topology.md) — cluster topology; workload hardening (security context, authenticated caches) is left for a later amendment.
- [ADR-0119](./0119-api-security-configuration-hardening.md) — amended (I-4, HTTP baseline).
- [ADR-0120](./0120-ssrf-prevention-standard.md) — SSRF; applies unchanged to tenant-configured endpoints.
- [ADR-0124](./0124-credential-secret-management-standard.md) — amended (I-5).
- [ADR-0129](./0129-ums-is-the-tenant-master.md) — amended (tenant lifecycle as a security control).
- [dotnet/ADR-0062](../dotnet/0062-dotnet-immutable-audit-trail.md) — .NET immutable audit; applies to I-7.
- [dotnet/ADR-0065](../dotnet/0065-dotnet-pii-safe-serilog-pipeline.md) — amended (security events).
- [nodejs/ADR-0012](../nodejs/0012-advanced-authorization-rbac-abac.md) — its "permissions are never global" principle is promoted to every runtime by I-3.
- [nodejs/ADR-0026](../nodejs/0026-mfa-passwordless-adaptive-authentication.md) — MFA for Node.js; I-10 sets the runtime-agnostic minimum.

---
[Back to Index](./README.md)

> **Agent Signature:** Winston (Principal Architect)
