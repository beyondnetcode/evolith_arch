# ADR-0016: Immutable Business Audit Trail and Change Tracking

## Status
Accepted

<!-- implementation-status: none -->
> **Implementation status in this repository: none.** This is a standard published for satellites;
> Evolith Core keeps no business ledger of its own.

## Date
2026-05-09

## Context
Regulated operations require absolute traceability. Simply capturing the final state of entities does not suffice for forensic or audit purposes; we must accurately detect *who* changed the data, *when*, from *what* network vector, and recording exact delta differentials of *before* and *after* values.

## Decision
Deploy a **Hybrid Audit Strategy** balancing performant direct reading with deep historical archiving:

1. **Metadata Layer (Row-Level)**: Physical entities inherit standard persistent audit columns: `created_at`, `created_by`, `updated_at`, `updated_by`, and a concurrency tracking `version` integer. 
2. **Ledger Layer (Application Deltas)**: Application command handlers generate application-level events forwarding structured old/new value JSON bundles directly toward the audit infrastructure connector.
3. **Permanent Persistence**: Write final resolved ledger records toward an append-only target. Apply database triggers directly overriding the physical DB engine to throw blocking exceptions on any generic SQL user attempting `DELETE` or `UPDATE` actions against current audit archives.

## Consequences

### Positive
- Dual benefit: super-fast local visibility of latest modifier, plus absolute legal replay capability from append-only ledger.
- Eliminates vendor trigger coupling by handling intent aggregation inside application flow.

### Negative
- Developer rigor is required to ensure all write operations faithfully hook auditing dispatch hooks.
- Physical storage footprint linearly expands indefinitely via continuous appends; archivals will eventually require lifecycle rotation policies.

## References
- [ADR-0031: Domain Event Catalog](../../adrs/core/0031-schema-per-context-domain-event-catalog.md)
- [ADR-0015: Event Driven Architecture](../../adrs/core/0015-event-driven-architecture-intra-domain.md)





## Objective and Scope

Historical backfill: Address the architectural tension where regulated operations require absolute traceability, establishing a standard boundary.

## Options Considered

- **Selected:** Immutable Business Audit Trail and Change Tracking
- **Others:** Unknown (historical record does not explicitly enumerate rejected alternatives).

## Evidence and Evaluation Criteria

Unknown (historical record; evaluated against general architectural principles of maintainability and reliability).

## Amendment Proposed by ADR-0134 (2026-12-16)

> **Not yet normative.** [ADR-0134](./0134-multitenant-saas-security-baseline.md) is Proposed. Until
> it is ratified, the decision above stands exactly as written; on ratification, the clauses below
> extend it. Nothing above is deleted or reworded.

The 2026-12-16 security reviews of three multitenant satellites found administrative commands (tenant
suspension and cancellation, plan changes, system registration) that record no actor; audit columns
overwritten on every change while the `reason` of lifecycle actions is discarded; append-only
enforced only by an ORM interceptor, with no database trigger; an endpoint that lets any authenticated
user write arbitrary audit events; and an audit query that returns another tenant's records by actor
id. This decision was written for business data and does not name these cases. The amendment:

- **E-1 — Scope.** Administrative and security actions are in scope on the same terms as business
  data: tenant lifecycle, roles and permissions, configuration, identity-provider settings, system
  registration, tenant switching, credential resets and authorization denials. (ASVS 5.0 V16;
  A09:2025; SOC 2 CC7.2; ISO/IEC 27001:2022 A.8.15)
- **E-2 — Minimum content.** Each event MUST record the acting subject, the acting client (`azp` or
  `client_id`), the actor's tenant, the target tenant, the action, the reason when the action accepts
  one, before and after values, the correlation id, the client address and the instant. It MUST NOT
  contain credentials or tokens ([ADR-0124](./0124-credential-secret-management-standard.md) §3).
- **E-3 — Immutability enforced by the database.** Point 3 above (triggers that block `UPDATE` and
  `DELETE`) is mandatory, not satisfied by application-level guards alone, and the application's
  runtime account MUST NOT hold rights to alter or delete audit records.
- **E-4 — Who reads and who writes.** Reading audit records MUST be scoped to the caller's tenant like
  any tenant data (ADR-0134 I-2); cross-tenant reads are an operator permission and are themselves
  audited. Writing audit records is reserved to the system: an API that accepts audit events from
  clients MUST restrict them to authenticated system clients and to an allow-list of event types.

## Related Decisions and Standards

- [ADR-0031: Domain Event Catalog](../../adrs/core/0031-schema-per-context-domain-event-catalog.md)
- [ADR-0015: Event Driven Architecture](../../adrs/core/0015-event-driven-architecture-intra-domain.md)
- [ADR-0134: Security Baseline for Multitenant SaaS Products](./0134-multitenant-saas-security-baseline.md) — proposed amendment above

---
[Back to Index](./README.md)

> **Agent Signature:** Architect Agent
