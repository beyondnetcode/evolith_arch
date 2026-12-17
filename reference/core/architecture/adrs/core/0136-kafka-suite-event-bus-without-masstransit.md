> **Bilingual Navigation:** [Ver versión en Español](./0136-kafka-suite-event-bus-without-masstransit.es.md)

# ADR-0136: Kafka Is the Suite Event Bus; .NET Products Retire MassTransit

## Status

Proposed — 2026-12-17. Not binding until ratified. The repository owner set the direction on
2026-12-17 (the BeyondNetCode suite will use Kafka as its service bus, and keeping MassTransit is in
question); this text has not been ratified yet. On ratification it supersedes
[ADR-0077](./0077-masstransit-v9-commercial-pivot.md),
[ADR-0108](./0108-masstransit-owned-message-topology.md) and
[ADR-0110](./0110-masstransit-v8-apache-license-pin.md), and amends §3 of
[ADR-0028](./0028-self-hosted-hybrid-infrastructure-on-premise.md) and the broker platform of
[ADR-0107](./0107-single-cluster-kubernetes-deployment-topology.md). Until ratification, those ADRs
stand exactly as written.

## Date

2026-12-17

## Context and Problem

The suite's cross-product messaging rests on three decisions taken for RabbitMQ and MassTransit:

- [ADR-0028](./0028-self-hosted-hybrid-infrastructure-on-premise.md) §3 names RabbitMQ as the bus,
  and [ADR-0107](./0107-single-cluster-kubernetes-deployment-topology.md) runs it as a shared HA
  cluster in `evolith-messaging`.
- [ADR-0108](./0108-masstransit-owned-message-topology.md) makes MassTransit the owner of the
  message topology (exchanges, queues, `_error` queues), and
  [ADR-0129](./0129-ums-is-the-tenant-master.md) relies on its URN routing: the .NET type name of a
  contract *is* the agreement between producer and consumer.
- [ADR-0077](./0077-masstransit-v9-commercial-pivot.md) and
  [ADR-0110](./0110-masstransit-v8-apache-license-pin.md) pin the suite to MassTransit v8, because
  v9 is commercial and cannot be sublicensed to adopters. ADR-0110 schedules its own re-evaluation
  **before 2026-12-31**, and its 2026-10-01 checkpoint has already passed.

Three forces now meet:

1. **The bus changes.** The owner has decided that the suite's service bus is Kafka. The suite is
   not deployed yet (the UMS deployment work is explicitly deferred to the deployment phase), so no
   production broker has to be migrated.
2. **MassTransit does not treat Kafka as a transport.** In MassTransit v8, Kafka is a *Rider*
   (package `MassTransit.Kafka`), listed apart from the transports; a rider runs alongside a bus
   transport, it does not replace it. Keeping MassTransit for Kafka therefore means keeping a second
   messaging substrate (in-memory or RabbitMQ) plus the framework, on a major version whose
   open-source line the project no longer develops (v9 and later are commercial).
3. **The boundary is already thin.** ADR-0110 §4 confined MassTransit to each product's composition
   root and consumer definitions. In UMS, the reference product, `using MassTransit` appears in 9
   files of `Evolith.Ums.Infrastructure` and 5 test files, and in no Domain or Application file. The
   replacement is a contained infrastructure change, which is exactly what ADR-0110 prepared for.

The problem: which bus contract does the suite adopt, and what replaces the parts MassTransit did
for us (topology, transactional outbox, retries and poison handling, contract identity), without
inventing a second framework.

## Objective and Scope

**Objective.** One event bus for the suite (Kafka), one way for .NET products to use it, and an
explicit replacement for every MassTransit responsibility, so that removing MassTransit loses no
delivery guarantee.

**In scope.**

- Cross-product asynchronous integration: integration events, master-data projections (ADR-0106,
  ADR-0129), audit and notification streams that leave a product.
- The client library and the port .NET products use to produce and consume.
- Contract identity, topic naming, partitioning, delivery semantics, poison handling and the
  transactional outbox on the producer side.
- Removal of MassTransit from .NET products and its mechanical enforcement.

**Out of scope.**

- Intra-process domain events (ADR-0015 in-process bus, dotnet/ADR-0061): unchanged.
- The Kafka distribution and Kubernetes operator, and a managed-service option: decided with the
  deployment phase (open question 1). This ADR fixes the contract, not the platform.
- Node.js satellites: ADR-0015 already lists a Kafka adapter; their client choice is a separate
  platform decision. The topic, envelope and partitioning rules below apply to them too.
- Synchronous request/reply between products: stays on HTTP/gRPC (ADR-0032). Kafka is not used as a
  request/reply transport.

## Options Considered

1. **Status quo: MassTransit v8 on RabbitMQ.** Contradicts the owner's direction (Kafka), and keeps
   a framework whose open-source line has no development future. Rejected.
2. **MassTransit v8 with the Kafka Rider.** Kafka becomes a rider next to a bus transport that still
   has to exist (in-memory or RabbitMQ): two substrates, the framework, and the same v8 horizon as
   option 1. Contract routing would still be MassTransit-specific. Rejected.
3. **MassTransit v9 (commercial) with Kafka.** Same rider model, plus a commercial licence that
   cannot be sublicensed to adopters, the reason ADR-0110 exists. Rejected.
4. **Kafka through Confluent.Kafka behind a product-owned thin port** (adopted). The official .NET
   client (Apache-2.0, built on librdkafka) is wrapped by a small producer/consumer port in each
   product's Infrastructure layer; the outbox, retries and poison handling become explicit, owned
   code.
5. **Another .NET messaging framework over Kafka.** Not evaluated in depth: with a single broker, a
   second abstraction layer adds no portability that the thin port does not already give, and it
   recreates the third-party dependency risk that motivated ADR-0077 and ADR-0110. It can be
   revisited if the hand-written parts (outbox relay, retry policy) grow beyond a small, tested
   component.

## Decision and Rationale

**Option 4.** On ratification:

### D1 — Kafka is the suite event bus

Kafka is the broker for cross-product asynchronous integration. It replaces RabbitMQ as the bus
named in ADR-0028 §3 (Kafka is open source and self-hostable, so the self-hosting principle of
ADR-0028 stands) and as the shared broker platform of ADR-0107.

### D2 — .NET products retire MassTransit

- .NET products use **Confluent.Kafka** (Apache-2.0) as the only Kafka client.
- Each product exposes a thin port in its Infrastructure layer: a producer used only by the outbox
  relay, and a consumer host that dispatches to application handlers. Domain and Application layers
  never reference Kafka or Confluent types (the ADR-0110 §4 boundary, kept).
- MassTransit packages are removed. Once a product has migrated, its Central Package Management
  (ADR-0110 §3, already in place in UMS) forbids `MassTransit*` packages, enforced by a test, as
  the v8 pin is enforced today.

### D3 — Contract identity, topics and partitioning

- **Envelope: CloudEvents 1.0, binary mode over Kafka headers.** The event `type` attribute is the
  contract identity and replaces the MassTransit URN that ADR-0129 relies on; `source` names the
  producing product; `id` is the outbox message id (idempotency key); a `tenantid` extension
  attribute carries the tenant. The W3C `traceparent` header propagates the trace (ADR-0046).
- **Topics are owned by the producer**, one per contract stream, named
  `evolith.<producer>.<stream>.v<major>` (for example `evolith.ums.tenant.v1`). Topics are declared
  in code or configuration owned by the producer and created by the platform, never auto-created
  by clients (`allow.auto.create.topics=false`). Consumer groups are named
  `<consumer-product>.<purpose>` (for example `mms.tenant-projection`), the successor of ADR-0108's
  pinned endpoint names.
- **The partition key is the tenant id.** The tenant is the suite's primary segmenter: per-tenant
  ordering is what projections need (ADR-0129's versioned upsert), and it keeps one tenant's events
  together. A stream whose events carry no tenant uses its aggregate id.
- **Compatibility.** Changes inside a major version are additive only; a breaking change publishes
  to a new `.v<major+1>` topic, and both versions coexist until consumers move.

### D4 — Delivery semantics

- **At-least-once, end to end.** Producers enable idempotence (`enable.idempotence=true`,
  `acks=all`).
- **Producers publish only through the transactional outbox** (ADR-0033): the event row is written
  in the same database transaction as the state change, and a relay produces it to Kafka. This
  replaces MassTransit's Entity Framework outbox (`AddEntityFrameworkOutbox` / `UseBusOutbox`).
- **Consumers commit offsets only after successful handling** (`enable.auto.commit=false`) and are
  idempotent: either a processed-message table keyed by the CloudEvents `id`, or a versioned upsert
  as in ADR-0129 (T-059).
- **Ordering is guaranteed only within a partition**, that is, per tenant.

### D5 — Retries and poison messages

- Bounded in-process retries with backoff for transient faults. After that, the message goes to a
  dead-letter topic `<topic>.<consumer-group>.dlq` with the failure reason in headers, and the
  consumer moves on. This replaces MassTransit's `<queue>_error` queues (ADR-0108).
- Alerts fire on **consumer lag** per group and on **dead-letter topic growth**. The reprocess
  runbook replays a dead-letter topic into the source topic for that group only.

### D6 — Operations and testing

- Readiness probes never gate on the broker (kept from ADR-0108): a broker outage degrades
  freshness, not correctness, because the outbox holds what the producer committed.
- Integration tests run against a real Kafka through Testcontainers (ADR-0053); unit tests use an
  in-process implementation of the port, which replaces MassTransit's in-memory transport.

### Migration

- No production broker exists yet, so each product migrates in one change: outbox relay to Kafka,
  consumers to the consumer host, MassTransit packages removed, guard test added. No long-lived
  dual bus.
- Order: producers before their consumers, starting with the tenant master stream (UMS, ADR-0129),
  then its consumers.
- Each product inventories its MassTransit usage first (UMS: 9 Infrastructure files and 5 test files
  on 2026-12-17). The rest of the suite (MMS, Tracker, MDM, SSM) is inventoried in its own repository.

### Open questions (decided at ratification or in the deployment phase)

1. Kafka distribution and Kubernetes operator, and whether a managed service is acceptable for
   some environments (ADR-0028 tension).
2. Serialization of the event data (JSON with JSON Schema, Avro or Protobuf) and whether a schema
   registry is part of the platform.
3. Retention per topic class (projection streams versus audit streams), including whether
   projection streams are compacted by key.
4. Whether Kafka's share groups (KIP-932, production-ready in Kafka 4.2) replace the dead-letter
   pattern for work-queue style consumers.

## Evidence and Evaluation Criteria

| Criterion | Option 1 MT v8 + RabbitMQ | Option 2 MT v8 + Kafka Rider | Option 3 MT v9 + Kafka | **Option 4 Confluent.Kafka + port** |
| :--- | :--- | :--- | :--- | :--- |
| Matches the owner's bus decision (Kafka) | No | Yes | Yes | **Yes** |
| Substrates to operate | 1 (RabbitMQ) | 2 (Kafka + bus transport) | 2 | **1 (Kafka)** |
| Licence suitable to pass to adopters | Yes (v8 Apache-2.0) | Yes (v8) | No (commercial) | **Yes (Apache-2.0)** |
| Development future of the dependency | v8 frozen | v8 frozen | Commercial | **Official client, active** |
| Contract identity independent of .NET type names | No | No | No | **Yes (CloudEvents `type`)** |
| Change size in UMS | None | Medium | Medium | **Contained: Infrastructure only** |

Evidence:

- MassTransit v8 lists Kafka under *Riders*, separate from its transports (MassTransit v8.5 README,
  package `MassTransit.Kafka`).
- MassTransit v9 is commercial; earlier versions stay under a permissive licence (MassTransit v9
  announcement; NuGet listing of MassTransit 9.x).
- `confluentinc/confluent-kafka-dotnet` is Apache-2.0; latest release v2.16.0 on 2026-10-07
  (GitHub API, consulted 2026-12-17).
- Apache Kafka 4.0 (2025-03-18) is the first release without ZooKeeper; the 4.x line is KRaft-only.
- UMS inventory (2026-12-17): `using MassTransit` in 9 Infrastructure files and 5 test files;
  transports `UsingRabbitMq` and `UsingInMemory`; Entity Framework outbox on two DbContexts.

## Consequences, Risks, and Trade-offs

**Positive.**

- One broker for the suite, and no framework licence question for adopters.
- Contract identity becomes language-neutral (CloudEvents `type`), so Node.js and .NET producers and
  consumers share one contract model.
- Per-tenant ordering and partitioning follow the suite's primary segmenter.
- The delivery guarantees that MassTransit gave implicitly (outbox, retries, error queues) become
  explicit, tested code that each team can read.

**Negative and accepted.**

- The suite writes and maintains what MassTransit provided: the outbox relay, the consumer host,
  the retry and dead-letter policy, and the in-process test double. Accepted because the components
  are small and the port keeps them in one place per product.
- No sagas or request/reply over the bus. Long-running processes are modelled with explicit state
  (the outbox plus handlers), and request/reply stays on HTTP/gRPC.
- Kafka is heavier to operate than RabbitMQ for a small deployment. Mitigated by open question 1.

**Risks.**

- **A hand-written outbox relay that loses or duplicates events.** Mitigated by at-least-once
  semantics with idempotent consumers, and integration tests against real Kafka and the real
  database.
- **A wrong partition key breaks ordering.** Mitigated by making the tenant id the default key and
  testing per-tenant order in the projection consumers.
- **Migration drift: one product on MassTransit, another on Kafka.** Mitigated by the migration
  order above and by the package guard.

## Technology Watch

- **Apache Kafka.** A mature, widely adopted Apache project. The 4.x line removed ZooKeeper (KRaft
  only) and added queue semantics (KIP-932). Vigencia: long-term; the risk is operational
  complexity, not abandonment.
- **Confluent.Kafka (.NET).** The official client from Confluent, Apache-2.0, built on librdkafka,
  released regularly (v2.16.0 in October 2026). Vigencia: long-term while Confluent maintains
  librdkafka.
- **MassTransit.** The open-source line (v8, Apache-2.0) is in maintenance; new development happens
  in the commercial v9. This ADR removes the dependency instead of tracking it.

## Current Sources

Consulted 2026-12-17:

- Apache Kafka 4.0.0 release announcement (2025-03-18) — https://kafka.apache.org/blog/2025/03/18/apache-kafka-4.0.0-release-announcement/
- Apache Kafka 4.3 upgrade notes (KRaft only) — https://kafka.apache.org/43/getting-started/upgrade/
- confluent-kafka-dotnet repository and releases (Apache-2.0, v2.16.0) — https://github.com/confluentinc/confluent-kafka-dotnet
- Confluent.Kafka on NuGet — https://www.nuget.org/packages/Confluent.Kafka
- MassTransit v9 announcement — https://masstransit.io/introduction/v9-announcement
- MassTransit 9.x on NuGet (commercial licence notice) — https://www.nuget.org/packages/masstransit
- MassTransit v8.5 packages (Kafka listed as a Rider) — https://github.com/masstransit/masstransit/blob/v8.5.10/README.md

**Review trigger.** A licence change in Confluent.Kafka or librdkafka; end of support of the Kafka
major version in use; or the outbox relay or consumer host growing past a small component (then
re-evaluate option 5).

## References

- CloudEvents 1.0 specification — https://github.com/cloudevents/spec
- CloudEvents Kafka protocol binding — https://github.com/cloudevents/spec/blob/main/cloudevents/bindings/kafka-protocol-binding.md
- KIP-932: Queues for Kafka — https://cwiki.apache.org/confluence/display/KAFKA/KIP-932%3A+Queues+for+Kafka
- W3C Trace Context — https://www.w3.org/TR/trace-context/

## Related Decisions and Standards

- [ADR-0077](./0077-masstransit-v9-commercial-pivot.md) — superseded on ratification.
- [ADR-0108](./0108-masstransit-owned-message-topology.md) — superseded on ratification; its
  readiness rule (never gate on the broker) is kept in D6.
- [ADR-0110](./0110-masstransit-v8-apache-license-pin.md) — superseded on ratification; its thin
  boundary (§4) and Central Package Management (§3) are kept in D2.
- [ADR-0028](./0028-self-hosted-hybrid-infrastructure-on-premise.md) — §3 amended (bus: Kafka).
- [ADR-0107](./0107-single-cluster-kubernetes-deployment-topology.md) — shared broker platform
  amended (Kafka); the platform details follow open question 1.
- [ADR-0129](./0129-ums-is-the-tenant-master.md) — its URN routing is replaced by the CloudEvents
  `type`; its versioned upsert is the consumer idempotence model.
- [ADR-0106](./0106-master-tenant-context-projections.md) — projection flow, now over Kafka topics.
- [ADR-0033](./0033-transactional-outbox-pattern.md) — mandatory for producers (D4).
- [ADR-0036](./0036-message-bus-delivery-strategy-fifo-dlq.md) — FIFO and dead-letter strategy,
  realised as per-partition order and dead-letter topics (D4, D5).
- [ADR-0015](./0015-event-driven-architecture-intra-domain.md) — in-process events unchanged.
- [ADR-0046](./0046-unified-observability-tracecontext.md) — trace propagation through headers.
- [ADR-0053](./0053-integration-e2e-testing-strategy.md) — integration tests against a real broker.
- [ADR-0010](./0010-multi-tenancy-architecture-strategy.md) — the tenant as partition key.

---
[Back to Index](./README.md)

> **Agent Signature:** Winston (Principal Architect)
