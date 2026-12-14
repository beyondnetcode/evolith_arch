> **Bilingual Navigation:** [Ver versión en Español](./0132-forge-facts-are-collected-client-side-and-supplied-as-evaluation-facts.es.md)

# ADR-0132: Forge Facts Are Collected Client-Side and Supplied as Evaluation Facts

## Status

Accepted — 2026-12-14, ratified by the repository owner. In force.

<!-- implementation-status: src/sdk/cli/src/commands/facts/facts.command.ts, src/sdk/cli/src/commands/facts/forge-facts.ts, src/sdk/cli/src/commands/facts/forge-client.ts, src/sdk/cli/src/commands/facts/workflow-facts.ts, src/packages/core-domain/src/application/validators/evaluators/opa-evaluator.ts -->

> **Implementation status in this repository: complete** (2026-12-14). `evolith facts --forge github` (`FactsCommand`) collects `satellite.git` and `satellite.ci` through `GitHubForgeClient`; `collectForgeFacts` derives each facet and omits what it cannot establish; `OpaEvaluator` judges a supplied facet field by field.

## Date

2026-12-14

## Context and Problem

Seven blocking rules of [ADR-0050](./0050-gitflow-branching-strategy.md) — GIT-01, GIT-02, GIT-03, GIT-04, GIT-06, GIT-09 and GIT-10 — and the four CI gate rules CICD-01..04 judge the state of the Git host (the *forge*): branch protection, how pull requests were reviewed and merged, which tags exist. No directory listing can answer them, so both engines classify them `needs-external-system` and every satellite carries them as permanent skips. On unimar-xms they are 7 of its 63 remaining blocking skips (Evolith 1.7.0, with CI facts supplied).

[ADR-0131](./0131-native-runs-delegate-supplied-fact-rules-to-opa.md) gave these rules a way to be decided: when the run carries `facts.satellite`, OPA decides what native skipped. What is missing is a trustworthy way to **produce** `satellite.git` and `satellite.ci`. Hand-written facts are claims, not evidence; a satellite that writes `prHasMinimumReview: true` in a file is believed.

[ADR-0101](./0101-core-stateless-evaluation-engine.md) and [ADR-0080](./0080-remote-repository-reference-contract.md) forbid the obvious shortcut: the Core never receives a repository credential and never fetches its own context. A forge query needs a token, so it cannot run inside the Core.

## Objective and Scope

Decide where forge facts are collected, from what, and how a fact that cannot be established is represented. In scope: GitHub as the first forge, the `satellite.git` facets read by `gitflow-branching.rego` and the `satellite.ci` facets read by `cicd-quality-gates.rego`. Out of scope: other forges (the collector is an interface; GitLab and Azure DevOps are later adapters), coverage facts (a separate adapter), and changing any rule's semantics.

## Options Considered

1. **Hand-written facts file.** Already possible with `validate --facts` (1.7.0). Zero code, but the facts are assertions with no provenance.
2. **The Core queries the forge.** Violates ADR-0101 and ADR-0080: a credential would cross into the Core.
3. **A client-side collector in the CLI** (`evolith facts --forge github`) that queries the forge with the caller's token and writes an `EvaluationFacts` document, which `validate --facts` then consumes. The Core stays stateless; the facts are derived, inspectable and reproducible for the same window.
4. **A collector inside `validate`** (`validate --collect-facts github`). Same derivation as option 3, but the facts are never visible on their own and evaluation gains a network dependency.

## Decision and Rationale

**Option 3.** The CLI ships a forge-facts collector, outside the Core, invoked as `evolith facts --forge github`:

- **Token.** Read from `GH_TOKEN` or `GITHUB_TOKEN` and used only for the forge's read API. It is never written to the output and never passed to the Core.
- **Window.** The last *N* merged pull requests into the default branch's long-lived bases and the last *N* commits on the default branch (`--window`, default 30). The window is printed, so the same command over the same history yields the same facts.
- **Derivation, not default.** Each facet is derived from ADR-0050 as written: branch naming (§Branch Naming), approvals (one for `develop`, two for `qa`, `uat`, `main`, `release/*` and `hotfix/*`, the author never counting), PR-only changes to protected branches, semver release tags, hotfix and promotion paths. No exemption is invented: a bot-authored pull request is judged like any other, because ADR-0050 grants none. Three readings are fixed: branch types are the five GIT-01 lists (`feature`, `bugfix`, `hotfix`, `release`, `chore`); GIT-04 judges the tags of **published releases**, not every tag (a `nightly` or a moving `v1` is no release); and a hotfix path is established only when the window shows **both** its `main` and `develop` merges — one side alone is unknown, so the facet is omitted.
- **Unknown is absent.** A facet the collector cannot establish (API error, missing permission, no evidence in the window for a facet that needs some) is **omitted**, never written as `true` or `false`. ADR-0131 then keeps the rule skipped as `supplied-facet-absent`. A collected fact is evidence; a guessed one would be a verdict nobody made. For the same reason a facet the caller supplies is judged **field by field**: the evaluator skips a rule whose own field (`satellite.git.releaseTagInvalid`) is missing even when its facet (`satellite.git`) is present, and the `gitflow-branching` input schema requires none of the fields, so one omission does not invalidate the category.
- **CI facets** come from the satellite's own workflow files (CodeQL, dependency audit, secret detection) and from the forge's branch protection (`gatesRequiredBeforeMerge`).
- **Output.** A valid `EvaluationFacts` document (checked with the same parser as `validate --facts`), so collection and evaluation stay two inspectable steps.

Option 4 is rejected because it hides the facts and binds evaluation to the network; option 1 remains available for forges without an adapter.

## Evidence and Evaluation Criteria

- Run on unimar-xms with a read token (measured 2026-12-14, window 30), the collector established ten facets and omitted two with their reason (no `hotfix/*` pull request, no published release). GIT-01/02/03/09/10 moved from skipped to decided, each verdict traceable to the pull requests or commits that produced it; GIT-04 and GIT-06 stayed skipped as `supplied-facet-absent`, which is what the absence of evidence calls for.
- No credential appears in the output, the logs or the Core's input.
- A facet whose API call fails is absent from the output and its rule stays skipped.
- The collector is tested against a fake forge for every facet, both values and the omitted case.

## Consequences, Risks, and Trade-offs

- **Positive.** Forge rules become decidable on any satellite that can read its own forge, with facts that carry their derivation instead of an assertion.
- **Rate limits and latency.** Up to roughly 2·*N* API calls per run; *N* is bounded and configurable.
- **Window sensitivity.** A verdict describes the window, not all history. A team that changed its practice is judged by its recent practice, which is the intent of the rules.
- **Private repositories on free plans** cannot have branch protection, so `gatesRequiredBeforeMerge` and `directPushToProtectedBranch` describe the absence of protection truthfully; the collector does not soften that.
- **One forge first.** Satellites on other forges keep option 1 until their adapter exists.

## References

- [#860 — C-22: `validate` has no facts channel](https://github.com/beyondnetcode/evolith_arch/issues/860)
- [#874 — release 1.7.0: `validate --facts`, `--manifest` and ADR-0131](https://github.com/beyondnetcode/evolith_arch/pull/874)

## Related Decisions and Standards

- [ADR-0050: Gitflow Branching Strategy Standardization](./0050-gitflow-branching-strategy.md) — the source of every derivation.
- [ADR-0101: Core Stateless Evaluation Engine](./0101-core-stateless-evaluation-engine.md) — the Core still receives its facts; it never fetches them.
- [ADR-0080: Remote Repository Reference Contract](./0080-remote-repository-reference-contract.md) — credentials never cross into the Core.
- [ADR-0131: A Native Run Delegates Supplied-Fact Rules to OPA](./0131-native-runs-delegate-supplied-fact-rules-to-opa.md) — how the collected facts become verdicts, and why an absent facet stays skipped.
