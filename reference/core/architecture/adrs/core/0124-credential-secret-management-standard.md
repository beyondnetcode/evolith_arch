# ADR-0124: Credential and Secret Management Standard

> **Bilingual Navigation:** [Versión en Español](./0124-credential-secret-management-standard.es.md)

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-07-23 |
| **Deciders** | Architecture Board |
| **Technical Story** | OWASP A02 — Cryptographic Failures / A07 — Identification Failures |

<!-- implementation-status: src/packages/mcp-server/src/mcp/mcp-tool-dispatch.ts -->
> **Implementation status in this repository: partial.** §2 and §3 (redaction of tool arguments) are
> implemented by `SENSITIVE_ARG_KEYS` and `redactArgs()` in `mcp-tool-dispatch.ts`, as the Consequences
> below state. The rest of the standard, and the amendment proposed by ADR-0134, bind satellites.

## Context

GitHub tokens were passed as tool arguments (appearing in audit logs and process listings). The `--token` CLI flag was visible in `ps` output. Audit logs were not redacting sensitive arguments consistently across all logging paths.

## Decision

### 1. Environment Variables Preferred
- Secrets (API keys, tokens, passwords) MUST be passed via environment variables, NOT as command-line arguments or tool parameters.
- CLI `--token` flags are DEPRECATED; emit a warning when used.

### 2. Log Redaction
- All logging paths MUST apply `redactArgs()` before writing tool arguments to audit logs.
- Sensitive keys: `apiKey`, `api_key`, `token`, `secret`, `password`, `authorization`, `approvalToken`.
- Approval tokens MUST be fingerprinted (SHA-256 prefix + last 4 chars) before logging.

### 3. Audit Trail Integrity
- Audit logs MUST NOT contain plaintext credentials.
- The `AuditLogger.logToolCall()` MUST receive redacted args.
- OpenTelemetry span attributes MUST NOT contain raw secrets.

### 4. Credential Storage
- In-memory credential stores (API key provisioning) are acceptable for development.
- Production MUST use durable storage (database, Vault, Kubernetes secrets).
- Emit a warning at startup if using in-memory storage in production.

### 5. Docker Secrets
- Docker containers MUST NOT bake secrets into images.
- Use environment variables, mounted secrets, or Dapr secret store.

## Consequences

- All tool argument logging must go through `redactArgs()`.
- CLI `--token` flags must be migrated to env vars within 90 days.
- The `SENSITIVE_ARG_KEYS` set in `mcp-tool-dispatch.ts` is the canonical redaction list.

## Amendment Proposed by ADR-0134 (2026-12-16)

> **Not yet normative.** [ADR-0134](./0134-multitenant-saas-security-baseline.md) is Proposed. Until
> it is ratified, the decision above stands exactly as written; on ratification, the clauses below
> extend it. Nothing above is deleted or reworded.

The 2026-12-16 security reviews of three multitenant satellites found default passwords in Helm chart
values, a 32-zero-byte fallback encryption key used whenever the configured key is missing,
unauthenticated AES-CBC, and the token-signing private key read from plain configuration with a single
published key. §4 permits all of this as long as a warning is emitted. The amendment:

- **E-1 — No default secrets anywhere.** No secret, password or key MUST have a default value in
  source code, configuration shipped with the product, chart values, IaC variables or container
  images. Charts MUST require operators to supply secrets (or reference a managed store) and MUST NOT
  generate trivially guessable ones. (ASVS 5.0 V13; A02:2025, A07:2025; CIS v8 4.7)
- **E-2 — Fail closed, do not warn.** §4's "emit a warning" is replaced, for production, by "refuse to
  start": a missing secret, an in-memory credential store or a development fallback outside
  development MUST stop the start-up. (ASVS 5.0 V13; NIST SSDF PW.9)
- **E-3 — Fallback keys are forbidden.** A key made of zero bytes, a constant or a value derivable from
  public data is FORBIDDEN in every environment, development included, because the same binary is
  what gets deployed. (ASVS 5.0 V11; A04:2025)
- **E-4 — Authenticated encryption only.** Data encryption MUST use an AEAD construction (for example
  AES-GCM) and carry a key version so keys can rotate. Unauthenticated modes (CBC or CTR without a MAC)
  are forbidden for new code and MUST be migrated. (ASVS 5.0 V11; A04:2025; ISO/IEC 27001:2022 A.8.24)
- **E-5 — Signing keys and key rings in a managed store.** Token-signing keys MUST live in a managed
  secret store or HSM, never in plain configuration in production; the published key set MUST hold the
  current and the next key so rotation does not invalidate live tokens. Framework key rings that
  protect cookies or anti-forgery tokens MUST be encrypted at rest. (ASVS 5.0 V9, V11; CIS v8 3.11)

## Related ADRs

- ADR-0016 (Immutable Audit Trail)
- ADR-0065 (PII-Safe Serilog Pipeline — .NET)
- ADR-0091 (Workload Identity Token Rotation)
- [ADR-0134](./0134-multitenant-saas-security-baseline.md) (Security Baseline for Multitenant SaaS Products — proposed amendment above)

---
[Back to Index](./README.md)

> **Agent Signature:** Architect Agent
