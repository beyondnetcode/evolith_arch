> **Bilingual Navigation:** [Ver versión en Español](./0133-coverage-facts-are-measured-client-side-and-decide-the-coverage-rules.es.md)

# ADR-0133: Coverage Facts Are Measured Client-Side and Decide the Coverage Rules

## Status

Accepted — 2026-12-14, ratified by the repository owner. In force. Amends point 2 of [ADR-0131](./0131-native-runs-delegate-supplied-fact-rules-to-opa.md) (which native skips OPA may decide).

<!-- implementation-status: src/sdk/cli/src/commands/facts/coverage-facts.ts, src/sdk/cli/src/commands/facts/facts.command.ts, src/packages/core-domain/src/application/validators/evaluators/supplied-facts-fallback.evaluator.ts, src/packages/core-domain/src/application/validators/evaluators/opa-evaluator.ts, src/rulesets/opa/sdlc/coverage.rego -->

> **Implementation status in this repository: complete** (2026-12-14). `evolith facts --coverage` (`FactsCommand`) reads the report through `parseCoverageReport` and measures the declared layers with `collectCoverageFacts`; `OpaEvaluator` marks a verdict resting only on supplied facets (`premisesSupplied`); `SuppliedFactsFallbackEvaluator` delegates a `needs-runtime` skip only to such a verdict; `coverage.rego` reads `satellite.testing.businessLogicCoverage` for QT-01.

## Date

2026-12-14

## Context and Problem

Three blocking rules judge test coverage, and no satellite can have them decided:

- **TPY-05** ([ADR-0018](./0018-testing-pyramid-quality-gates.md)): business-logic coverage of at least 80%.
- **TPY-06** (ADR-0018): per-layer coverage of at least 95% for domain, 85% for application, 60% for infrastructure and 70% for API/BFF code.
- **QT-01** (quality thresholds, gate F3): "coverage below 80% on business logic blocks merge".

Each is skipped for one of two reasons.

1. **The engine never asks.** The native engine classifies all three `needs-runtime`, because coverage is a property of a test run, not of the source tree. [ADR-0131](./0131-native-runs-delegate-supplied-fact-rules-to-opa.md) lets OPA decide what native skips once the caller supplies `facts.satellite`, but only for `needs-supplied-facts` and `needs-external-system`. A caller that sends `satellite.testing` is ignored.
2. **Nothing produces the fact.** No client writes `satellite.testing`. On top of that, QT-01's policy reads a top-level `coverage_percentage` that no client sends either. That is a second number for the measurement TPY-05 already names.

[ADR-0132](./0132-forge-facts-are-collected-client-side-and-supplied-as-evaluation-facts.md) settled the same problem for forge facts: collect them on the client, where the evidence and any credential live, and supply them as an `EvaluationFacts` document. A coverage report sits in the same place. The test run that writes it belongs to the satellite's CI, and the Core never runs it ([ADR-0101](./0101-core-stateless-evaluation-engine.md)).

## Objective and Scope

Decide:

- where coverage facts are measured and from what;
- how a satellite's layers are identified;
- which skipped rules the supplied facts may decide.

In scope are the coverage facets of `satellite.testing` (domain, application, infrastructure, API and business logic), TPY-05, TPY-06 and QT-01.

Out of scope:

- The test-mix facets of TPY-01..04 and TPY-07 (unit/integration/E2E percentages, IO in unit tests). Each needs its own collector.
- DOD-02. It judges the coverage of one change as a Definition-of-Done fact (`context.dod`), not the satellite's coverage. Its native handler passes when a coverage directory exists, whatever the figure; that is a separate defect.
- Changing any threshold.

## Options Considered

1. **Hand-written facts.** Already possible with `validate --facts`, but useless today: native skips the rules before OPA sees the facts, and the figures would be claims, not evidence.
2. **The Core runs the tests.** This violates ADR-0101, and a governance engine would have to build every satellite's stack.
3. **A client-side collector reads the satellite's own coverage report** (`evolith facts --coverage <report> --layer <layer>=<glob>`) and writes `satellite.testing`. A `needs-runtime` skip may then be decided by OPA, but only from premises the caller supplied.
4. **Infer layers from folder names** (`domain/`, `Application/`, `infra/`). This needs no configuration, but it guesses: a folder named `core` or `shared` has no agreed layer, and a wrong guess is a verdict nobody made.

## Decision and Rationale

**Option 3, with the layers declared, never inferred (option 4 rejected).**

### Measurement

- **Source.** The report the satellite's test run already writes. Three formats are accepted, recognised by content rather than by file name: lcov, the Istanbul `coverage-summary.json`, and Cobertura XML (coverlet, coverage.py, JaCoCo through its converter). Only **line coverage** is used, because it is the one metric all three carry.
- **Layers.** The satellite declares them with `--layer <layer>=<glob>`. The layer is one of `domain`, `application`, `infrastructure` or `api`; the option is repeatable, and globs are matched against paths relative to the satellite root. Business logic is the union of the domain and application files, which is what both TPY-05 and QT-01 call it. A file counts once even when two globs match it.
- **Unknown is absent.** The collector omits a layer, and gives its reason, when no glob declares it or when its globs match no file with executable lines. Business logic is omitted when neither domain nor application is established. Nothing is written as a guess, the same rule ADR-0132 applies.
- **Output.** The same `EvaluationFacts` document as `--forge`, checked by the same parser. `--coverage` runs alone or together with `--forge`, and needs no token.

### Delegation (amends ADR-0131, point 2)

When the run supplies `facts.satellite`, a rule that native skipped as `needs-runtime` is also evaluated by OPA. Its verdict replaces the skip only if it carries `premisesSupplied`, which the OPA engine sets when **every** input path the deciding policy reads belongs to a facet the caller supplied.

A policy that also reads something the input builder observes therefore keeps its native skip. "The caller measured it" is the only new premise this ADR admits. The rest of ADR-0131 is unchanged:

- a rule native decided is never re-judged;
- without facts, the second engine is never consulted;
- a result that is not a verdict leaves the native skip in place;
- a supplied facet is judged field by field (ADR-0132), so TPY-06 stays skipped until every layer it reads is established.

### One measurement

QT-01 reads `satellite.testing.businessLogicCoverage`, the fact TPY-05 reads. It no longer reads `coverage_percentage`. The rule's declared facts change to match, and the native handler no longer claims QT-01: it passed whenever a `coverage/` folder or an `lcov.info` existed, whatever the figure inside, and that pass also kept the measurement from ever reaching the policy, because only a skip is delegated. QT-01 now skips as `needs-runtime` until a measurement is supplied, as QT-05 already did (GT-716 AC4). The `testing-pyramid` input schema requires none of the `testing` fields, so one omitted field does not invalidate the category.

## Evidence and Evaluation Criteria

- The collector is tested on every format. Its tests cover:
  - the layer arithmetic, including a file matched twice;
  - every omission;
  - refusal of an unrecognised report (exit 3) and an unreadable one (exit 1).
- The engine is tested in both directions:
  - a verdict resting only on supplied facets carries `premisesSupplied`, and one reading an observed facet does not;
  - the native run accepts a runtime verdict only with that mark, and still accepts supplied-fact and external-system verdicts without it.
- The QT-01 policy is tested on the new fact, including a fractional figure below the threshold.

## Consequences, Risks, and Trade-offs

- **Positive.** TPY-05, TPY-06 and QT-01 become decidable on any satellite whose CI writes a coverage report, from the figure that run measured.
- **The satellite declares its own layers.** A satellite can declare a narrow glob and hide weak code from a layer. The globs are visible in the command line and in the CI workflow that runs it, so reviewers can see them; nothing is hidden inside the engine.
- **Line coverage only.** Branch coverage, where a report carries it, is not used. A later decision can add it without changing these facets.
- **Satellites without a coverage-producing CI** keep the three rules skipped, which is truthful: nobody measured them.
- **QT-01's input moves.** A caller that sent `coverage_percentage` by hand must send `satellite.testing.businessLogicCoverage` instead. No shipped client sent the old key.

## References

- [#860 — C-22: `validate` has no facts channel](https://github.com/beyondnetcode/evolith_arch/issues/860)
- [#882 — `evolith facts --forge github` (ADR-0132)](https://github.com/beyondnetcode/evolith_arch/pull/882)

## Related Decisions and Standards

- [ADR-0018: Testing Pyramid and Automated Quality Gates](./0018-testing-pyramid-quality-gates.md): the source of TPY-05 and TPY-06.
- [ADR-0131: A Native Run Delegates Supplied-Fact Rules to OPA](./0131-native-runs-delegate-supplied-fact-rules-to-opa.md): amended here for `needs-runtime` skips.
- [ADR-0132: Forge Facts Are Collected Client-Side](./0132-forge-facts-are-collected-client-side-and-supplied-as-evaluation-facts.md): the same collector, the same omission rule.
- [ADR-0101: Core Stateless Evaluation Engine](./0101-core-stateless-evaluation-engine.md): the Core receives the measurement; it never runs the tests.
