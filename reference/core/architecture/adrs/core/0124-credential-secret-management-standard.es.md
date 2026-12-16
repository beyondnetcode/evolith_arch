# ADR-0124: Credential and Secret Management Standard

> **Navegación Bilingüe:** [English Version](./0124-credential-secret-management-standard.md)

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-07-23 |
| **Deciders** | Architecture Board |
| **Technical Story** | OWASP A02 — Cryptographic Failures / A07 — Identification Failures |

<!-- implementation-status: src/packages/mcp-server/src/mcp/mcp-tool-dispatch.ts -->
> **Estado de implementación en este repositorio: parcial.** El §2 y el §3 (redacción de los argumentos
> de herramientas) los implementan `SENSITIVE_ARG_KEYS` y `redactArgs()` en `mcp-tool-dispatch.ts`, como
> dicen las Consecuencias. El resto del estándar, y la enmienda que propone ADR-0134, vinculan a los satélites.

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
- Production MUST use durable storage (base de datos, Vault, Kubernetes secrets).
- Emit a warning at startup if using in-memory storage in production.

### 5. Docker Secrets
- Docker containers MUST NOT bake secrets into images.
- Use environment variables, mounted secrets, or Dapr secret store.

## Consequences

- All tool argument logging must go through `redactArgs()`.
- CLI `--token` flags must be migrated to env vars within 90 days.
- The `SENSITIVE_ARG_KEYS` set in `mcp-tool-dispatch.ts` is the canonical redaction list.

## Enmienda Propuesta por ADR-0134 (2026-12-16)

> **Aún no es normativa.** [ADR-0134](./0134-multitenant-saas-security-baseline.es.md) está en
> Proposed. Hasta su ratificación, la decisión de arriba sigue vigente tal como está escrita; al
> ratificarse, las cláusulas siguientes la amplían. No se borra ni se reformula nada de lo anterior.

Las revisiones de seguridad del 2026-12-16 de tres satélites multitenant encontraron contraseñas por
defecto en los valores de un chart de Helm, una clave de cifrado de respaldo de 32 bytes a cero que se
usa cuando falta la configurada, AES-CBC sin autenticar y la clave privada de firma de tokens leída de
la configuración en claro, con una sola clave publicada. El §4 lo permite todo con tal de emitir un
aviso. La enmienda:

- **E-1 — Ningún secreto por defecto, en ningún sitio.** Ningún secreto, contraseña o clave DEBE tener
  valor por defecto en el código fuente, en la configuración que se entrega con el producto, en los
  valores de un chart, en variables de IaC ni en imágenes de contenedor. Los charts DEBEN exigir que el
  operador aporte los secretos (o referencie un almacén gestionado) y NO DEBEN generar secretos fáciles
  de adivinar. (ASVS 5.0 V13; A02:2025, A07:2025; CIS v8 4.7)
- **E-2 — Fallar cerrado, no avisar.** En producción, el «emitir un aviso» del §4 se sustituye por
  «negarse a arrancar»: un secreto ausente, un almacén de credenciales en memoria o un respaldo de
  desarrollo fuera de desarrollo DEBEN detener el arranque. (ASVS 5.0 V13; NIST SSDF PW.9)
- **E-3 — Las claves de respaldo quedan prohibidas.** Una clave hecha de bytes a cero, de una constante
  o de un valor derivable de datos públicos queda PROHIBIDA en todo entorno, desarrollo incluido,
  porque el mismo binario es el que se despliega. (ASVS 5.0 V11; A04:2025)
- **E-4 — Solo cifrado autenticado.** El cifrado de datos DEBE usar una construcción AEAD (por ejemplo
  AES-GCM) y llevar versión de clave para poder rotarla. Los modos sin autenticación (CBC o CTR sin
  MAC) quedan prohibidos en código nuevo y DEBEN migrarse. (ASVS 5.0 V11; A04:2025;
  ISO/IEC 27001:2022 A.8.24)
- **E-5 — Claves de firma y anillos de claves en un almacén gestionado.** Las claves de firma de tokens
  DEBEN vivir en un almacén de secretos gestionado o en un HSM, nunca en configuración en claro en
  producción; el conjunto de claves publicado DEBE contener la clave actual y la siguiente para que la
  rotación no invalide los tokens vivos. Los anillos de claves del framework que protegen cookies o
  tokens antiforgery DEBEN cifrarse en reposo. (ASVS 5.0 V9, V11; CIS v8 3.11)

## Related ADRs

- ADR-0016 (Immutable Audit Trail)
- ADR-0065 (PII-Safe Serilog Pipeline — .NET)
- ADR-0091 (Workload Identity Token Rotation)
- [ADR-0134](./0134-multitenant-saas-security-baseline.es.md) (Línea base de seguridad para productos SaaS multitenant — enmienda propuesta arriba)

---
[Back to Index](./README.md)

> **Agent Signature:** Architect Agent
