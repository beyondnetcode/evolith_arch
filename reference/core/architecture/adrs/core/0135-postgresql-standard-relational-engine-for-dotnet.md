> **Bilingual Navigation:** [Ver versión en Español](./0135-postgresql-standard-relational-engine-for-dotnet.es.md)

# ADR-0135: PostgreSQL Is the Standard Relational Engine for .NET Services

## Status

Proposed — 2026-12-17. Not binding until ratified. The repository owner set the direction on
2026-12-17 (the standard relational engine of the BeyondNetCode suite is PostgreSQL); this text has
not been ratified yet. Proposes an amendment to §3.1 of
[ADR-0051](./0051-enterprise-database-engine-strategy.md), recorded there as a dated, non-normative
section. Until ratification, ADR-0051 stands exactly as written.

## Date

2026-12-17

## Context and Problem

[ADR-0051](./0051-enterprise-database-engine-strategy.md) §3.1 makes Microsoft SQL Server the
mandatory relational engine for every new .NET service, "unless a specific technical exemption is
granted". §3.2 makes PostgreSQL v16+ the relational engine for Node.js, and §3.3 makes MongoDB the
document engine for Node.js. The rationale of §3.1 is runtime affinity: EF Core integration, vendor
support and SQL Server tooling.

The suite has stopped following §3.1. Every .NET satellite that has had to choose an engine for a
multitenant SaaS workload since ADR-0051 was accepted has chosen PostgreSQL, each through a local
exemption:

| Satellite | Engine | Local record | Reason recorded |
|---|---|---|---|
| `satelite_nfs` | PostgreSQL 17 | ADR-0003, *PostgreSQL 17 for NFS: local exemption from Core ADR-0051*, Accepted 2026-12-12 | Row-Level Security and `FOR UPDATE SKIP LOCKED` |
| `satelite_ums` | PostgreSQL (EF Core, Npgsql 10.0.2) | local decision of the satellite | identity provider and tenant master ([ADR-0129](./0129-ums-is-the-tenant-master.md)) |
| `satelite_ssm` | PostgreSQL 17 (EF Core, Npgsql 10.0.2) | ADR-SSM-001, Accepted 2026-12-17: `ssm-api` migrated from SQL Server | `xmin` optimistic concurrency, `timestamptz`, collation `"C"`, unique violations by SQLSTATE `23505` |
| `satelite_mdm` | SQL Server (`mdm-api`) | none needed: conforms to ADR-0051 §3.1 | — |

Three of the four .NET satellites now run on the engine §3.1 excludes, and the fourth is the
exception. An exemption that is the rule is not an exemption; it is a standard nobody wrote down.
The consequences are already visible:

- **Two relational engines for one suite.** ADR-0051 itself lists the cost as a negative
  consequence: DevOps supports three engines, and the organisation needs both T-SQL and PL/pgSQL. A
  SaaS suite whose services share tenants, backups, observability and on-call gets no benefit from
  that diversity.
- **Licensing.** SQL Server's paid editions are licensed per core (or per server plus client access
  licences), and the free Express edition caps database size. PostgreSQL carries no licence cost at any size, which matters for a
  suite that plans to scale by tenant.
- **Tenant isolation.** [ADR-0010](./0010-multi-tenancy-architecture-strategy.md) makes an
  engine-level failsafe (Layer 2) a SHOULD. PostgreSQL Row-Level Security is declarative per table
  and policy; it is the reason `satelite_nfs` recorded for its exemption.
- **Every exemption repeats the same analysis** in a different satellite, with a different set of
  conventions, because the Core gives no guidance for .NET on PostgreSQL.

The owner decided on 2026-12-17 that the standard engine of the suite is PostgreSQL. This ADR turns
that direction into a reviewable amendment of ADR-0051.

## Objective and Scope

Decide:

- which relational engine new .NET services target;
- what happens to existing .NET services on SQL Server;
- what happens to the local exemptions already granted;
- which conventions of the Core must say something about .NET on PostgreSQL.

In scope: ADR-0051 §3.1 and the follow-up it forces in .NET-specific artefacts of this corpus.

Out of scope:

- §3.2 (PostgreSQL for Node.js) and §3.3 (MongoDB for Node.js), which stand unchanged.
- Analytical stores, caches and vector stores ([ADR-0112](./0112-rag-embedding-and-vector-store-platform.md)
  already runs on PostgreSQL through pgvector).
- The data access pattern inside .NET services: EF Core first, Dapper by exception, stays as
  [dotnet/ADR-0071](../dotnet/0071-dotnet-data-access-orm-strategy.md) decides.
- The migration plan of any individual satellite. Each satellite owns its plan.

## Options Considered

1. **Keep ADR-0051 §3.1 and keep granting exemptions.** No change to the corpus. Rejected: the
   exemption is now the common case, each satellite re-derives the same conventions, and the suite
   pays for two relational engines.
2. **PostgreSQL as the standard relational engine for every runtime, SQL Server allowed by
   exemption** (inverts §3.1). One engine for the suite; the exemption path still exists for a
   service that has a real SQL Server dependency (a vendor product, an integration that needs it).
3. **Free choice of engine per service.** Rejected: it multiplies the operational cost ADR-0051
   already counts as negative, and it removes the shared templates, conventions and DBA skills a
   standard buys.
4. **PostgreSQL only, SQL Server forbidden outright.** Rejected: it would leave existing services
   such as `mdm-api` non-conforming overnight with no transition, and it closes the door on a
   legitimate vendor constraint.

## Decision and Rationale

**Option 2.** On ratification, ADR-0051 §3.1 reads as follows; §3.2 and §3.3 are unchanged.

### Amended §3.1 — .NET / C# runtime (relational)

- **Standard engine: PostgreSQL**, version 16 or later; **PostgreSQL 17 is the recommended
  version** for new services. The minimum moves with the community support window: a major version
  past its end of life is not a valid target.
- **Access:** EF Core through the Npgsql provider, under the patterns of dotnet/ADR-0071.
- **Constraint:** every new .NET service MUST target PostgreSQL. Targeting SQL Server requires an
  exemption recorded as an ADR in the satellite, stating the concrete dependency that needs it.
- **Rationale:** one relational engine for the whole suite, whatever the runtime; no per-core
  licensing; declarative Row-Level Security for the ADR-0010 failsafe; and the evidence that three
  of four .NET satellites already chose it.

### Existing services on SQL Server (grandfather clause)

A .NET service that runs on SQL Server when this ADR is ratified is not made non-conforming by it:

- it MAY stay on SQL Server until its migration;
- its satellite MUST register the migration as a gap in its own gap register, with criticality and
  a target, within one release of ratification;
- it MUST NOT add new SQL Server-specific features (T-SQL stored procedures, `SESSION_CONTEXT`-based
  security, temporal tables, `rowversion` semantics beyond what EF Core abstracts) that would widen
  the migration;
- the migration SHOULD happen before the service takes production tenants, or at its next major
  refactoring, whichever comes first.

`mdm-api` in `satelite_mdm` is the known service in this situation.

### Local exemptions

The local exemptions already granted — `satelite_nfs` ADR-0003, `satelite_ssm` ADR-SSM-001, and the
equivalent decision of `satelite_ums` — become redundant on ratification. Each satellite SHOULD mark
its exemption as superseded by this ADR. Their technical content (versions, concurrency, time and
collation choices) remains valid as satellite implementation detail.

### Portability conventions for .NET on PostgreSQL

A service migrating from SQL Server meets the same non-portable concepts every time. The two
migrated satellites resolved them the same way, and this ADR records that as the default:

| Concept | SQL Server | PostgreSQL default |
|---|---|---|
| Instant with offset | `datetimeoffset` | `timestamptz`; values are stored in UTC and the offset is not preserved |
| Optimistic concurrency token | `rowversion` | the system column `xmin`, mapped as the EF Core concurrency token |
| Case and accent behaviour of comparisons | case-insensitive default collation | deterministic collation (`"C"` for keys and codes); case-insensitive search is explicit (a non-deterministic ICU collation or `citext`), never implicit |
| Unique violation detection | error numbers 2601 / 2627 | SQLSTATE `23505`, read through the provider's exception type |
| Tenant failsafe (ADR-0010 Layer 2) | RLS with `SESSION_CONTEXT` | RLS policies on a session setting the connection interceptor sets per request |

### Naming (open question for ADR-0054)

[ADR-0054](./0054-database-design-normalization-standards.md) §3.3 gives PascalCase for
".NET / SQL Server" and snake_case for "Node.js / Postgres / Mongo". The .NET-on-PostgreSQL case is
not covered, and [ADR-0056](./0056-enterprise-naming-design-conventions.md) §5.5 already asks for
snake_case for all SQL.

**Interim rule proposed:** .NET services on PostgreSQL keep the EF Core default — PascalCase quoted
identifiers — as `satelite_ums` and `satelite_ssm` already do, so that migrating a service does not
also rename its schema. **Open:** whether .NET services should converge on snake_case (through a
naming-convention plugin) to match ADR-0056 §5.5 and the Node.js track. The Board must settle this
when ratifying; whichever way it goes, ADR-0054 §3.3 is then amended to name the .NET-on-PostgreSQL
case explicitly.

### Follow-up on ratification

These artefacts describe .NET persistence in SQL Server terms and must be revised in the change that
ratifies this ADR, or in a tracked follow-up:

- [dotnet/ADR-0060](../dotnet/0060-dotnet-multi-tenancy-dual-layer-strategy.md) — its Layer 2 is
  written for SQL Server `SESSION_CONTEXT`; it needs the PostgreSQL RLS variant as the default.
- [dotnet/ADR-0062](../dotnet/0062-dotnet-immutable-audit-trail.md) — its immutability triggers are
  written for SQL Server.
- `reference/core/architecture/blueprints/authoritative-tech-stack-dotnet.md` — lists "EF Core (via
  SQL Server)" as the relational ORM and Npgsql as an alternative.
- `reference/core/foundations/common-rules/api-dotnet/api-dotnet-standard.md` — names SQL Server as
  the default enterprise relational provider.
- ADR-0051 §5.2 — corporate `docker-compose` templates and Kubernetes manifests keep a SQL Server
  image only for grandfathered services.

## Evidence and Evaluation Criteria

Criteria: (1) one relational engine for the suite unless a dependency forces otherwise; (2) no
service becomes non-conforming without a transition; (3) the decision matches what the satellites
already do; (4) tenant isolation keeps an engine-level failsafe; (5) cost does not grow with tenant
count through licensing.

| Criterion | Option 1 (keep) | Option 2 (chosen) | Option 3 (free) | Option 4 (forbid) |
|---|---|---|---|---|
| One engine | No | Yes, with exemptions | No | Yes |
| Transition for existing services | n/a | Yes (grandfather clause) | n/a | No |
| Matches practice | No (3 of 4 exempt) | Yes | Partly | Yes |
| Engine-level tenant failsafe | Yes | Yes | Varies | Yes |
| No per-core licensing | No | Yes | Varies | Yes |

Evidence:

- `satelite_nfs` ADR-0003 (Accepted 2026-12-12) — PostgreSQL 17 chosen for RLS and
  `FOR UPDATE SKIP LOCKED`.
- `satelite_ssm` ADR-SSM-001 (Accepted 2026-12-17) — `ssm-api` migrated from SQL Server to
  PostgreSQL 17 with EF Core and Npgsql 10.0.2; the portability conventions above are the ones it
  applied.
- `satelite_ums` — runs on PostgreSQL through Npgsql 10.0.2.
- `satelite_mdm` — `mdm-api` on SQL Server, the only .NET service in the suite on that engine.

## Consequences, Risks, and Trade-offs

**Positive.**

- One relational engine for the SaaS suite: one set of templates, backups, monitoring, runbooks and
  DBA skills. The negative consequences ADR-0051 lists (three engines, polyglot DBA) shrink to two
  engines (PostgreSQL and MongoDB) and one SQL dialect.
- No per-core licence cost, and no edition limits, as the suite scales by tenant.
- Declarative Row-Level Security as the ADR-0010 Layer 2 failsafe, the same in .NET and Node.js.
- The local exemptions disappear, and with them the duplicated analysis.

**Negative and accepted.**

- `mdm-api` and any other grandfathered service carry a migration: schema, data, concurrency tokens,
  time types, collation-sensitive queries and every SQL Server-specific feature it uses.
- .NET developers lose SQL Server tooling (SSMS, Profiler, Extended Events) and work with the
  PostgreSQL equivalents (`pg_stat_statements`, `EXPLAIN (ANALYZE, BUFFERS)`, `auto_explain`).
- ADR-0051's rationale for §3.1 — the "natural ecosystem" pairing of .NET and SQL Server — is set
  aside. The Npgsql EF Core provider is maintained outside Microsoft, so a provider release can lag
  an EF Core release.
- Corporate `docker-compose` templates and Kubernetes manifests must make PostgreSQL the default
  .NET database and keep SQL Server only as long as a grandfathered service needs it.

**Risks.**

1. **Silent behaviour changes in migration.** Case-insensitive comparisons that become
   case-sensitive, and `datetimeoffset` values that lose their offset, change results without
   failing. Mitigation: the portability table above, and integration tests against a real
   PostgreSQL instance as [ADR-0053](./0053-integration-e2e-testing-strategy.md) already requires.
2. **The grandfather clause becomes permanent.** Mitigation: the gap each satellite must register,
   and the ban on new SQL Server-specific features.
3. **Naming diverges** if the open question above is left unsettled. Mitigation: it is a
   ratification condition.

**Review trigger.** End of community support for the minimum PostgreSQL version; a breaking change
in the Npgsql EF Core provider's support policy; or a SQL Server exemption request in a second
satellite, which would suggest the decision is wrong for a class of services.

## References

- PostgreSQL versioning policy and support window — https://www.postgresql.org/support/versioning/
- PostgreSQL Row Security Policies — https://www.postgresql.org/docs/current/ddl-rowsecurity.html
- PostgreSQL error codes (SQLSTATE `23505`) — https://www.postgresql.org/docs/current/errcodes-appendix.html
- PostgreSQL collation support — https://www.postgresql.org/docs/current/collation.html
- Npgsql Entity Framework Core provider — https://www.npgsql.org/efcore/
- Npgsql EF Core provider, concurrency tokens — https://www.npgsql.org/efcore/modeling/concurrency.html
- SQL Server editions and licensing — https://www.microsoft.com/sql-server/sql-server-2022-pricing

## Related Decisions and Standards

- [ADR-0051](./0051-enterprise-database-engine-strategy.md) — amended (§3.1); §3.2 and §3.3 unchanged.
- [ADR-0010](./0010-multi-tenancy-architecture-strategy.md) — multitenancy; PostgreSQL RLS serves its Layer 2.
- [ADR-0053](./0053-integration-e2e-testing-strategy.md) — integration tests against real engines; the migration safety net.
- [ADR-0054](./0054-database-design-normalization-standards.md) — naming table; open question above.
- [ADR-0056](./0056-enterprise-naming-design-conventions.md) — SQL naming (§5.5); input to the open question.
- [ADR-0112](./0112-rag-embedding-and-vector-store-platform.md) — already on PostgreSQL (pgvector).
- [ADR-0129](./0129-ums-is-the-tenant-master.md) — the tenant master, already on PostgreSQL.
- [ADR-0134](./0134-multitenant-saas-security-baseline.md) — suite security baseline; its isolation invariant I-2 benefits from engine-level RLS.
- [dotnet/ADR-0060](../dotnet/0060-dotnet-multi-tenancy-dual-layer-strategy.md) — to be revised on ratification.
- [dotnet/ADR-0062](../dotnet/0062-dotnet-immutable-audit-trail.md) — to be revised on ratification.
- [dotnet/ADR-0071](../dotnet/0071-dotnet-data-access-orm-strategy.md) — data access patterns; unchanged.

---
[Back to Index](./README.md)

> **Agent Signature:** Winston (Principal Architect)
