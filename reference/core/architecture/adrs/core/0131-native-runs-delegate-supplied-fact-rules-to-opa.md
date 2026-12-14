> **Bilingual Navigation:** [Ver versión en Español](./0131-native-runs-delegate-supplied-fact-rules-to-opa.es.md)

# ADR-0131: A Native Run Delegates the Rules It Cannot Decide Without Supplied Facts to the OPA Engine

## Status

Accepted — 2026-12-14, ratified by the repository owner. In force. Amends the "one backend per run" clause of [ADR-0041](./0041-dual-engine-policy-evaluation.md).

<!-- implementation-status: src/packages/core-domain/src/application/validators/evaluators/supplied-facts-fallback.evaluator.ts, src/packages/core-domain/src/application/validators/ruleset-validator.service.ts, src/packages/core-domain/src/application/validators/evaluators/opa-evaluator.ts -->
> **Implementation status in this repository: full** (2026-12-14). `SuppliedFactsFallbackEvaluator`
> wraps the native strategy in `RulesetValidatorService`; `OpaEvaluator` marks the results that are
> not verdicts (`notAVerdict`); the report lists `opaDecidedRuleIds`.

## Date

2026-12-14

## Context and Problem

[ADR-0041](./0041-dual-engine-policy-evaluation.md) ships two engines and lets the caller pick one per run with `--engine <native|opa>`. The two do not cover the same ground. Measured on a satellite (unimar-xms) with CLI 1.6.1, the native engine decides 87 rules and the OPA engine 23.

A family of rules reads facts that no directory listing can produce: branch protection, CI gate configuration, tenancy, coverage published by another system. Since [GT-694](../../../control-center/gaps/gap-reference-catalog.md#gt-694) a caller can supply them as `facts.satellite`, and since [#870](https://github.com/beyondnetcode/evolith_arch/pull/870) `validate --facts` and the Action input `facts-path` carry them. But only the OPA engine reads that channel: the native engine classifies these rules `needs-supplied-facts` or `needs-external-system` and skips them whatever the caller supplied.

So a satellite that supplies facts must choose:

- stay on `native`, keep 87 decided rules, and have its supplied facts ignored; or
- switch to `--engine opa`, have the facts read, and lose most of the decided set.

Supplying more information shrinks the verdict. On unimar-xms, under `opa`, a facts file declaring `satellite.ci` moves CICD-01..04 from skipped to decided (23 → 27 checked), while the same file under `native` changes nothing.

## Objective and Scope

- A run that supplies facts must never decide fewer rules than the same run without them.
- A run that supplies **no** facts must produce exactly the verdict it produces today.
- `--engine opa` keeps its meaning.
- Out of scope: adapters that fetch facts from a Git host or a coverage service (the facts are still supplied by the caller), and porting Rego logic into native handlers.

## Options Considered

1. **Status quo: tell satellites to use `--engine opa`.** No change. Rejected: it trades about 60 decided rules for four, which is the shrinkage this ADR exists to remove.
2. **Native handlers read `facts.satellite`.** Each rule gets a TypeScript twin of its Rego policy. Consistent with the ADR-0041 parity rule, but it is about 27 handlers of new code that duplicate logic already shipped in Rego, and the native and OPA readings of the same facts could drift. Kept as the long-term direction for rules that earn it, not as the answer now.
3. **An explicit `--engine hybrid`.** The merge below, behind a third engine value. Rejected as the default: supplying facts is already the caller's opt-in, and a third value spreads through every surface that reports or parses `engine` (CLI, MCP, REST, the Action, the parity guards).
4. **Native run with an OPA fallback for supplied-fact rules (chosen).** Described below.

## Decision and Rationale

Under the native engine, when the evaluation context carries `facts.satellite`:

1. The native engine evaluates every applicable rule, as today.
2. Each rule the native engine skipped with evaluability `needs-supplied-facts` or `needs-external-system` is evaluated again by the OPA engine over the same context.
3. If OPA **decides** the rule (`pass` or `fail`), that result replaces the native skip and is marked as decided by OPA. If OPA does not decide it (no policy in the bundle, facet absent, engine error, or a `passed` the bundle could not confirm because it was not asked which rules it declares), the native result stands.
4. No other rule is touched: a rule the native engine decided is never re-judged by OPA.

When the context carries no `facts.satellite`, step 2 never runs and the verdict is unchanged byte for byte. `--engine opa` is unchanged.

The report keeps `engine: native`, because the native engine produced the run, and adds the list of rule ids OPA decided, so a reader can tell which verdicts came from which engine (the disclosure [#628](https://github.com/beyondnetcode/evolith_arch/issues/628) requires).

It wins because it is the only option that meets all three objectives with code that already exists: the OPA policies for these rules ship today, and the merge is one strategy composed of the two existing ones behind `IRuleEvaluatorStrategy`, the seam ADR-0041 created.

## Evidence and Evaluation Criteria

Criteria: decided set never shrinks when facts are added; zero change without facts; no new engine value on any surface; no duplicated policy logic.

| Option | Never shrinks | Unchanged without facts | No new surface value | No duplicate logic |
|---|---|---|---|---|
| 1. Status quo | No | Yes | Yes | Yes |
| 2. Native handlers | Yes | Yes | Yes | No |
| 3. `--engine hybrid` | Yes | Yes | No | Yes |
| 4. Native + OPA fallback | Yes | Yes | Yes | Yes |

Evidence: the unimar-xms measurements above (CLI 1.6.1 and the `--facts` build of #870), and #860, which records the trade-off.

## Consequences, Risks, and Trade-offs

**Positive.** Supplying facts only adds decided rules. Satellites keep the native engine and its coverage. The CICD, GIT, MTN and coverage families become decidable in CI as soon as a satellite supplies the facts.

**Negative.** One run now uses two engines, so a single verdict mixes two implementations; the per-rule marker and the id list are the mitigation. A run with facts loads the OPA bundle, which costs time a pure native run does not.

**Risk.** An OPA policy and a native handler could disagree on a rule both decide. This decision does not create that risk (the native result always wins where it exists) and the engine-parity guards keep measuring it.

## References

- [#860 — C-22: `validate` has no facts channel](https://github.com/beyondnetcode/evolith_arch/issues/860)
- [#870 — `validate --facts` and the Action input `facts-path`](https://github.com/beyondnetcode/evolith_arch/pull/870)
- [#871 — `validate --manifest` reads its file](https://github.com/beyondnetcode/evolith_arch/pull/871)

## Related Decisions and Standards

- [ADR-0041: Dual-Engine Policy Evaluation](./0041-dual-engine-policy-evaluation.md) — amended: one run may use both engines in the case above; the parity rule is unchanged.
- [ADR-0101: Core Stateless Evaluation Engine](./0101-core-stateless-evaluation-engine.md) — the facts are still received from the caller, never fetched.
