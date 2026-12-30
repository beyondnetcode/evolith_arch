> **Bilingual Navigation:** [Ver versión en Español](./0137-shell-libraries-direct-use-in-dotnet-services.es.md)

# ADR-0137: .NET Services Use the Shell Libraries Directly

## Status

Accepted — 2026-12-30. The repository owner set this as the development standard on 2026-12-30;
merging this document ratifies its text. It turns the option that
[ADR-0071](./0071-domain-layer-base-class-inheritance-strategy.md) allowed into the default.

Amended 2026-12-30 with D7 (domain validation), also set by the repository owner; merging the amendment
ratifies its text.

## Date

2026-12-30

<!-- implementation-status: none -->
> **Implementation status in this repository: none.** A standard published for .NET satellites;
> Evolith Core has no .NET code. First applied in the `ssm-api` satellite (its decisions D-084 to D-086).

## Context and Problem

The `BeyondNetCode.Shell.*` packages exist so that every .NET service solves the same concerns the same
way. ADR-0071 says satellites *may* inherit from them and
[ADR-0072 (.NET)](../dotnet/0072-dotnet-aop-cross-cutting-concern-strategy.md) sets the aspect model, but
no rule says that a service must prefer them. In practice, services and the agents that write them have
re-created what a Shell already offers: a private aggregate root over the Shell one, a persistence
interface in the domain, a hand-written strategy selector, and the same e-mail, actor and country value
objects in several services.

## Objective and Scope

**Objective.** One way to build the common parts of a .NET service, which people and agents follow
without being told each time.

**In scope.** Domain, application, infrastructure and composition code of .NET services in the suite.

**Out of scope.** Node.js services; the internal design of the Shell packages; and migration dates for
existing services, which each satellite plans.

## Considered Options

1. **Leave it optional (status quo).** Each service keeps deciding. Rejected: this produced the
   duplication above.
2. **Allow a local base class or facade over each Shell.** It isolates services from Shell changes, but
   every service gets its own variant and the Shell stops being the shared model. Rejected.
3. **Use the Shells directly; own code only for what they do not cover** (adopted).

## Decision and Justification

**Option 3.** Shared code is worth its coupling only when services really share it.

### D1 — Use the Shell that covers the concern

| Concern | Package | Use |
|---|---|---|
| Aggregates, entities, domain events, rules | `Shell.Ddd` | Inherit `AggregateRoot<T, TProps>` directly; change state with `SetProps` and `DomainEvents.RaiseEvent` |
| Common value objects | `Shell.Ddd.ValueObjects` | Use them, or derive to add the error codes of the service |
| Logging, retry and other per-method concerns | `Shell.Aop.*` | Aspect attributes on handlers |
| Choosing an implementation by a key or condition | `Shell.Factory` | `AbstractFactorySetupSource` and `IFactory` |
| Service startup | `Shell.Bootstrapper` | `IBootstrapper` blocks run by `CompositeBootstrapper` |

### D2 — No wrappers

A service does not put its own base class, interface or facade between its code and a Shell type.
Implementing an extension point that a Shell defines (a logger for the aspects, a factory source) is direct
use, not a wrapper.

### D3 — Persistence stays outside the domain

An aggregate declares no persistence interface. It may expose `MarkAsPersisted()`; its repository hands
that method to the unit of work, which calls it after the commit. There is one repository per aggregate,
and the unit of work is a separate class. A port that covers one cohesive context may group its aggregates.

### D4 — Common value objects belong in the Shell

A value object goes to `Shell.Ddd.ValueObjects` when its rule is the same for any application (e-mail,
ISO country, ISO currency, actor, typed identifier). It stays in the service when its rule belongs to that
product (a plan code, a system code). The Shell type carries a neutral default error code; the service
derives from it to keep the codes of its own contract. A second service that needs the same value object
promotes it (R-20) instead of copying it.

### D5 — When a Shell does not fit

If a Shell lacks something or has a defect, the fix goes to the Shell. Until it is published, the service
may keep the smallest possible local replacement, provided that it records a gap with the reason and the
condition for removing it. The same applies when using the Shell as it is would break another rule, such as
writing personal data to logs.

### D6 — What agents do

Before writing a base class, a value object, a strategy selector, an aspect or startup code in a .NET
service, an agent checks the table in D1 and the published version of the package. It uses the Shell or
states why it cannot, and records the gap. A review reports a violation as a finding. Rule R-31 of the
[global rules](../../../../../.harness/rules/global-rules.md) carries this obligation to every agent.

### D7 — Validation lives in value objects and validators

- **One value.** Data with a rule is a value object, and its rule is an `AbstractRuleValidator` that the value
  object registers in `AddValidators`. A value object may group several values when they constrain each other,
  such as a status and its dates.
- **Several values.** A rule that crosses the values of an aggregate is an `AbstractRuleValidator` of that
  aggregate, registered in its `AddValidators`.
- **The aggregate asks, it does not check.** A factory or a change builds the aggregate and reads `IsValid()`
  and `BrokenRules`. No method checks raw values one by one and collects the errors in a list.
- **A change is checked before it is applied**, on a new instance with the proposed Props, so a rejected
  change leaves the aggregate as it was.
- **The application layer reuses the rule.** A request validator (FluentValidation) builds the same value
  object and forwards its error codes; it does not write the rule again.

Outside this section: guards against programming errors (`ArgumentNullException`), state transitions, which
the aggregate decides, and rules that need data from outside the aggregate, which the use case checks.

Rule R-32 of the [global rules](../../../../../.harness/rules/global-rules.md) carries this obligation to every
agent.

## Consequences

**Positive.** Services share one model; a fix in a Shell reaches all of them; reviews have a clear
criterion.

**Negative.** Services depend on the release of the Shells: a defect in one affects all, and a service may
wait for a version. The domain keeps the transitive MediatR dependency that ADR-0071 accepted, and its
constraint stands: domain code does not call MediatR.

## Verification

Run these in the service. Each result needs a reason under D5 or a fix.

```bash
# Private bases over the Shell aggregate root (expected: no output)
grep -rnE "abstract class \w+.*: *AggregateRoot<" --include='*.cs' .

# Persistence interfaces declared in the domain, repositories aside (expected: no output)
grep -rnE "interface I(Persist|Trackable|Savable)\w*" --include='*.cs' .

# Hand-collected errors in the domain project (D7; expected: no output)
grep -rnE "(errors|problems|failures)\.Add(Range)?\(" --include='*.cs' <domain-project>
```

The conformance rule generated from this ADR is documentation-only: neither rule engine evaluates .NET
source today.

## Known Limits

Checked on 2026-12-30:

- `Shell.Ddd` 1.0.0 has a `RaiseEvent` that always throws. Use 1.2.0 or later, which also carries the common
  value objects named in D4 in `Shell.Ddd.ValueObjects`.
- In `Shell.Ddd` 1.2.0, `Entity.Validate()` keeps the broken rules of an earlier pass, so an aggregate that
  failed once stays invalid. Checking the change on a new instance (D7) avoids it.
- The `Shell.Message` repository has no code yet, so messaging follows
  [ADR-0136](./0136-kafka-suite-event-bus-without-masstransit.md) and is not in D1.
- The Serilog adapter of `Shell.Aop` writes argument values. Handlers that receive personal data need an
  adapter that does not.

## Technology Watch

The Shells are maintained by the same organization (MIT, public repositories). The risk is release cadence,
not abandonment by a third party.

## Current Sources

Consulted 2026-12-30:

- Shell.Ddd repository — https://github.com/beyondnetcode/Shell.ddd
- Shell.Aop repository — https://github.com/beyondnetcode/Shell.Aop
- Shell.Factory repository — https://github.com/beyondnetcode/Shell.Factory
- Shell.Bootstrapper repository — https://github.com/beyondnetcode/Shell.Bootstrapper
- Published versions — https://www.nuget.org/packages/BeyondNetCode.Shell.Ddd

**Review trigger.** A breaking major version of a Shell, or `Shell.Message` publishing its first version.

## Related Decisions and Standards

- [ADR-0071](./0071-domain-layer-base-class-inheritance-strategy.md) — option A becomes the default; its
  constraints stand.
- [ADR-0072 (.NET)](../dotnet/0072-dotnet-aop-cross-cutting-concern-strategy.md) — aspect model and personal
  data policy, unchanged.
- [ADR-0041 (.NET)](../dotnet/0041-canonical-dotnet-backend-architecture.md) — layers, unchanged.
- [ADR-0136](./0136-kafka-suite-event-bus-without-masstransit.md) — messaging, outside D1.

---
[Back to Index](./README.md)

> **Agent Signature:** Architect Agent
