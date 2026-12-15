# Changelog

## [Unreleased]

## [1.10.0] - 2026-12-14

### Features

* **cli:** `evolith facts --coverage <report> --layer <layer>=<glob>` measures the `satellite.testing` coverage facets from the satellite's own test report (ADR-0133, C-22). It reads lcov, an Istanbul `coverage-summary.json` or Cobertura XML, recognised by content, and uses line coverage. It writes domain, application, infrastructure and API coverage for the layers the satellite declares, plus business logic as domain ∪ application. Nothing is inferred from folder names: a layer no glob declares, or whose glob matches no file with executable lines, is listed in `omitted` with its reason. `--coverage` runs alone (no token) or together with `--forge`.
* **engine:** with `facts.satellite` supplied, a rule native skips as `needs-runtime` is evaluated by OPA, and the verdict replaces the skip only when every input its policy reads comes from a facet the caller supplied (`premisesSupplied`; ADR-0133 amends ADR-0131). TPY-05, TPY-06 and QT-01 become decidable from a measured report.

### Changed

* **rules:** QT-01 reads `satellite.testing.businessLogicCoverage`, the fact TPY-05 reads, instead of a top-level `coverage_percentage` no client sent, and the native engine no longer passes it because a `coverage/` folder or `lcov.info` exists: it skips as `needs-runtime` until a measurement is supplied. The `testing-pyramid` input schema no longer requires `satellite.testing` or any of its fields, so an omitted measurement keeps only its own rule skipped.

### Fixed

* **engine:** DOD-02 (coverage ≥ 80%) no longer passes natively because a `coverage` folder, `lcov.info` or `coverage-summary.json` exists, whatever the figure inside. That pass also kept a supplied `context.dod.coveragePercent` from reaching the policy, because only a skip is delegated. It now skips as `needs-supplied-facts` until the figure is supplied. A supplied `facts.context.dod` now triggers the OPA fallback like `facts.satellite` (the context echo alone does not), and its fields are judged one by one: a DoD without `coveragePercent` keeps DOD-02 skipped.

## [1.9.0] - 2026-12-14

### Features

* **agents:** the installed agents now work with any LLM or coding assistant. `evolith agents` install/remove/upgrade, the new `evolith agents sync`, `evolith init` and the MCP agent tools regenerate, from each `rulesets/agents/<name>/AGENT.md`: `AGENTS.md`/`AGENTS.es.md` (mention table, `@orchestrator` as default entry), `CLAUDE.md` (imports `@AGENTS.md`), one Claude Code subagent per agent in `.claude/agents/`, `.cursor/rules/evolith-agents.mdc`, `.github/copilot-instructions.md`, and the Evolith MCP server in `.mcp.json`, `.cursor/mcp.json` and `.vscode/mcp.json`. Idempotent: only the managed block or files still carrying the `evolith:generated` line are rewritten, and an existing MCP config only gains the `evolith` server.
* **agents:** custom agents (`standard`, `minimal`, `enterprise`) get an `AGENT.md` derived from their principles; the `enterprise` template used to ship none.
* **cli:** `evolith init --agents <names>` (`sdlc` for the whole suite) installs built-in agents during onboarding; the interactive wizard offers the real catalog instead of the `bmad`/`architecture` values that installed nothing.
* **satellite:** `evolith satellite create` / `adopt` and MCP `evolith-satellite-create` / `-adopt` take `--agents` / `agents` and commit the built-in agents plus the assistant bridge in one commit; with no agents they still write the bridge skeleton, and adopt merges with the remote files instead of overwriting them (#880).
* **cli:** `evolith agents --remove <name>` / `--name <agent>` and `-y, --yes` make remove and upgrade non-interactive; under `--format json` or without a TTY they fail with the missing flag instead of prompting (#879).
* **sdlc:** `evolith sdlc handoff --dry-run` and MCP `evolith-sdlc-handoff` `dryRun` report the phase change without writing it (#877).

### Fixed

* **cli/mcp:** `evolith docs` and MCP `evolith-docs-scaffold` scaffold `AGENTS.md` as the assistant-bridge skeleton instead of a generic template, and never overwrite it, even with `--force`.
* **adr:** `adr --list` no longer reads `adr-matrix.json` as an ADR (phantom row, TypeError on `title`, first ADR numbered `ADR-0NaN`, matrix nesting itself on every create).
* **gates:** gate F2 looks for the ADR registry in `reference/architecture/adrs/adr-matrix.json`, where `evolith adr` and `init --features adr` write it, not in `docs/architecture/`.
* **gates:** gate F1 enforces the artifact status it declares: a schema-valid PRD that is not `Approved` is reported `pending` ("not signed off") instead of passing.
* **sdlc:** a successful `sdlc handoff` persists the target phase in `evolith.yaml` (`product.phase` or `spec.sdlc.currentPhase`, format and comments kept, never backwards); the satellite no longer stays at `phase-0` (#877). A handoff with missing source evidence or with no gate evaluated fails and persists nothing (#890).
* **agents:** the CLI and the MCP server keep one agent record (config, ruleset, registry entry, `AGENT.md`) through a shared core-domain `AgentRegistry`; each surface sees the agents the other installed (#878).
* **security:** the assistant-bridge marker scan runs in linear time, satellite subpaths are trimmed without a regex, and Markdown table cells escape backslashes (CodeQL).

## [1.8.0] - 2026-12-14

### Features

* **cli:** `evolith facts --forge github` collects what a forge can establish about a satellite as an `EvaluationFacts` document for `validate --facts` (ADR-0132, C-22). Client-side: the token comes from `GH_TOKEN`/`GITHUB_TOKEN`, is used for read requests only, and never reaches the output or the Core. It derives `satellite.git` (GIT-01..04/06/09/10) from the `--window` most recently merged pull requests (by merge time, not by last update), commits and tags as ADR-0050 states them, with no invented exemption (GIT-04 reads the tags of published releases; a hotfix path needs both its `main` and `develop` merges in the window), and `satellite.ci` from the steps the workflows execute on a change (a disabled job or step, an `echo` line or a manual-only workflow is no evidence) plus branch protection. A facet the window holds no evidence for, or whose request failed, is omitted and listed in `omitted` with its reason, never written as a guess.

### Fixed

* **engine:** a facet the caller supplies is judged field by field. A `satellite.git` that carries `branchNameInvalid` but not `releaseTagInvalid` used to make GIT-04 read `undefined` as "no violation" and pass; it is now skipped as `supplied-facet-absent`. The `gitflow-branching` and `cicd-quality-gates` input schemas no longer require `satellite.git` or any `git`/`ci` field, so an omitted fact no longer invalidates the whole category.

## [1.7.0] - 2026-12-14

### Features

* **engine:** a native run has the OPA engine decide the rules it skips for lack of supplied facts (ADR-0131, C-22). Only when the run supplies `facts.satellite`, rules native skips as `needs-supplied-facts` or `needs-external-system` are evaluated by OPA; an OPA `pass`/`fail` that is a verdict replaces the skip, is marked on the issue and listed in `opaDecidedRuleIds`. A rule native decided is never re-judged, and without facts the verdict is unchanged. `OpaEvaluator` now marks results that are not verdicts (`notAVerdict`: policy not compiled, input schema rejected, engine error, or a pass the bundle could not confirm).
* **cli:** `validate --manifest <file>` reads the file (C-22). It used to be declared and never opened, so a manifest's facts, composition or phase were silently ignored. Its `topology`/`topologies`, `phase` and `facts` now reach the pipeline; `satellitePath` and `corePath` resolve against the file's directory. A field also given by `-t`, `--phase` or `--facts`, or a path naming another satellite or Core, exits 3 instead of being resolved by a hidden precedence. `-m` given bare still only enables the pipeline.
* **cli:** `validate --facts <file>` and the Action input `facts-path` (C-22, first slice). They take an `EvaluationFacts` document; its `satellite` key reaches the engine as `facts.satellite`, the channel every `needs-supplied-facts` skip names. Today the OPA engine reads it, so it decides those rules under `--engine opa`. A missing or malformed document exits 3, and an unknown top-level key is refused, so a typo cannot silently drop the declared facts. A run without `--facts` makes exactly the call it made before.

### Fixed

* **engine:** an OPA outcome stands in for a native skip only when the bundle declares both the rule ids it decides and what each rule reads. A bundle with the first table and not the second cannot tell an absent fact from a passing one, so its outcomes are reported but marked as not a verdict.
* **cli:** `validate --facts` checks every entry, not only the top-level types: a malformed `waiver`, `evidence`, `gate` or `qualityEvidence` entry (such as `{"waiver":[{}]}`) exits 3 naming its path instead of reaching OPA.
* **cli:** `validate --facts` (or a `--manifest` with facts) together with `--composable`, `--adr` or `--file` exits 3. Those modes evaluate without supplied facts, so the facts were read and silently dropped.
* **build:** the lockfile carries `uri-js` and `punycode` again. ajv 6 (pinned for eslint) requires them; without them every `lint:boundaries` job failed with `Cannot find module 'uri-js'`.

## [1.6.1] - 2026-12-14

### Fixed

* **dependencies:** DEP-04 and DEP-09 judge the satellite's own files. The Core's `package-lock.json` and `.github/dependabot.yml` no longer satisfy them, which made both pass for any satellite validated with `--core`. DEP-04 also finds the lockfile under the declared `spec.layout.workspaceRoot`. Both engines and `ci-cd.rego` agree, including the OPA evaluator of `SatelliteEvaluationPipeline`, which now receives the config parser.

## [1.6.0] - 2026-12-14

### Features

* **contract:** a satellite declares where its evidence manifests live (`spec.evidence.path`, C-19). EVD-01..04 then judge the satellite's own manifests under its root, in both engines. Undeclared, the Core's `.harness/evidence` is still read, so no verdict changes for existing satellites.
* **plugin:** `evolith-governance` ships a PreToolUse guard for satellites (C-09). Inside a satellite that is not the Core it denies Edit/Write/MultiEdit/NotebookEdit on `rulesets/`, `schema/`, `.harness/`, `.claude/agents/` and `.claude/settings.json`, and on `*.en.md` when `spec.documentation.languages` omits `en`. The Core, which governs itself with a `kind: Satellite` contract, is recognised by `metadata.audience: core` or by its contract schema.

### Fixed

* **plugin:** the guard reads a block-style `spec.documentation.languages` list even when a comment or blank line sits before its items; before, it read an empty list and let `*.en.md` edits through.
* **contract:** a Windows drive path (`C:/…`) in `spec.layout.workspaceRoot`, `spec.artifacts.paths` or `spec.evidence.path` no longer resolves inside the satellite: the schema rejects it and the readers fall back as they do for any path that leaves the satellite.
* **evidence:** EVD-03 no longer fails a clean run. A manifest with `blockingFailures: 0` (or `[]`) was reported as missing the field by the native engine, while `evidence.rego` accepted it; both engines now treat only an absent key or `false` as missing.

## [1.5.0] - 2026-12-14

### Fixed

- **Gate evidence: `schemaValid` no longer reports a schema error for pending-only evidence.** When AJV accepts a free-text TBD marker, the evidence stays `pending` and fails the gate, but `schemaValid` is now `true`; it is `false` only when AJV rejected the artifact.

### Features

* **contract:** a satellite contract can describe a real satellite (C-01..C-04, from the first external adoption).
  * **C-01:** INH-02 and `validate` read the canonical `spec.coreRef`, with top-level `coreRef` as the legacy fallback. A manifest that satisfies `evolith-yaml.schema.json` used to fail INH-02, and the only workaround violated `additionalProperties: false`. `spec.coreRef.path` is now declared.
  * **C-02:** new `spec.layout.workspaceRoot` (for example `src` in a .NET + Nx monorepo) and `spec.layout.tests: colocated`:
    * TAX-06 checks the package workspace there and stops requiring `tests/` when tests sit next to the code;
    * GIT-08 looks for commitlint at the git root and in the workspace;
    * SSDF-PW.4.1 judges the product lockfile in the workspace instead of a tooling lockfile at the root.
  * **C-02:** new `spec.artifacts.paths` maps a gate artifact (`PRD`, `Test Summary Report`, …) to the satellite's own location. Gate evidence (`EvidenceValidator`, blocking criteria) and MCP `sdlc` status read it before the Core defaults. `resolveArtifactPath` takes `{ corePath, overrides }`; a plain `corePath` string still works.
  * Paths that escape the satellite (absolute or `..`) are refused, both by the schema and by the readers.
  * **C-03:** new `spec.documentation.languages` (`[en, es]` by default). `evolith init --languages es` (or `languages` in `--config`) writes each document once as `X.md` in that language: no `.es.md` pairs, no bilingual navigation line and no section in the other language. The choice is recorded in `evolith.yaml`.
  * **C-04:** TAX-07 and TAX-08 declare `audience: core`. They inspect only the Core's ADR tree, so a satellite sees them as not applicable instead of carrying a blocking skip it cannot fix.
  * One reader, `application/validators/satellite-contract`, serves every consumer.

* **agents:** the SDLC personas are built-in agents, like Kratos. `evolith agents --install <persona>` (or `@<persona>`) installs one of `winston`, `po`, `analyst`, `pm`, `architect`, `sm`, `dev`, `qa`, `docs`, `devops`, plus `orchestrator` (the router) and `discovery` (the Phase 00/01.1 intake pipeline), with no prompts. `evolith agents --install sdlc` (aliases `all`, `suite`) installs the whole suite, Kratos included. Each persona writes a ruleset (enterprise base plus the Shared Operating Contract as `SDLC-01..05`) and an `AGENT.md` with the seven AGENTS.md sections. `agents --list` and MCP `evolith-agent-list` offer the personas (`suggested`) and the suite (`suites`) until they are installed; MCP `evolith-agent-install` accepts the same names. Source of the roles: `.harness/agents/agent-specs.md`, `router-agent.md`, `discovery-agents.md`.
* **plugin:** the Claude Code plugin `evolith-governance` ships Kratos and every SDLC persona as subagents (`plugins/evolith-governance/agents/*.md`), generated from the same catalog by `.harness/scripts/generate-plugin-agents.mjs` (`--check` detects drift; a core-domain test asserts the files match byte for byte). The marketplace entry moves to 1.4.0 and its `homepage`/`repository` point at `beyondnetcode/evolith_arch`.

* **agents:** Kratos, the built-in Evolith expert, is always offered. It comes first and is marked recommended in the interactive install. `agents --list` and MCP `evolith-agent-list` (`suggested`) offer it until it is installed. `evolith agents --install kratos` installs it without prompts on both the CLI and MCP surfaces. It installs its ruleset (enterprise principles plus `KRA-01..05`) and an `AGENT.md` with its expertise, knowledge sources and operating principles. One shared definition lives in `core-domain/application/agents/builtin-agents.ts`. The `init` next step now reads `evolith agents --install kratos`.

### Bug Fixes

* **release:** 1.5.0 — `@beyondnet/evolith-core-domain`, `@beyondnet/evolith-cli` and `@beyondnet/evolith-mcp` move to **1.5.0** (minor: the satellite contract C-01..C-04 adds manifest fields and the `init --languages` flag), every exact internal pin and the lockfile move to `core-domain@1.5.0`, and the `evolith-governance` plugin entry moves to 1.5.0. The CLI and MCP import `application/validators/satellite-contract`, which earlier `core-domain` releases do not have.

* **gate:** `evolith gate evaluate` can pass schema-backed evidence again. The artifact registry composed `schemaRef` as `src/rulesets/schema/<file>`, which the evidence validator joined onto `<core>/rulesets/sdlc`, a path that exists in no layout. Every artifact with a schema failed with *schema validation failed*, valid or not. The reference is now `../schema/<file>`, and the validator finds the corpus by content (`<core>/rulesets` in the published package, `<core>/src/rulesets` in the monorepo).
* **gate:** Markdown evidence (`docs/prd.md`, `docs/discovery-canvas.md`, `docs/technical-feasibility.md`, `docs/ballpark-estimation.md`) is validated through its YAML frontmatter instead of `JSON.parse`, which a `.md` can never pass. A Markdown artifact without frontmatter fails with an explicit *no YAML frontmatter*. Schema errors now appear in the violation message.
* **gate:** fields holding a decision marker (`TBD`, `por decidir`, …) fail the evidence as *pending decision(s)* with the field list, apart from malformed artifacts, including free-text fields the schema accepts. The gate is not relaxed. New optional `evidenceStatus` and `pendingFields` on `EvidenceValidationResult`.
* **release:** bump `@beyondnet/evolith-core-domain` to **1.4.3** and move every exact internal pin and the lockfile to it, so the CLI and MCP pick up the gate fix.

* **release:** bump `@beyondnet/evolith-core-domain` to **1.4.2** and move every exact internal pin and the lockfile to it: the CLI and MCP import `application/agents/sdlc-personas` and the new suite exports of `builtin-agents`, which `core-domain@1.4.1` on the registry does not have.
* **init:** merging the Evolith section into an existing README is idempotent. A README written by CLI 1.3.2 (no `<!-- evolith:satellite -->` marker) or one that already has an `Evolith governance` / `Gobernanza Evolith` / `Evolith` heading is kept as it is instead of receiving a second section.
* **release:** bump `@beyondnet/evolith-core-domain` to **1.4.1** and move every exact internal pin (`cli`, `mcp`, `core`, `contracts`, `infra-providers`, `agent-runtime`, `sdk`, `repo-facts`, `core-api`) to it. `core-domain@1.4.0` is already on the registry without `application/agents/builtin-agents`, which the CLI and MCP now import, so installing them from npm against the 1.4.0 pin would fail with `MODULE_NOT_FOUND`. Patch bump: the release only adds that module, served by the existing `./*` export.
* **agents:** Kratos's `AGENT.md` declares the full persona contract required by `AGENTS.md` (Agent Update Quality): scope, inputs, outputs, constraints (the `KRA-01..05` principles plus read-only and confirmed-commands rules), handoff, validation checklist and audit output format. The contract lives in `BuiltinAgent.contract` and the tests assert all seven sections.
* **init:** scaffold the standard satellite taxonomy — `docs/`, `docs/architecture/`, `docs/quality/`, `docs/releases/`, `tests/`, `reference/`, `reference/architecture/adrs/`, `contracts/`, `.evolith/`, each with a bilingual README, plus the root `DECISIONS.md` pair — so a fresh satellite no longer fails a check only because the folder the Core reads (TAX-06, INH-04/06, gates F1–F5, `evolith adr`) does not exist. Folders whose mere existence is gate evidence (`.github/workflows/`, `coverage/`, `observability/`, `docs/documentation-delta/`) are deliberately not created.
* **init:** never overwrite an existing file. An existing `README.md`/`README.es.md` keeps its text and gains one marked Evolith section; an existing `package.json` keeps every field and only gains the `validate` script and the commitlint devDependencies; `evolith.yaml`, configs and taxonomy READMEs that exist are kept and listed as warnings. Re-running `init` is a no-op. Only files `init` created are recorded in the scaffold manifest, so `evolith upgrade` never mistakes a tenant's file for pristine scaffold output.
* **init:** `--dry-run` reads the real directory, so its report lists the files that would be merged or kept; `--features hooks` writes `evolith validate` into `.husky/pre-commit` (it said `evolution`).

## [1.4.0] - 2026-09-20

**Which packages this version covers.** All eight, because all eight changed
since the version each one has on the registry, and the security wave of
2026-09-19 (#725: CWE-78/22/1321, ReDoS, workflow token permissions) touched
`agent-runtime` and `infra-providers`, which were still serving pre-wave builds.
Published in dependency order by `npm-release.yml` with provenance:

| Package | Version | Why |
| :--- | :--- | :--- |
| `@beyondnet/evolith-core-domain` | 1.3.2 → **1.4.0** | envelope clock (`startEnvelopeClock`/`measuredMeta`/`elapsedMsSince`, GT-686), per-rule tenant overrides and `enabled` (GT-678), upgrade fingerprints and three-way classification (GT-673), the profile-store reader both surfaces share (GT-682) |
| `@beyondnet/evolith-contracts` | 1.2.0 → **1.3.0** | `timing` on the deposit contract, handed over never synthesized (GT-686); capability manifest re-pinned for 55 operations |
| `@beyondnet/evolith-infra-providers` | 1.2.1 → **1.3.0** | loader: a tenant pack's delta attached to ONE rule, Core-vs-Core duplicate ids refused, unknown rule keys rejected by name (GT-678); security fixes from #725 |
| `@beyondnet/evolith-core` | 1.2.0 → **1.3.0** | the composable surface evaluates or refuses (GT-701) |
| `@beyondnet/evolith-agent-runtime` | 1.2.0 → **1.3.0** | LLM provider registry and per-call usage (ADR-0128), verifiable approval grants (GT-679), knowledge adapters with `pg` declared as the runtime dependency it always was (GT-685), the dense reader ignoring lexical-only rows; security fixes from #725 |
| `@beyondnet/evolith-sdk` | 2.0.0 → **2.0.1** | `EVOLITH_API_TIMEOUT_MS` honoured for the REST client timeout |
| `@beyondnet/evolith-mcp` | 1.3.3 → **1.4.0** | `evolith-history`, `evolith-profile`, `evolith-standards` (GT-682 slices, 55 tools), every inner envelope measured (GT-686), rule overrides on `evolith-validate`/`evolith-evaluate` (GT-678), `evolith-upgrade-*` classification (GT-673) |
| `@beyondnet/evolith-cli` | 1.3.2 → **1.4.0** | everything above on the reference surface; exact pins moved to the versions that carry it |

The sections below were written under `[Unreleased]` and ship with this
version.


### Release process — the CLI releases on `cli-vX.Y.Z`, not on the monorepo tag (#707)

`sdk-cli-release.yml` no longer runs on `v*` tags. A `vX.Y.Z` tag names the
monorepo (images, Marketplace listing, hand-written Core release notes) and its
`X.Y.Z` has not matched `@beyondnet/evolith-cli` since v1.3.0; the pipeline read
it as the CLI version anyway, refused six tags in a row and filed an issue for
each (#599, #603, #606, #627, #707). To cut a CLI release, bump
`src/sdk/cli/package.json` and push `cli-v<that version>` — the tag and the
package must agree, and the GitHub Release it creates (`Evolith CLI X.Y.Z`) is
the CLI's own, so it can no longer overwrite the Core release notes on `v*`.
`npm-release.yml` is unchanged: it still publishes every new package version on
a `v*` tag.

### Behaviour change — a `-t` override is now UNIONED with what the satellite declares (GT-688)

Before this change, `topologyRef` was a scalar that travelled alone: a caller
naming `-t <topology>` replaced whatever the repository declared, and only the
surviving id selected rules. A composition is now carried end to end, and the
override is added to the disk declaration rather than substituted for it.

**Two consequences a caller who changed nothing can see.**

1. **A contradictory pair is now REFUSED instead of silently narrowed.** Naming
   a progressive-axis topology that contradicts the one on disk raises
   `TOPOLOGY_COMPOSITION_CONFLICT` and the run is refused. Measured on this
   repository, which declares `metadata.phase: F1` (⇒ `modular-monolith`):
   `evolith evaluate -t microservices` goes from **96 to 101** error gaps, with
   the refusal present and **both** corpora in scope — 5 `MM-R*` and 4 `MS-R*`.
   The refusal is the intended behaviour: the two are mutually exclusive on one
   repository, and a verdict produced under an unsatisfiable premise says
   nothing. What is NOT intended is meeting it by surprise, which is why it is
   written here. **To keep the old behaviour, name the topology the repository
   actually declares, or change `metadata.phase` so the declaration and the
   override agree.**

2. **A satellite that declares NO topology on disk now has the named one in
   scope.** Previously the caller's declaration had nowhere to land, so
   topology-specific rules were excluded. Measured on a bare satellite (an
   `evolith.yaml` with no `metadata.phase`): **88 → 91** error gaps, and the
   three additions are exactly `MM-R03`, `MM-R04` and `MM-R05` — all declared
   `topologies: ["modular-monolith"]`, `severity: MUST`, `blocking: true`, all
   three evaluated and failing, where the same run without `-t` reports **zero**
   `MM-R*`. This is a stricter verdict, not a regression: those rules always
   addressed a modular monolith. On this repository the count does not move
   (96 → 96), because `F1` already mapped to `modular-monolith` — which is why
   the delta is only visible on a satellite that declares nothing.

Mixing DIFFERENT dimensions is unaffected and is the point of ADR-0079:
`-t modular-monolith -t agentic-ai -t event-driven` composes cleanly and puts
each corpus in scope (measured: 96 ⇒ 105 error gaps, the nine `AAI-R*` among
them).

## [1.2.2] - 2026-07-29

**Which packages this version covers.** Only `@beyondnet/evolith-cli` and
`@beyondnet/evolith-mcp`, the two that declared the stale dependency range. No
other package changed, and republishing them would only add noise to the
registry.

### Bug Fixes

* **deps:** the CLI and the MCP server now resolve `@beyondnet/evolith-sdk@^2.0.0`
  instead of `^1.1.0` (GT-634). The SDK publishes `1.0.0`, `1.1.0` and `2.0.0`
  with nothing in between, so a caret range under 1.x pinned **exactly 1.1.0** —
  published 2026-07-18, five days before the security wave that shipped in 2.0.0
  on 2026-07-27. Both consumers were published on 2026-07-28, after 2.0.0 existed,
  still pointing at the 1.x line, so `npm install @beyondnet/evolith-cli@latest`
  installed a pre-wave SDK. **The exposure described in the 1.2.0 section below is
  therefore not closed by 1.2.0 alone for this dependency; it is closed here.**

  The lockfile made it concrete rather than cosmetic: it pinned the registry
  tarball of `sdk@1.1.0`, with integrity hashes, at
  `src/sdk/cli/node_modules/@beyondnet/evolith-sdk` and
  `src/packages/mcp-server/node_modules/@beyondnet/evolith-sdk`. A clean `npm ci`
  fetched the pre-wave SDK and nested it inside each consumer, where it shadows
  the workspace link — the top-level symlink to the local 2.0.0 is what a
  developer reads, and the nested 1.1.0 is what a fresh install resolves. Both
  nested entries disappear once the range is `^2.0.0`.

  Neither package re-exports the SDK, and both use only `EvolithRestClient`, so
  2.0.0's breaking change (payload types re-exported from `core-domain`,
  `.passed` → `.verdict`, `'info'` severity retired) reaches no public API of
  either. That is why this is a patch and not a minor.

## [1.2.0] - 2026-07-27

Changes accumulated since the 1.0.0 release of 2026-06-28. Automated changelog
generation was disconnected during this period (GT-552), so these entries were
reconstructed from the commit history.

**Which packages this version covers.** Only the three published packages the
security wave actually touched are released at 1.2.0:
`@beyondnet/evolith-mcp` (15 files), `@beyondnet/evolith-cli` (7) and
`@beyondnet/evolith-agent-runtime` (1 — the `harness-process.adapter.ts` shell
runner, CWE-78). The other five public packages stay at their current versions
because the wave did not change them; publishing them again would only add noise
to the registry.

**A caveat about 1.1.0, recorded rather than tidied away.** The heading below is
dated 2026-06-16, but npm served `1.1.0` from **2026-07-18** — so part of the
batch in this section shipped inside that release without a changelog entry of
its own. The dates are left as they are; do not read the 1.1.0 section as a
complete description of what the 1.1.0 tarballs contained.

**Why this section was unassigned until now.** The security fixes below landed on
2026-07-23, five days after 1.1.0 reached the registry, and there was no
automated path to publish seven of the eight packages — so they could not ship
(GT-570). That path now exists (`npm-release.yml`), which is what makes assigning
a version here meaningful instead of aspirational.


### Security Hardening (Phases 1-7)

* **security:** Fixed 4 CRITICAL vulnerabilities — JWT timing side-channel (mcp-server-auth.ts), command injection in scaffold tool (scaffold.tool.ts), OPA evaluator shell injection (ArchitecturePlanOpaEvaluator.ts), MetricsAuthGuard timing leak (metrics-auth.guard.ts)
* **security:** Fixed 9 HIGH vulnerabilities — rate limiting, body size limits, DIP violations, ISP violations, path traversal, audit log redaction, default-unauthenticated mode, plugin import restriction, satellitePath deprecation
* **security:** Fixed 12 MEDIUM vulnerabilities — OPA fail-open warning, in-memory audit warning, HTTP timeouts, GITHUB_TOKEN env var, OPA cache LRU, DAPR_HTTP_PORT SSRF prevention, CLI token deprecation, scaffold allowlists, Redis password encoding, header sanitization
* **security:** Fixed 6 LOW items — Swagger opt-in, NODE_ENV fail-fast, CORS/headers/error-masking confirmed correct
* **security:** Agent Runtime shell runner CWE-78 fix — args passed via stdin instead of string interpolation
* **security:** Agent Runtime API rate limiting added (100 req/min per IP)
* **security:** Agent Runtime API safeEqual fixed to hash-first (SHA-256 + timingSafeEqual)
* **security:** 6 new security ADRs created (0119-0124): API Security Configuration, SSRF Prevention, Input Validation, Shell Execution Safety, Timing-Safe Comparison, Credential Management
* **security:** 4 security rulesets created (injection-prevention, path-containment, timing-safe-comparison, rate-limiting) with OPA policy enforcement
* **security:** Docker/K8s hardening checklist documented (24 controls: non-root, read-only, cap_drop, no-new-privileges, tmpfs, resource limits, K8s PSS, Network Policies)

### Clean Code Refactoring (Sprints 1-22)

* **refactor:** Applied 7 design patterns: Strategy (jwt-verifier.ts), SRP (rate-limit, auth, jwt), ISP (agent-runtime-deps.ts), Registry (http-exception, cross-cutting-rule), OO (ToolDispatchService, ConfigToolService), DRY (audit-logger), OCP (cross-cutting-rule)
* **refactor:** Extracted RateLimitService class from McpServerService (SRP)
* **refactor:** ToolDispatchService Injectable class replacing procedural mcp-tool-dispatch.ts
* **refactor:** ConfigToolService class replacing procedural config.tools.ts
* **refactor:** AuditLogger DRY refactoring — 3 identical methods merged into single logEvent()
* **refactor:** Cross-cutting-rule handler switch → Map<string, RuleEvaluator> registry pattern (OCP)
* **refactor:** HTTP exception filter switch → EXCEPTION_MATCHERS registry + STATUS_TO_TITLE map (OCP)
* **refactor:** AgentRuntimeDeps split into 4 sub-interfaces: ExecutionDeps, GovernanceDeps, ObservabilityDeps, InfrastructureDeps (ISP)
* **refactor:** DispatchDeps split into ListToolsDeps and CallToolDeps (ISP)
* **refactor:** McpStartOptions split into StdioMcpOptions and HttpMcpOptions (ISP)
* **refactor:** All 63 environment variables externalized to env vars with sensible defaults across MCP Server, Core API, Agent Runtime API, CLI, Agent Runtime

### Test Coverage

* **test:** +360 new tests across 7 packages: agent-runtime (+18), core-domain (+123), sdk-client (+9), MCP server (+39)
* **test:** New test files: result-assembler.spec, blocking-criteria-validator.spec, satellite-evaluation-pipeline.spec, evolith-rest-client.spec, mermaid-class-parser.spec, scope-contract.spec, hexagonal-scaffolder.spec, authority-policy.spec, opa-input-builder.spec, command-history.service.spec, phase-state-machine.spec, policy-compiler.spec, verdict.spec, gate-evidence.spec, workspace-descriptor.spec, phase-id.spec, errors/index.spec, role.spec, domain-events.spec, artifact-state-machine.spec, finding.spec, rate-limit.service.spec, path-security.spec, tool-registry.service.spec, metrics.service.spec, mcp-cache.service.spec, envelopes.spec, errors.spec
* **test:** Total test count: ~2,257 (up from ~1,911)

### Configuration & Documentation

* **config:** 4 .env.example files created (MCP Server, Core API, Agent Runtime API, CLI)
* **config:** Environment variables reference document (EN/ES) — 63 unique variables cataloged
* **docs:** Questions & Answers section added to both README.md and README.es.md with expandable categories
* **docs:** Q&A reference document created (64 questions, 12 categories, bilingual)
* **docs:** Security hardening checklist documented (24 Docker/K8s controls)
* **docs:** Maturity assessment restructured to bidimensional framework (Internal Quality + Governance Scope)


### BREAKING CHANGES

* **sdk:** the SDK's exported payload types are now re-exports of `@beyondnet/evolith-core-domain` instead of local forks, and the package moves to 2.0.0. The forks described a wire format that did not exist. Most importantly, **`result.data.passed` does not exist and never did** — the field is `verdict: 'passed' | 'failed' | 'skipped'`. Code following the old README printed `undefined` at runtime. Other corrections: `gateId`, `rulesetRef` and `rulesetVersion` are emitted but were missing from the type; `location` is required on the wire but was absent; `artifact` and `remediation` were declared but are emitted by nobody; `ViolationSeverity` no longer admits `'info'` (only `'error'` and `'warning'` are reachable); `ValidationResult` regains `status` (including `'warning'`), `coreRef` and `timestamp`; `ValidationIssue` regains `MUST | SHOULD | COULD` severities and `description`, and `category` is required again. `RestGateViolation` and `McpGateViolation` now alias the canonical type, so imports still resolve by name. To upgrade: replace any read of `.passed` with `.verdict`, and drop branches handling `'info'` severity or the never-emitted `artifact` and `remediation` fields. Request DTOs, MCP tool input types and the `ApiEnvelope` family remain SDK-owned and are unchanged ([af0deffe](https://github.com/beyondnetcode/evolith_arch32/commit/af0deffe32e7ca7e5498d647511d6ed61f0dcc02))
* **packages:** all seven libraries were renamed from the `@evolith/*` scope to `@beyondnet/evolith-*` and reset to 1.0.0. `@evolith/core-domain` becomes `@beyondnet/evolith-core-domain`, and likewise for `core`, `agent-runtime`, `infra-providers` and `sdk`; `@evolith/mcp-server` becomes `@beyondnet/evolith-mcp` and `@evolith/smart-cli` becomes `@beyondnet/evolith-cli`. To upgrade: update every dependency and import path to the new scope. Binary names (`smart-cli`, `evolith-mcp`) are unchanged ([0edaa22b](https://github.com/beyondnetcode/evolith_arch32/commit/0edaa22b7f18a6d99f78200bce4299c75cc6fe26))


### Added

* **core:** canonical `EvaluationContext` and `EvaluationResult` contracts, an orchestrator and a multi-kind dispatch engine, so every surface evaluates through one pipeline ([e340b177](https://github.com/beyondnetcode/evolith_arch32/commit/e340b1770cba04bb3d3a72a0b074b42f95540a4b), [8134d9f1](https://github.com/beyondnetcode/evolith_arch32/commit/8134d9f1793f72de93b27087bea663ac258c0042), [8fbd93f6](https://github.com/beyondnetcode/evolith_arch32/commit/8fbd93f693e02fe6b4fee59e50c435cbdf1e1427))
* **core-api:** `POST /v1/evaluate` wired to the evaluation orchestrator ([8cb6ea03](https://github.com/beyondnetcode/evolith_arch32/commit/8cb6ea03cc328ef940a0eaf422bafac9909f16ae))
* **cli, mcp:** `evolith evaluate` and the `core.evaluate` tool, with the full evaluator set registered on both surfaces ([bd047482](https://github.com/beyondnetcode/evolith_arch32/commit/bd047482343f3db508bb7c8897d5abca9c369ff9), [b403d02d](https://github.com/beyondnetcode/evolith_arch32/commit/b403d02dbad7b455fcc6cd33fa1cd9a897af2cc2))
* **core:** satellites can be evaluated from inline content, with no disk or network access required by the Core ([7a051e12](https://github.com/beyondnetcode/evolith_arch32/commit/7a051e12cbe896bafbdd1f027f839a7d4fb84038))
* **satellites:** end-to-end satellite lifecycle — REST CRUD and linking, `satellite:create` and `satellite:adopt` CLI commands, four MCP tools, an SDK `SatellitesClient`, an audit trail and a GitHub API adapter ([4e2380cc](https://github.com/beyondnetcode/evolith_arch32/commit/4e2380ccf449ed3c02d10d6b17d3ebfda79ace59), [38334bf0](https://github.com/beyondnetcode/evolith_arch32/commit/38334bf0bfea3d16667515eb33a7ec7e1bb239ec), [d57e5e42](https://github.com/beyondnetcode/evolith_arch32/commit/d57e5e42f9ad7e5074ef00e8526e68860af5dce3), [34ebcff1](https://github.com/beyondnetcode/evolith_arch32/commit/34ebcff1bb7c754867ba1a74d57da7b2b688390b), [3dd62152](https://github.com/beyondnetcode/evolith_arch32/commit/3dd621521a587eb9d00040b2f4726faee3d5af1e), [51e1577d](https://github.com/beyondnetcode/evolith_arch32/commit/51e1577dc5600c8532ee3622e99da38c6f3a0f0e), [daab4f74](https://github.com/beyondnetcode/evolith_arch32/commit/daab4f74b067a7414cfae8bd75c432e8dc741cdd))
* **design:** advisory governance for the Design phase — a design facet in the evaluation contracts, design profiles across the eight topology manifests, multi-concern blueprint composition, an advisory `design` evaluator scoring technical maturity, and a topology recommendation engine exposed as `POST /architecture/recommend-topology` ([5ddf4471](https://github.com/beyondnetcode/evolith_arch32/commit/5ddf4471ceaa3b91002c9bd6ed2c45d0dd76cb8e), [46791e85](https://github.com/beyondnetcode/evolith_arch32/commit/46791e85be97b36ce61650ba9a7c0fd950e42bce), [0392fefe](https://github.com/beyondnetcode/evolith_arch32/commit/0392fefe152d09fa66b309871195fe5dc9d10507), [1b4e6f98](https://github.com/beyondnetcode/evolith_arch32/commit/1b4e6f988c84902f2dadd5620cf28a6aa1aedf93), [0196b158](https://github.com/beyondnetcode/evolith_arch32/commit/0196b1580cf7dfada0290fcca0994c37d4962e79), [4fcdc2c8](https://github.com/beyondnetcode/evolith_arch32/commit/4fcdc2c87df5400b2b8520dd219d72123db4ab89))
* **design:** a blueprint now derives the criteria applied to downstream phases, and downstream artifact completeness is scored via `POST /architecture/evaluate-phase-artifacts` ([33306d72](https://github.com/beyondnetcode/evolith_arch32/commit/33306d72917ae41bbbfc60fa5e79b9014cb34145), [fbf87b49](https://github.com/beyondnetcode/evolith_arch32/commit/fbf87b4973f9d40c4cdc2277f4b787f0aab2e4df), [221856b3](https://github.com/beyondnetcode/evolith_arch32/commit/221856b3bf4277f82d58b6860fad050bc3bf5b97))
* **enforcement:** a canonical `Violation` model and a pluggable enforcer seam that turns architecture rules into executable checks, wired into the live validate path ([d769c97b](https://github.com/beyondnetcode/evolith_arch32/commit/d769c97b75b9e02c7419c00755594eda73dfc3de), [30aee332](https://github.com/beyondnetcode/evolith_arch32/commit/30aee3326925a4ef50f182c05abd6ca6c1e0faf4))
* **enforcement:** enforcer adapters for TypeScript and JavaScript (dependency-cruiser), .NET (NetArchTest), Python (import-linter) and security scanners emitting SARIF (Checkov, Trivy), producing identical results across CLI, MCP and REST ([a1bc3ea1](https://github.com/beyondnetcode/evolith_arch32/commit/a1bc3ea1abedc7a75522024f991cfb013b12e92f), [1f03b21c](https://github.com/beyondnetcode/evolith_arch32/commit/1f03b21c42ac3590a4a29e420ea21015dff565aa), [e322bd7b](https://github.com/beyondnetcode/evolith_arch32/commit/e322bd7b585d913b628d8fc02d8cc883e5622cf2), [f8310fac](https://github.com/beyondnetcode/evolith_arch32/commit/f8310facb4c2db5f560e88ef3e3943a64933ae92))
* **enforcement:** Structurizr and C4 models compile into executable boundary rules, and `enforce` blocks in rulesets compile to violations via `evolith enforce compile` ([f5c91fa6](https://github.com/beyondnetcode/evolith_arch32/commit/f5c91fa6ef6e7cd46d78249bf7011d8c529788c5), [9b29486f](https://github.com/beyondnetcode/evolith_arch32/commit/9b29486f9f253f0a4df5d9e8c5a97e4aeeb4575a))
* **enforcement:** edit-time enforcement — a cross-agent pre-edit hook that blocks a violating change before it lands, rather than reporting it afterwards ([b9dc27f0](https://github.com/beyondnetcode/evolith_arch32/commit/b9dc27f0d508415bb0cbc441e7c107c53e5279a3))
* **enforcement:** a policy baseline that can be frozen, ratcheted and rebased, so existing violations can be accepted without hiding new ones ([e0e2b72c](https://github.com/beyondnetcode/evolith_arch32/commit/e0e2b72cf04bfa846073c0767aba9068b9cfeb83))
* **cli:** `evolith evaluate --format sarif`, a SARIF 2.1.0 exporter with an evidence manifest, and a durable waiver store behind an `evolith waiver` subcommand ([a28c54d9](https://github.com/beyondnetcode/evolith_arch32/commit/a28c54d96de64497f9d9b0d49f34a1f2b76a199c), [72441eff](https://github.com/beyondnetcode/evolith_arch32/commit/72441eff2a416a1e57acf244a0e1a6c482b184a8), [2abe60b5](https://github.com/beyondnetcode/evolith_arch32/commit/2abe60b522fbb6b2029724d64b69e21973180f1d))
* **cli:** a .NET scaffold target generating an ASP.NET Core hexagonal project ([5bf8d2fd](https://github.com/beyondnetcode/evolith_arch32/commit/5bf8d2fdf464522dd9050cbfac23cc4e098cb132))
* **mcp:** 11 new tools plus `evolith-scaffold`, closing the gap between what the CLI could do and what the MCP surface exposed ([f31b399c](https://github.com/beyondnetcode/evolith_arch32/commit/f31b399c4fde862350206b0e93524dee43aaa221), [2a80d6e8](https://github.com/beyondnetcode/evolith_arch32/commit/2a80d6e86c2e8f0d06dba85391d72c5c2e24cd55))
* **mcp:** OAuth 2.1 bearer authentication over Streamable HTTP, with per-identity ABAC and an audit record on every tool call ([87645d26](https://github.com/beyondnetcode/evolith_arch32/commit/87645d2615c24f59b67bf79233550485622480d1), [f1f689a3](https://github.com/beyondnetcode/evolith_arch32/commit/f1f689a32318d780d0b7dbb41e025f9bcde7651f))
* **agent-runtime:** a new deployable agent runtime that operates the Core through ports and adapters, with real Core evaluation adapters, a filesystem-durable scheduler, a frozen public contract and multi-engine routing ([8c055014](https://github.com/beyondnetcode/evolith_arch32/commit/8c0550142d073524457a0c1be84714f5ee741b08), [8511dc97](https://github.com/beyondnetcode/evolith_arch32/commit/8511dc970134e44555a695cb84be68a0a15e80be), [e29129c5](https://github.com/beyondnetcode/evolith_arch32/commit/e29129c524a43ddf0d0d82ae2b0c06223516bdfa), [532256e8](https://github.com/beyondnetcode/evolith_arch32/commit/532256e86242d3f647308ac73acb33025de4635c), [e58d160c](https://github.com/beyondnetcode/evolith_arch32/commit/e58d160ccdf0aa1752d5ff7a3fc8b47a184f95ba))
* **agent-runtime:** human-in-the-loop approvals with a durable store and a Slack transport, failing closed when no approval arrives ([50b77f5c](https://github.com/beyondnetcode/evolith_arch32/commit/50b77f5c4118d8a0434e4dc41ea352e79d1ebc64), [42486086](https://github.com/beyondnetcode/evolith_arch32/commit/42486086d449561569a40256fb19cb70766d8a47)), plus a conversational `/v1/agent/converse` surface ([51e74584](https://github.com/beyondnetcode/evolith_arch32/commit/51e745849285ad571cc647c3b5239c2095fe9d7b))
* **agent-runtime:** fail-closed authentication with JWT tenant isolation and a tenant corpus guard ([efd05f67](https://github.com/beyondnetcode/evolith_arch32/commit/efd05f67543f49cb505d94fcc68b306ecb4b3483))
* **knowledge:** the Knowledge OS — an authored glossary with an executable test oracle, a CI freshness gate, and an OKF v0.1 projection ([d0121490](https://github.com/beyondnetcode/evolith_arch32/commit/d0121490a9d09d761bb2f92b527b4079122155c7), [73eeb5d9](https://github.com/beyondnetcode/evolith_arch32/commit/73eeb5d93f82b63dc7034150f06127ce51cd9312), [a0bcb15e](https://github.com/beyondnetcode/evolith_arch32/commit/a0bcb15eece8e5b32bb3f4135addadfc1dbc8247))
* **knowledge:** a knowledge-opportunity detector that proposes rules from the corpus, resolving duplicates by Reuse, Extend, Relate then Create, and assessing automation candidates ([abcb167f](https://github.com/beyondnetcode/evolith_arch32/commit/abcb167fa1d08d888ac6e889198254bbae0a3ccb), [27ff143f](https://github.com/beyondnetcode/evolith_arch32/commit/27ff143fb243274c304935ce999b7a87768be966), [887b8913](https://github.com/beyondnetcode/evolith_arch32/commit/887b8913cd518779ef193ff1149afb57b84e9a87), [a6c7c4f7](https://github.com/beyondnetcode/evolith_arch32/commit/a6c7c4f71cbbe5ede23f58b0d7fa38e31d30902b))
* **rag:** grounded retrieval over the corpus — a durable pgvector store, real Qwen3 embeddings, a delta-sync workflow and the infrastructure to provision it ([adfe8cd5](https://github.com/beyondnetcode/evolith_arch32/commit/adfe8cd508f290bcfcccc1452a525d56aa20411b), [c4e612b7](https://github.com/beyondnetcode/evolith_arch32/commit/c4e612b725c089fd08528b8460270ced0334b5c5), [24c26af1](https://github.com/beyondnetcode/evolith_arch32/commit/24c26af10a70ae337b18dbba6236a8e2657b8532), [1ff1f0cb](https://github.com/beyondnetcode/evolith_arch32/commit/1ff1f0cba8d11a4281e5ae07a284b3ea0765876f))
* **observability:** Prometheus `/metrics` plus liveness and readiness probes on every service, gate and HTTP-latency metrics, a bounded tenant label, and a runnable local Prometheus and Grafana stack ([b3c6557f](https://github.com/beyondnetcode/evolith_arch32/commit/b3c6557f858100188d67c87c85a9d99743205845), [56028e52](https://github.com/beyondnetcode/evolith_arch32/commit/56028e52afe12fed3f6122a7d69d3b8cf780a36a), [85ff0bc7](https://github.com/beyondnetcode/evolith_arch32/commit/85ff0bc7d8ba4d8a459fd5d92050715f9a3fd59d), [869f691d](https://github.com/beyondnetcode/evolith_arch32/commit/869f691dae364afc527937ea32fce5b567b54675))
* **connectors:** evidence and ownership connectors for Jira, Backstage, Port/Cortex, Langfuse and Lighthouse, so governance data can be sourced from the tools teams already run ([856d2b56](https://github.com/beyondnetcode/evolith_arch32/commit/856d2b56858c353a74c19a4d80beaaadb02fd192), [63fda478](https://github.com/beyondnetcode/evolith_arch32/commit/63fda478bb1849e8705177caef0c01d055dd2c37), [702915bb](https://github.com/beyondnetcode/evolith_arch32/commit/702915bb29afb8f025b20a9bc1182c98b4eb1eb5), [959538d6](https://github.com/beyondnetcode/evolith_arch32/commit/959538d65b77d4c842d7f13fb0b82c6aa7e77441), [af97a14c](https://github.com/beyondnetcode/evolith_arch32/commit/af97a14ce1091320f79b9046ec500b882895e835))
* **core-api:** a live `GET /api/v1/capabilities` manifest endpoint, backed by a versioned SemVer capability manifest and a dedicated `@beyondnet/evolith-contracts` boundary package ([d144736e](https://github.com/beyondnetcode/evolith_arch32/commit/d144736e706c8a1d80de3e5a18f00e78a8b68418), [6b4bebf4](https://github.com/beyondnetcode/evolith_arch32/commit/6b4bebf46f9ffccb09412c987ff4ebd55335f678), [9f027797](https://github.com/beyondnetcode/evolith_arch32/commit/9f0277978ff542838d49d106ba8adcd1a1dd5b11))
* **governance:** a canonical `Finding` contract with mappers from all six prior shapes, a `ScopeContract` that narrows on failure and can never silently widen, and an executable advisory-authority boundary ([30013b07](https://github.com/beyondnetcode/evolith_arch32/commit/30013b071c8fda6f84752b817d65e38928fa96be), [f2969cb4](https://github.com/beyondnetcode/evolith_arch32/commit/f2969cb4cb759d8072af3e2344956b83b0d00fde), [e1f4901a](https://github.com/beyondnetcode/evolith_arch32/commit/e1f4901a544ca12897c9c0893993fa4b466a4aa5))


### Changed

* **core:** the Core is now a stateless evaluation engine. Tenant isolation moved out of Core scope to the Tracker, story coupling was removed from gates and policies, and the unsupported Hybrid execution mode was dropped ([ff4c8a2a](https://github.com/beyondnetcode/evolith_arch32/commit/ff4c8a2a760850162bac84808d0455e2842bb2b1), [f0016c2e](https://github.com/beyondnetcode/evolith_arch32/commit/f0016c2e5f2fd09b2e7f90241d1f8bd819804835), [e52688f9](https://github.com/beyondnetcode/evolith_arch32/commit/e52688f91ac27f451bab1d5483ca0d3cbda23541))
* **api:** the ADR-0073 response envelope is now enforced on the evaluation, gate and phase controllers, alongside a formal satellite manifest schema ([d8bb7727](https://github.com/beyondnetcode/evolith_arch32/commit/d8bb7727494c111b0e09455a28d623f8f55994e9), [11e9a439](https://github.com/beyondnetcode/evolith_arch32/commit/11e9a439ec1748a1790e8d225f2a909b6605c0e3))
* **release:** the orphaned release-please job was replaced by a tag-driven release gate ([38db17bf](https://github.com/beyondnetcode/evolith_arch32/commit/38db17bf5718e94de1fe048e6668be3230127f73))
* **templates:** the PRD template was replaced with a TMS-aligned 13-section structure ([d676932c](https://github.com/beyondnetcode/evolith_arch32/commit/d676932c927872ed28aae87e3a44def5f7570e5b))


### Fixed

* **cli:** `--format json` now keeps stdout clean so machine consumers can parse it, exit codes follow the verdict, and the ADR-0073 error envelope is emitted consistently across 22 or more commands ([cdcd2ed2](https://github.com/beyondnetcode/evolith_arch32/commit/cdcd2ed2930cbd2ba533653ded60ec83f3e93297), [ed8d324f](https://github.com/beyondnetcode/evolith_arch32/commit/ed8d324fc91070aa98f15af6e90354bdc3fbbfe2), [d1e9fb63](https://github.com/beyondnetcode/evolith_arch32/commit/d1e9fb63932a714b0c4eca516a70231d1e8d6dfc))
* **cli:** `validate --core` validated zero rules while reporting a `warning` verdict, so a satellite could appear to pass without being checked ([3c0ccf8a](https://github.com/beyondnetcode/evolith_arch32/commit/3c0ccf8a943d9b3b93e6244d33bfb6135d8f2671))
* **cli:** the CLI is usable for automation again — dependency injection, ruleset resolution, exit codes and batch init were all repaired ([c06f0d92](https://github.com/beyondnetcode/evolith_arch32/commit/c06f0d925d494fe5a075b5084ad665e1b84da3a3))
* **cli, core-domain:** Core rulesets now resolve from any satellite, and a ruleset is matched by content rather than by directory existence ([92c81226](https://github.com/beyondnetcode/evolith_arch32/commit/92c81226973d7d2b4a1c6bbcd11441085f4112b8), [e25804dc](https://github.com/beyondnetcode/evolith_arch32/commit/e25804dc4125115542739baed0104478f72c3698))
* **rulesets:** malformed ruleset JSON is a hard error again instead of being silently skipped ([7e772d1c](https://github.com/beyondnetcode/evolith_arch32/commit/7e772d1cc22e288035ee2bf9c3442d207a9e2e8a))
* **mcp:** the MCP tool surface is usable — ABAC and OPA evaluation, tool classification and multi-session handling were repaired, and a human-in-the-loop gate now guards write-class tools ([537ce1c8](https://github.com/beyondnetcode/evolith_arch32/commit/537ce1c83dbf0a890a0563993d749e01cf14dba6), [095bb5b4](https://github.com/beyondnetcode/evolith_arch32/commit/095bb5b4939570636b7f3c0056dda8f9ba65094f))
* **agent-runtime:** chat and Slack approvals were auto-granting instead of waiting; they are now fail-closed transports ([d18f58c2](https://github.com/beyondnetcode/evolith_arch32/commit/d18f58c298c2b3d0efc26ccc043bf05ece01914b))
* **agent-runtime:** whole-corpus inlining could leak in through `AGENT_RUNTIME_WORKSPACE_ROOT` ([e361b52b](https://github.com/beyondnetcode/evolith_arch32/commit/e361b52b4d2abb04e5918c50c93537a251b3cdbf))
* **core-domain:** the `architecture` command returned HTTP 500 when drift-history persistence failed; persistence is now best-effort ([6c3d78d3](https://github.com/beyondnetcode/evolith_arch32/commit/6c3d78d350f9ec89d8279b3c322b362688e33b2e))
* **opa:** OPA policies are compiled and shipped as `policy.wasm` inside the images and installed to both runtime lookup paths, so gates actually enforce in production ([7068982c](https://github.com/beyondnetcode/evolith_arch32/commit/7068982ca7b3aa1a91ab196258afca06c859d15a), [ae3f3737](https://github.com/beyondnetcode/evolith_arch32/commit/ae3f3737b8c6ec78bd861bf865af19996899b283))
* **security:** `/metrics` is guarded on all three services, the metrics key comparison is constant-time, and two ReDoS-prone regular expressions were removed ([84545dce](https://github.com/beyondnetcode/evolith_arch32/commit/84545dcecc114cd3f49acecf71ce405fe50e9e12), [e99064eb](https://github.com/beyondnetcode/evolith_arch32/commit/e99064ebd0cb671ec99f71fca419e8ed1638a38d), [26d73ed2](https://github.com/beyondnetcode/evolith_arch32/commit/26d73ed201d4b1e99196f5ec2fa8b37e5e126c53), [20628f69](https://github.com/beyondnetcode/evolith_arch32/commit/20628f69122a936674b04b46d42e68fcf1e06cb8))
* **assessment:** a resilience score was being awarded to a component that protects nothing ([5b856c3e](https://github.com/beyondnetcode/evolith_arch32/commit/5b856c3ee9124b7eefc11425e56e2c182f420f96))
* **rag:** the full chunk text is now stored, and pgvector is no longer auto-enabled from the mere presence of `DATABASE_URL` ([7ac0a1b3](https://github.com/beyondnetcode/evolith_arch32/commit/7ac0a1b36ebfedb6b201591257c16f9ba87f98c3))
* **cross-surface:** `RULESET_NOT_FOUND` is classified identically across CLI, MCP and REST ([395867bb](https://github.com/beyondnetcode/evolith_arch32/commit/395867bba9d5d3719832fa9469d9ac06ddd88052))
* **build:** `npm ci` was broken by a stale lock file and by unnormalized internal dependency versions; Alpine images now download the static OPA binary on x64, and the Dockerfiles match the `src/`-nested layout ([6cac6cda](https://github.com/beyondnetcode/evolith_arch32/commit/6cac6cdac060bce357ed1a5a42155f5a1134ed51), [3b1a5517](https://github.com/beyondnetcode/evolith_arch32/commit/3b1a551734315f895c7084cd81ce07822c68c45d), [8783f637](https://github.com/beyondnetcode/evolith_arch32/commit/8783f63707fc0ca24087d7330976a303fdbc181e), [85400091](https://github.com/beyondnetcode/evolith_arch32/commit/8540009164cf55640ed4af793766050289223711))

## 1.0.0 (2026-06-28)


### Features

* add intelligent data strength assessment and audit script ([1b45d08](https://github.com/beyondnetcode/evolith_arch32/commit/1b45d08be1861b4b35e6c8cfba723e7abb6b320e))
* add merge method selector + owner-gated CI skip to husky hooks ([30adda6](https://github.com/beyondnetcode/evolith_arch32/commit/30adda61ca32d074e541f541229658a4df6e61d0))
* add Spanish gap reference catalog entries for intelligent data audit gaps (GT-283-GT-311) ([e0dda8d](https://github.com/beyondnetcode/evolith_arch32/commit/e0dda8d50a978f57131275fc3093043e28504a71))
* **agentic-ai:** implement GT-169 operational controls ([19fb0c4](https://github.com/beyondnetcode/evolith_arch32/commit/19fb0c41c54719c21ed9024b6fa816eddf92ef13))
* **agents:** enhance BMAD agents with Evolith Core governance context ([361acd4](https://github.com/beyondnetcode/evolith_arch32/commit/361acd4615fd1e56ad839570402ab91e500c6db7))
* **agents:** enhance BMAD agents with Evolith Core governance context ([361acd4](https://github.com/beyondnetcode/evolith_arch32/commit/361acd4615fd1e56ad839570402ab91e500c6db7))
* **agents:** enhance BMAD agents with Evolith Core governance context ([48d59ae](https://github.com/beyondnetcode/evolith_arch32/commit/48d59aee0cdd95789d5979dd73186d8ef6583728))
* **agents:** enhance BMAD agents with Evolith Core governance context and self-improvement mandate ([48d59ae](https://github.com/beyondnetcode/evolith_arch32/commit/48d59aee0cdd95789d5979dd73186d8ef6583728))
* **agents:** enhance BMAD agents with Evolith Core governance context, self-improvement mandate, and full bilingual parity ([00839f2](https://github.com/beyondnetcode/evolith_arch32/commit/00839f2cee24b46878e90adb099345db67d4d14e))
* **api:** enable Swagger via SWAGGER_ENABLED env var ([25c26f1](https://github.com/beyondnetcode/evolith_arch32/commit/25c26f1d415f4c818d37863ae2aa40acc7a7111e))
* **api:** enable Swagger via SWAGGER_ENABLED env var ([d20ff41](https://github.com/beyondnetcode/evolith_arch32/commit/d20ff4169127b90d4ac501841bc6d1625b0a6032))
* **arch:** comprehensive HA/resilience/security/governance overhaul ([20d9b10](https://github.com/beyondnetcode/evolith_arch32/commit/20d9b10028dfdd57f29e328a9fc32d3c8c9564dd))
* **architecture:** add operationalBudgets to agentic-ai manifest (GT-219) ([7da34b3](https://github.com/beyondnetcode/evolith_arch32/commit/7da34b372b7f16b000e39e9e2ecc879ac700a514))
* **architecture:** create agnostic baseline (GT-209) + reorder gap-tracking pending-first ([2e58fd4](https://github.com/beyondnetcode/evolith_arch32/commit/2e58fd46661bd0592783ad85c00de4554168e84b))
* **bmad:** role-specialized QA agent suite + orchestration (GT-330 mitigation) ([f740774](https://github.com/beyondnetcode/evolith_arch32/commit/f740774c6267043f5418e22b3046933d6969e1e5))
* **cache:** implement Redis caching layer for Core API and MCP (GT-249) ([4a876d5](https://github.com/beyondnetcode/evolith_arch32/commit/4a876d5ac46be74a05f69730753a48f19c6800fc))
* **ci:** add skip mode + sync option to CI menu ([37c23a6](https://github.com/beyondnetcode/evolith_arch32/commit/37c23a664e44f3fbf17867035aebfe542524a868))
* **ci:** close GT-147 — operational capability & efficiency drift audit ([f4b163b](https://github.com/beyondnetcode/evolith_arch32/commit/f4b163b7fb92d6c6deaea81b2eb56fc6f9aa63ad))
* **ci:** executable OPA evaluator + Native/OPA parity gate (GT-149) ([5f9fd11](https://github.com/beyondnetcode/evolith_arch32/commit/5f9fd110c9488e2abfc1e4f16b5e85737a28a0b7))
* **ci:** GT-149 progress — executable OPA + Native/OPA parity gate (~70%, not closed) ([0c5c57d](https://github.com/beyondnetcode/evolith_arch32/commit/0c5c57d52a89db364626725b40062d6d9ce9da03))
* **ci:** GT-343 stage 5 — phase/topology namespace anti-collision guard ([560cae4](https://github.com/beyondnetcode/evolith_arch32/commit/560cae4ac41dc4b2d3c7a364051fb10ed1d1a344))
* **ci:** parity gate scoping, version stamps, scheduled full run (GT-149) ([06ffd2f](https://github.com/beyondnetcode/evolith_arch32/commit/06ffd2f69f05fecfdb166460db6ff707d2a0edce))
* close all pending gaps — infrastructure + closure evidence (GT-216/217/220-227/231/232/234/235/237-248) ([1244af0](https://github.com/beyondnetcode/evolith_arch32/commit/1244af0721f80a3dae1a2aed35f69d89c8713553))
* close GT-155 and GT-156 core API conformance and documentation ([a9297f4](https://github.com/beyondnetcode/evolith_arch32/commit/a9297f4e580b1fb462a52b879f175ab06ea2fbca))
* complete GT-312 composable validation engine ([00bb08d](https://github.com/beyondnetcode/evolith_arch32/commit/00bb08d5bdbabcd3ae27d74c16c58421df9e6630))
* **contracts:** GT-343 stage 3 — public SDLC phase enums accept canonical ids ([5f97625](https://github.com/beyondnetcode/evolith_arch32/commit/5f9762561898b8240ffd3d387ae28dd15cbf4afe))
* **core-api:** close GT-159 REST versioning and deprecation linter/tests ([956bba2](https://github.com/beyondnetcode/evolith_arch32/commit/956bba247a8bcfbb68ecc2d891e6a52cb0ab4be7))
* **core-api:** GT-155 envelope conformance with ADR-0073 ([6f266f3](https://github.com/beyondnetcode/evolith_arch32/commit/6f266f3b54ce851e812e9e5f0ef20fde76d1d041))
* **core-api:** GT-159 REST URI versioning + deprecation policy (ADR-0098) ([f57294e](https://github.com/beyondnetcode/evolith_arch32/commit/f57294ee52862cda765b96677844d74c9683f970))
* **core-domain:** GT-343 stage 1 — canonical SDLC PhaseId + alias normalizer ([7ecc560](https://github.com/beyondnetcode/evolith_arch32/commit/7ecc560666586b99e7612a12e9660a313d8bf13b))
* **core:** implement GT-359 to GT-362 for evaluation pipeline ([ce9a53f](https://github.com/beyondnetcode/evolith_arch32/commit/ce9a53fe7f68d4a0ddf25befde015b0513dd93b8))
* **cross:** close GT-160 correlation-ID and context propagation ([af62206](https://github.com/beyondnetcode/evolith_arch32/commit/af62206817f277aa41494251f2196ac8dca8217c))
* **evaluator:** implement 5 native rule handlers + parity fixtures for GT-229 ([6ba915c](https://github.com/beyondnetcode/evolith_arch32/commit/6ba915c118c9637554c5523a94cc557e2136f1e4))
* **examples:** implement GT-168 cross-topology composition reference ([4e8fcad](https://github.com/beyondnetcode/evolith_arch32/commit/4e8fcad3c912e49208c9a198adb7b76abbdc9cf2))
* execute 20 gaps in parallel — docs, OPA, CI, security, CLI/MCP (GT-216/217/220-226/232/234/235/237/240/241/244/247/248) ([f1d9814](https://github.com/beyondnetcode/evolith_arch32/commit/f1d9814f74ea78fce65baf4374fd3fd34a364f6e))
* extend GT-312 to composable multi-entry-point validation ([f5fdcd1](https://github.com/beyondnetcode/evolith_arch32/commit/f5fdcd1084b9d225ed99446995b221a8de439940))
* **gaps:** add GT-266 - API key provisioning service for MCP HTTP ([67fb9df](https://github.com/beyondnetcode/evolith_arch32/commit/67fb9dfed4419bb8de1568764c7ba49e6bc79ff7))
* **gaps:** add GT-266 - API key provisioning service for MCP HTTP ([7370aaf](https://github.com/beyondnetcode/evolith_arch32/commit/7370aaf5c90d7c8ec07817056deb7084a9bd4be6))
* **gaps:** close GT-102/104/107/114/116 closureCommits, integrate 34 NXT items as GT-175-208, translate 18 ES files ([bef6d47](https://github.com/beyondnetcode/evolith_arch32/commit/bef6d470e5c39e492a81b68d6b951c134cca692a))
* **gaps:** close GT-150 (topology maturity) and GT-149 (OPA parity gate) ([8606a96](https://github.com/beyondnetcode/evolith_arch32/commit/8606a96d217d1d00485dd2bb305364664e103c47))
* **gaps:** close GT-150 (topology maturity) and GT-149 (OPA parity gate) ([85d2e4a](https://github.com/beyondnetcode/evolith_arch32/commit/85d2e4acc7bc161ec34d6f8676218515e6cef077))
* **gaps:** close GT-151 — complete Native/OPA rule-ID coverage ([5d46b8a](https://github.com/beyondnetcode/evolith_arch32/commit/5d46b8a6939dfa3c8c2c5a0b37f6e8e8c900597f))
* **gaps:** close GT-152/153/154 — knowledge contract, lifecycle, RAG parity ([572c59a](https://github.com/beyondnetcode/evolith_arch32/commit/572c59a50c9a7aeffda17e747576460301fe20f0))
* **gaps:** close GT-171 GT-172 GT-173 - surface parity, contract test, OTel ([c6ff59c](https://github.com/beyondnetcode/evolith_arch32/commit/c6ff59cd809e3ce05614202b91500fb49f0d651c))
* **gaps:** close GT-314–GT-330 — 329/330 gaps resolved, 0 pending ([d26877d](https://github.com/beyondnetcode/evolith_arch32/commit/d26877d00cc7f4330786eff73451d1b1fec83b93))
* **gaps:** close GT-314–GT-330 — all 17 pending gaps resolved ([d2b7d2b](https://github.com/beyondnetcode/evolith_arch32/commit/d2b7d2b79c91750b47549ade447fb158aa68982c))
* **governance:** add governance metadata to all 8 topology manifests (GT-213) ([67fac2b](https://github.com/beyondnetcode/evolith_arch32/commit/67fac2bd8188970edbf7cbe055c96eff1190f888))
* **governance:** close GT-174 envelope schemaVersion compatibility matrix ([4078471](https://github.com/beyondnetcode/evolith_arch32/commit/407847150b2a3b55f6487b81f3e5eddc198a7a3b))
* **governance:** GT-357 DONE — board now reconciles with executed build/test evidence ([42cc1cb](https://github.com/beyondnetcode/evolith_arch32/commit/42cc1cb817e8af516c31ec492c9f2e18fea60a83))
* **governance:** R-25 parity certification 39/39, R-30, SDLC gate fixes, infrastructure OPA ([abe29e2](https://github.com/beyondnetcode/evolith_arch32/commit/abe29e2e15c025adb438100317f1cb83bf09cd22))
* GT-273 — ephemeral DAST ZAP scan in CI + GT-20 ADR Technology Watch backfill ([2d51059](https://github.com/beyondnetcode/evolith_arch32/commit/2d510597f75c0151a91a89c6a0140bebb67538cd))
* implement GT-312 composable validation engine ([d067857](https://github.com/beyondnetcode/evolith_arch32/commit/d067857d486905e7eec7ee26c20164677c3630e7))
* **infra:** GT-324 — CD pipeline builds+pushes core-api/mcp-server to GHCR + guarded Coolify deploy ([ab64c60](https://github.com/beyondnetcode/evolith_arch32/commit/ab64c609762171909b6f75918cce826215464bda))
* **knowledge:** automate knowledge intake pipeline (GT-236) ([266f435](https://github.com/beyondnetcode/evolith_arch32/commit/266f4357af92594d6d7e52fa0e2b812549bb8dcf))
* **knowledge:** establish governed multi-architecture intake ([de5521e](https://github.com/beyondnetcode/evolith_arch32/commit/de5521e9630734627ed117865f35bf8be9f8a28a))
* **mcp-server:** close GT-158 Human-in-the-loop and ABAC scoping for mutative tools ([4fd5c6e](https://github.com/beyondnetcode/evolith_arch32/commit/4fd5c6ebbdb5cb499fc6c2ac54d7bfacb762d532))
* **mcp:** production-ready Dockerfile for SSE deployment ([16c9699](https://github.com/beyondnetcode/evolith_arch32/commit/16c969953074162e59ddb836806f90ef34441632))
* **mcp:** production-ready Dockerfile for SSE deployment ([3bccdbb](https://github.com/beyondnetcode/evolith_arch32/commit/3bccdbb6271704b17a3b1ef40009c5652e9b9fa8))
* **opa:** add Phase 1 OPA policies for 5 cross-cutting rulesets (GT-216) ([96b17fe](https://github.com/beyondnetcode/evolith_arch32/commit/96b17fe8b96485ed590e83884b8631636444f3b5))
* **opa:** close GT-161 JSON input schemas and validation gate ([ccfa947](https://github.com/beyondnetcode/evolith_arch32/commit/ccfa9471b3c6eaddf28884d16cd9ea78044270ce))
* **p0-gaps:** close GT-283/284/285/295/296/297/298 — topology rulesets + core-domain gates/phases + mcp resources/watcher ([856912b](https://github.com/beyondnetcode/evolith_arch32/commit/856912b9ec7900ab7f017f0ad0737deed4296d83))
* **p1-gaps:** close GT-299/300/301/302/303/304/305/306/307/310/311 — OpenAPI, CLI commands, core-domain models, CLI tests ([817986c](https://github.com/beyondnetcode/evolith_arch32/commit/817986cf46720febd3ce49808c01bf8dd5aafd52))
* **p2-gaps:** close GT-308 and GT-309 — CLI plugin system + contribution validator ([34c0abd](https://github.com/beyondnetcode/evolith_arch32/commit/34c0abd078b8755cc5afbc0f50e8b8caa7e93730))
* register GT-312 SDLC validation orchestration master gap ([08ab178](https://github.com/beyondnetcode/evolith_arch32/commit/08ab1789ed2d528d4c00ae37e389074ee333d4fd))
* register intelligent data audit gaps in gap-tracking boards ([44b00d2](https://github.com/beyondnetcode/evolith_arch32/commit/44b00d2e0870b75d006fcb938723dd7e8aa7a0d6))
* **release:** add npm publish pipeline for core-domain and infra-providers ([26907ce](https://github.com/beyondnetcode/evolith_arch32/commit/26907cee1e90767327807c460dd7f4a6f6c1fd97))
* **rulesets:** add satellite-contracts standalone WS1 entrypoint (GT-292) ([cd40dd8](https://github.com/beyondnetcode/evolith_arch32/commit/cd40dd8b2da60081fdb182277740199023246b22))
* **rulesets:** close GT-293 and GT-294 — executive-scorecards canonical dir + architecture OPA ([ad0fe74](https://github.com/beyondnetcode/evolith_arch32/commit/ad0fe74cb75f2326d57b299d1f307997f77bd7f7))
* **rulesets:** implement GT-162 OPA aggregator tests and parity validator ([72bfe62](https://github.com/beyondnetcode/evolith_arch32/commit/72bfe629c784c400096499b4ede4edf8ba76f13d))
* **rulesets:** implement GT-163 topology manifest references validation ([fcd5d2a](https://github.com/beyondnetcode/evolith_arch32/commit/fcd5d2af05ddab488698a8cda55866f3eb5cecb7))
* **rulesets:** implement GT-164 event-driven and data-mesh ruleset richness ([bbe5db9](https://github.com/beyondnetcode/evolith_arch32/commit/bbe5db914965e11577574b488df30a735cea08d9))
* **sdlc:** add Phase 05 rollback rehearsal + on-call handoff templates (GT-218) ([bb00773](https://github.com/beyondnetcode/evolith_arch32/commit/bb00773043ec798ec8060dc21be83ac466c48812))
* **sdlc:** close GT-281 pipeline + GT-282 actionable reports, reach 75% (6/8) ([661a884](https://github.com/beyondnetcode/evolith_arch32/commit/661a8846e74336452ec8972eb13287d59cd0c1b9))
* **sdlc:** implement 01.1 Knowledge-First Discovery / KDD Readiness subphase ([479a549](https://github.com/beyondnetcode/evolith_arch32/commit/479a549a0517c61265f9c9c822bc5d92e00bc8ee))
* **sdlc:** Phase 3 Construction Baseline — playbook, docs, and code integration ([46697d3](https://github.com/beyondnetcode/evolith_arch32/commit/46697d3edc46ce447a0ce8f59ca8b7d5ba4f0839))
* **sdlc:** Phase 5 Production Live — code, docs, and gate integration ([41a508a](https://github.com/beyondnetcode/evolith_arch32/commit/41a508a358b792df73d070dfc55c7012737352a8))
* **topologies:** close GT-165 concrete SLO and cost budgets for serverless and edge ([a8e70ac](https://github.com/beyondnetcode/evolith_arch32/commit/a8e70ac3eff3768667dfcba6c7fe371fa4c4416a))
* **topology:** add compliance audit playbook, register in Winston, add GT-277/278/279 ([314d1df](https://github.com/beyondnetcode/evolith_arch32/commit/314d1df6acee48418104cc50c608a233aa4a7b6b))
* **topology:** add compliance audit playbook, register in Winston, add GT-277/278/279 ([b7c379c](https://github.com/beyondnetcode/evolith_arch32/commit/b7c379c00f2143490073c830177ca89a810016ae))
* **topology:** close GT-277 with 8 OpenAPI specs, bump global score to 90% ([8f14459](https://github.com/beyondnetcode/evolith_arch32/commit/8f14459bf4d3dcaf1834b5f86ee3d335326b31df))
* **topology:** close GT-277 with 8 OpenAPI specs, bump global score to 90% ([78e9908](https://github.com/beyondnetcode/evolith_arch32/commit/78e9908100b2c743223da090e4202563ff9bbce6))
* **topology:** close GT-278 with 8 MCP manifests, bump global score to 95% ([2a4b3bd](https://github.com/beyondnetcode/evolith_arch32/commit/2a4b3bd4d53fbcb92b3dbb3c7461e75b9432ae80))
* **topology:** close GT-278 with 8 MCP manifests, bump global score to 95% ([7bed54d](https://github.com/beyondnetcode/evolith_arch32/commit/7bed54d05814bb2d4fe8e5b2f93839387e6eb0b6))
* **topology:** close GT-279 with 16 CLI flow files, reach 100% (168/168) ([0afeeb8](https://github.com/beyondnetcode/evolith_arch32/commit/0afeeb8264b94ab8bc1f71b3131b08f6055b6ae3))
* **topology:** close GT-279 with 16 CLI flow files, reach 100% (168/168) ([089c9b1](https://github.com/beyondnetcode/evolith_arch32/commit/089c9b16a8c68338091bb4447609824e88d0cfdd))
* **topology:** GT-165 operational budgets for serverless and edge ([8a0be89](https://github.com/beyondnetcode/evolith_arch32/commit/8a0be8954690fd0eae8106cb28b899a1e2cd79d8))
* **typescript:** enable strict mode across all packages (GT-187) ([7a3aa44](https://github.com/beyondnetcode/evolith_arch32/commit/7a3aa44caffe4102eeaf51f4edd4897cddc96099))
* **wiki:** add auto-sync wiki generation and CI workflow ([92142c9](https://github.com/beyondnetcode/evolith_arch32/commit/92142c9b3fec78f25fa4fbf95ad7dbe0bf4108a5))


### Bug Fixes

* **adr:** renumber OPA bundle ADR 0076 to 0099 to resolve duplicate ID (GT-175) ([47e670b](https://github.com/beyondnetcode/evolith_arch32/commit/47e670b7c2fb79b8220396c8123e1a7dd3a1b437))
* **adrs:** resolve 0049/0056 status — 0049 Accepted, 0056 Accepted (extends, not supersedes) ([cfb4acb](https://github.com/beyondnetcode/evolith_arch32/commit/cfb4acb531600bd4f1158897de51621332f3fde0))
* **agents:** GT-260 add Spanish translation of PO agent persona ([8ba7b74](https://github.com/beyondnetcode/evolith_arch32/commit/8ba7b7469752a79766bf9e3f8761461e5036f6e6))
* align gap statuses with closure evidence ([cecda24](https://github.com/beyondnetcode/evolith_arch32/commit/cecda2404080750f4a11f8214d8681828c02b349))
* **audit:** wire MetricsService into SecurityAuditInterceptor so recordHttpRequest fires ([ed51556](https://github.com/beyondnetcode/evolith_arch32/commit/ed51556f9cde43efcfec8e231b86e5fda1fd6239))
* **ci:** add npm ci to core-validation jobs missing it (GT-197) ([507382f](https://github.com/beyondnetcode/evolith_arch32/commit/507382f3d64403a553ba3b562bfc6781385c8e54))
* **ci:** add SECURITY.md to optimize-repo allowedFiles + remove stale release-please entries ([f8e848b](https://github.com/beyondnetcode/evolith_arch32/commit/f8e848bc02398b65b929b3b42e359e9a05e23b67))
* **ci:** add wiki/ to root cleanliness whitelist, fix wiki-sync workflow ([0de7b8a](https://github.com/beyondnetcode/evolith_arch32/commit/0de7b8a3547ddf14433372c1769d54c2e753a5fa))
* **ci:** allowlist standard root files (root-cleanliness gate) ([d8e1c94](https://github.com/beyondnetcode/evolith_arch32/commit/d8e1c94056829c61eba34385df704e3e601f0424))
* **ci:** build @evolith/* deps in the smart-cli Test job (TS2307 in CI) ([189b9c8](https://github.com/beyondnetcode/evolith_arch32/commit/189b9c82f084bab30c9234b13d13a42a55cb4ac6))
* **ci:** build sdk/cli before its tests (integration specs spawn dist/main.js) ([d8c2ff2](https://github.com/beyondnetcode/evolith_arch32/commit/d8c2ff24961660ae007afcf5fd76670773ebde05))
* **ci:** CD gate runs smart-cli unit suite, not the env-sensitive e2e ([2cde7b1](https://github.com/beyondnetcode/evolith_arch32/commit/2cde7b18a69db1f1b5dccab082a9d70449b19d14))
* **ci:** docs validator — exclude inline code from prose-corruption checks + fix ES anchor ([88c9656](https://github.com/beyondnetcode/evolith_arch32/commit/88c9656dbd831ac156446f4592cdafa9c511df9a))
* **ci:** fix test compilation errors + lint boundary crash ([1a79899](https://github.com/beyondnetcode/evolith_arch32/commit/1a7989928e2edb7f1b97239cf9cfdbce1a44796c))
* **ci:** GT-259 change publish trigger to tag-based ([dae62ce](https://github.com/beyondnetcode/evolith_arch32/commit/dae62ce3a22d4f8741adfc3b9ee418900fe95d39))
* **ci:** regenerate package-lock.json — npm ci was out of sync (broke all CI jobs) ([d07e8a2](https://github.com/beyondnetcode/evolith_arch32/commit/d07e8a20b3d8222c1b5f0d35fb8098fa297609ee))
* **ci:** resolve sdk-cli-ci pipeline failures ([920210c](https://github.com/beyondnetcode/evolith_arch32/commit/920210c1687d1006cacf3c320c8488c4dd22fb2b))
* **ci:** restore 3 missing CI scripts + add CI mode selector, close GT-268 ([c3fc078](https://github.com/beyondnetcode/evolith_arch32/commit/c3fc0782a7f1feaade32f835d4878d34fc7419dc))
* **ci:** restore SECURITY.md and add to root cleanliness whitelist ([79da82d](https://github.com/beyondnetcode/evolith_arch32/commit/79da82d33a822900e717fa9f66d40998634dd48e))
* **ci:** sync package-lock.json + fix opa-parity npm ci failure ([b10e6e6](https://github.com/beyondnetcode/evolith_arch32/commit/b10e6e663e96b2f173f452d30dae4f933ca16be6))
* **cli,mcp:** align architecture commands with the 8 canonical topologies ([f9e5d6b](https://github.com/beyondnetcode/evolith_arch32/commit/f9e5d6ba096f24c1054d6ec5c2057b276d114814))
* **cli,mcp:** merge — align architecture commands with 8 canonical topologies ([695fdb7](https://github.com/beyondnetcode/evolith_arch32/commit/695fdb745f01851003c42cf30e4e70fe987d1f05))
* **cli:** GT-345 — restore validate @Command registration + gate.e2e version ([875fb3c](https://github.com/beyondnetcode/evolith_arch32/commit/875fb3c93df63b1a9d2d65a8f99c4aae0cce0345))
* **cli:** GT-345 — smart-cli unit suite green (905/905) + add --version support ([b3cf0e2](https://github.com/beyondnetcode/evolith_arch32/commit/b3cf0e223ede2f14a3c55dff4cfdeef51891cbb0))
* **cli:** merge — 1.1.3 release + build-info fix ([1693795](https://github.com/beyondnetcode/evolith_arch32/commit/16937956f31bfac79c08c12d646a6b2db788eda5))
* **cli:** release 1.1.3 + prevent empty incremental builds ([2597fe1](https://github.com/beyondnetcode/evolith_arch32/commit/2597fe1fc33627f51aaa479a058f453328da6308))
* close GT-276 bilingual coverage dashboard area pairing ([c047eb7](https://github.com/beyondnetcode/evolith_arch32/commit/c047eb7165c02bc9af9eb4ce1e6a81531ec66b49))
* **config:** add SWAGGER_ENABLED to env schema ([c340fdc](https://github.com/beyondnetcode/evolith_arch32/commit/c340fdcad3f2beb75e1c75370899efc965fa2d8d))
* **config:** add SWAGGER_ENABLED to env schema ([dca137e](https://github.com/beyondnetcode/evolith_arch32/commit/dca137ed138861019c814fa0d919f24265085273))
* consolidate gap tracking — reopen GT-20, sync progress, fix GT-229/GT-250 status ([b36ee9e](https://github.com/beyondnetcode/evolith_arch32/commit/b36ee9ef27c536b278847cc765ce71655c754a96))
* **core-api:** add missing type deps + explicit Dirent type for TS build ([a725978](https://github.com/beyondnetcode/evolith_arch32/commit/a725978b0a0f826dc4bd5fd05f1f21e2863d4c13))
* **core-api:** bust Docker cache — packages now live on npm ([35e81dc](https://github.com/beyondnetcode/evolith_arch32/commit/35e81dceba7f2ce8167a27859b3705cf06cec697))
* **core-api:** include reference/ corpus so topologies endpoint returns data ([8845934](https://github.com/beyondnetcode/evolith_arch32/commit/88459340e5eefb558d7789e7d50280a846092dc7))
* **core-api:** include reference/ corpus so topologies endpoint returns data ([685bd10](https://github.com/beyondnetcode/evolith_arch32/commit/685bd10ad1aa3b78677144409b537abb6701f40d))
* **core-api:** upgrade keyv to 5.6.0 + legacy-peer-deps in Dockerfile ([de9b150](https://github.com/beyondnetcode/evolith_arch32/commit/de9b150826e1fb6ba1d1610eb4fede9fcb2bd7e9))
* **core-domain:** bundle rulesets inside npm package + fix __dirname path ([56b012f](https://github.com/beyondnetcode/evolith_arch32/commit/56b012f4c13259e5f449696230eb48c05a67fe00))
* **core-domain:** GT-344 — embedded default workflow so published CLI never crashes ([1bdbc47](https://github.com/beyondnetcode/evolith_arch32/commit/1bdbc478250e97a47c7a54760d07cb71d0f6a9e8))
* **core-domain:** GT-350 — remove new Function() code-exec sink in standards rule checks ([d243bab](https://github.com/beyondnetcode/evolith_arch32/commit/d243bab7d51f24f8221278a8f8e7c843592df8df))
* **core-domain:** remove dead PhaseGateValidatorService inject in PhaseTransitionUseCase factory ([ed51556](https://github.com/beyondnetcode/evolith_arch32/commit/ed51556f9cde43efcfec8e231b86e5fda1fd6239))
* correct maturity reconciliation pending count (29→0) to match OPEN status ([3bfca4b](https://github.com/beyondnetcode/evolith_arch32/commit/3bfca4bb2dbfc9dd3cb02a011a4db3de70fd4fe8))
* **deps:** pin all dependency versions and sync lockfile ([a17473d](https://github.com/beyondnetcode/evolith_arch32/commit/a17473d1a44727b9b133f03da0d6e17a259f4ebd))
* **docker:** copy root package-lock.json to builder ([4afe9e3](https://github.com/beyondnetcode/evolith_arch32/commit/4afe9e3060595a7603f08702832f574e24ebc843))
* **docker:** copy root package-lock.json to builder — npm ci requires it ([9572e24](https://github.com/beyondnetcode/evolith_arch32/commit/9572e2427185d41d318a9c09a250c24dcb3e6237))
* **docker:** copy rulesets to node_modules/ path expected by core-domain ([0c90560](https://github.com/beyondnetcode/evolith_arch32/commit/0c90560a77664e940e700ac802f3072f188a3dc7))
* **docker:** correct healthcheck path /api/v1/health → /health + longer start period ([d4f96c2](https://github.com/beyondnetcode/evolith_arch32/commit/d4f96c2bc6e3f219025652ff34835cb3427bcf8a))
* **docker:** use npm install instead of npm ci + add VPS Coolify deployment guide ([19e1a56](https://github.com/beyondnetcode/evolith_arch32/commit/19e1a564e00aca4118d20167f609a6ec553a33f1))
* **docker:** use standalone package-lock.json for core-api ([b6bbc9c](https://github.com/beyondnetcode/evolith_arch32/commit/b6bbc9cdc4ff315d78b436cde98613cdb4b18f3e))
* **docker:** use standalone package-lock.json for core-api build ([6148556](https://github.com/beyondnetcode/evolith_arch32/commit/61485567b2c4a015cf97b13e64519295ba96a1c5))
* **docs:** fix BILINGUAL_INDEX 1,740 broken links + .bmad-core stale references ([22a6612](https://github.com/beyondnetcode/evolith_arch32/commit/22a661227843e1dcf114801bb035fa4cb4215736))
* **docs:** resolve critical issues from 3-audit sweep ([3de3233](https://github.com/beyondnetcode/evolith_arch32/commit/3de3233928ca8d825a93e9921e467e1b4782e5c2))
* **docs:** resolve critical issues from 3-audit sweep ([5cdee3e](https://github.com/beyondnetcode/evolith_arch32/commit/5cdee3e34258fef1d6605c87d0109ec1a186908d))
* **engine:** fix async import bug in orchestration engine (GT-228) ([a426801](https://github.com/beyondnetcode/evolith_arch32/commit/a42680110a67624b577872c7d7fb942a4b09cb55))
* **engine:** GT-228 add CLI wrapper for orchestration engine ([593f5a6](https://github.com/beyondnetcode/evolith_arch32/commit/593f5a6e133315cc63bccaab69afd76044aee2df))
* **env:** remove dead ALLOWED_ORIGINS from .env.example (field removed from schema) ([ed51556](https://github.com/beyondnetcode/evolith_arch32/commit/ed51556f9cde43efcfec8e231b86e5fda1fd6239))
* executive summary now data-driven — accurate when all gaps closed ([6ad78d9](https://github.com/beyondnetcode/evolith_arch32/commit/6ad78d9e32a6b0504ba9dda145adf3b7a6bf0c2c))
* **gaps:** reorder gap-tracking by status, criticality, complexity ([e33016c](https://github.com/beyondnetcode/evolith_arch32/commit/e33016cd87fbc5d59d7d7a6078e1aa6e4f88de26))
* **governance:** GT-357 — register 36 missing closure-evidence records + reconcile maturity ([f5261bb](https://github.com/beyondnetcode/evolith_arch32/commit/f5261bbf7b66b13e792cdbe75499ec6771a1e5b0))
* **gt-151:** fail closed on topology rule divergence ([b443dcd](https://github.com/beyondnetcode/evolith_arch32/commit/b443dcd25560c0354cde08a83f2d67bea008558f))
* **gt-250:** fail-closed MCP auth when no API key configured ([866bbe8](https://github.com/beyondnetcode/evolith_arch32/commit/866bbe8ddb8dbe61e998c5de905dfc7bc20543e4))
* **gt-250:** resolve merge conflicts in gap-tracking ([2251e5f](https://github.com/beyondnetcode/evolith_arch32/commit/2251e5f2cb9f9d6324ece78f0671e59e1562be64))
* **gt-274:** harden cleanup-temp-files against tracked-file deletion ([60221b3](https://github.com/beyondnetcode/evolith_arch32/commit/60221b30b7bf4b43ad81a259b9eaceb2941745c6))
* **health-spec:** rewrite spec for async ready() with IFileSystem + ConfigService mocks ([ed51556](https://github.com/beyondnetcode/evolith_arch32/commit/ed51556f9cde43efcfec8e231b86e5fda1fd6239))
* **hook+maturity:** sync-project-board local priority + maturity 329/330 ([a51b2e8](https://github.com/beyondnetcode/evolith_arch32/commit/a51b2e886dce00be85f1063dd2f87c291a407da4))
* **hook:** sync-project-board prefers local when tracking file was last committed ([32f663a](https://github.com/beyondnetcode/evolith_arch32/commit/32f663a4d240aa75bc92429b64879b9da74bc8ea))
* implement GT-286 compliance baseline ruleset path ([2396bc7](https://github.com/beyondnetcode/evolith_arch32/commit/2396bc77a7309e704804a238d879e2f3f01bc87b))
* implement GT-287 definition of done ruleset path ([c001e60](https://github.com/beyondnetcode/evolith_arch32/commit/c001e6029dd422fbad826a0a78c233548577d39e))
* implement GT-288 engineering manifesto ruleset path ([fd2ba02](https://github.com/beyondnetcode/evolith_arch32/commit/fd2ba022a8c1ebf950d59939fbd60df6b1b58523))
* implement GT-289 repository taxonomy ruleset path ([c41e7d7](https://github.com/beyondnetcode/evolith_arch32/commit/c41e7d77021845983ed1421a37a87c8d284583bc))
* implement GT-290 phase gates ruleset path ([fba055e](https://github.com/beyondnetcode/evolith_arch32/commit/fba055ef97d4d204d3227b8cd554b48e18324185))
* implement GT-291 quality thresholds ruleset path ([46beae2](https://github.com/beyondnetcode/evolith_arch32/commit/46beae2630d346901f508d9b7e00a38206b6865e))
* **infra:** GT-256 add --ping=true to Traefik healthcheck ([e83abea](https://github.com/beyondnetcode/evolith_arch32/commit/e83abeaf63fb857d0c28b3a15a71a2550052f646))
* **infra:** GT-257 pin MongoDB image to 7.0 ([6fb9be1](https://github.com/beyondnetcode/evolith_arch32/commit/6fb9be1bdb19aff927b103d8f77ef1f0e3af55d2))
* **infra:** GT-270 pin mutable images, disable dev defaults ([c5f4206](https://github.com/beyondnetcode/evolith_arch32/commit/c5f42067cf4fa3c6493c2ff860393444d4791649))
* **infra:** GT-351 slice 1 — harden WebhookAdapter (timeout + retry + SSRF guard) + tests ([f66c802](https://github.com/beyondnetcode/evolith_arch32/commit/f66c8026a2e42838f06f9f7bc259efae0937e7ca))
* **maturity:** update reconciliation to 329/330 — all pending gaps closed ([26a0198](https://github.com/beyondnetcode/evolith_arch32/commit/26a01989ffefc9ae23591277a84a4321ac6cfabb))
* **mcp-server:** accurate startup auth log in production ([8e9869f](https://github.com/beyondnetcode/evolith_arch32/commit/8e9869f0a047cf0071dd921886735478567075e5))
* **mcp-server:** GT-266 API key provisioning service for MCP HTTP transport ([c760bcf](https://github.com/beyondnetcode/evolith_arch32/commit/c760bcfd42765762f67a5137efce86f88848311f))
* **mcp-server:** GT-349 — ABAC OPA fails closed in production when policy.wasm is missing ([460e65f](https://github.com/beyondnetcode/evolith_arch32/commit/460e65f7f506ba28f075ff0710c2ea37af688807))
* **mcp-server:** make production build deployable to Docker/Coolify ([64885dd](https://github.com/beyondnetcode/evolith_arch32/commit/64885dd8bfbaabeb0ccd379acaf82e8c95b2b38a))
* **mcp-server:** resolve GT-267 — fix CacheModule mock + handleListTools async + parseArgs boolean flags ([3b2e6ad](https://github.com/beyondnetcode/evolith_arch32/commit/3b2e6ad8edd723a027f7282cc9a55a18905a0a64))
* **mcp-tools:** GT-352 — validate CallTool args against inputSchema + add README ([30b62b9](https://github.com/beyondnetcode/evolith_arch32/commit/30b62b9efb91174bdc7eee507ad33d4f17091f42))
* **metrics:** @SkipThrottle() on MetricsController (Prometheus scraper was rate-limited) ([ed51556](https://github.com/beyondnetcode/evolith_arch32/commit/ed51556f9cde43efcfec8e231b86e5fda1fd6239))
* **metrics:** store httpRequestsTotal reference so it can be incremented (was always 0) ([ed51556](https://github.com/beyondnetcode/evolith_arch32/commit/ed51556f9cde43efcfec8e231b86e5fda1fd6239))
* move evolith.config.json to reference/config directory ([4e46ba6](https://github.com/beyondnetcode/evolith_arch32/commit/4e46ba61156fda437e8d77a6d51a5a96021bc7ac))
* **opa:** fix syntax for OPA 0.65.0 + add missing test coverage ([5c2bc36](https://github.com/beyondnetcode/evolith_arch32/commit/5c2bc3683e743045a4c6254320018ac1c826342f))
* **opa:** GT-347 — unblock the core governance test suite (was 100% unloadable) ([c915d01](https://github.com/beyondnetcode/evolith_arch32/commit/c915d0197ece433e5409d6adaf9289f4370b6b68))
* **opa:** GT-358 — core governance suite green 197/197; complete GT-347 (gate + wasm) ([c5998d1](https://github.com/beyondnetcode/evolith_arch32/commit/c5998d1a60c9b3116817e1ac41b929164f47aded))
* **opa:** wire 19 orphaned policies into main.rego aggregator (GT-252) ([08c883b](https://github.com/beyondnetcode/evolith_arch32/commit/08c883b65304585616f9c960304c08420fe40557))
* **patterns:** remove duplicate patterns/es/ subdirectory (GT-176) ([825a668](https://github.com/beyondnetcode/evolith_arch32/commit/825a668ad91134667b7aec0ec1203ea7157f698e))
* **post-audit:** 8 bugs found during secondary review ([ed51556](https://github.com/beyondnetcode/evolith_arch32/commit/ed51556f9cde43efcfec8e231b86e5fda1fd6239))
* re-sync tracking after bidirectional gap sync ([426db1d](https://github.com/beyondnetcode/evolith_arch32/commit/426db1d9193fe969fab1571529c4542af71a1423))
* rename agent ID from [@winston](https://github.com/winston) to [@winston](https://github.com/winston) across entire codebase ([940a45e](https://github.com/beyondnetcode/evolith_arch32/commit/940a45e2409425462ecbcadd213d567872ea4f77))
* restore gap statuses after merge conflict ([742be2d](https://github.com/beyondnetcode/evolith_arch32/commit/742be2df2cabfd47cc01e7f49ebb3f29ae1f8bb5))
* restore global documentation and tracking gates ([95159a9](https://github.com/beyondnetcode/evolith_arch32/commit/95159a9465c3ac18b090ec2c319c7b3b040a9fb3))
* restore GT-267 workspace cache baseline ([96dc111](https://github.com/beyondnetcode/evolith_arch32/commit/96dc111b4d8c152aea428bac84f80ae73ab6833a))
* **sdk-client:** initProject URL /projects/init → /projects/initialize (always 404) ([ed51556](https://github.com/beyondnetcode/evolith_arch32/commit/ed51556f9cde43efcfec8e231b86e5fda1fd6239))
* **sdk-client:** ProposeAdvanceRequest missing currentPhase field (broke propose-advance) ([ed51556](https://github.com/beyondnetcode/evolith_arch32/commit/ed51556f9cde43efcfec8e231b86e5fda1fd6239))
* **sdlc:** Phase 1+2 code corrections — artifact paths, blocking criteria, bounded context map ([0e7d141](https://github.com/beyondnetcode/evolith_arch32/commit/0e7d14189d5404f1421f185c5ad97f6e0d85927c))
* **sdlc:** Phase 4 code + docs — artifact mappings, blocking criteria, quality thresholds ([1e2a063](https://github.com/beyondnetcode/evolith_arch32/commit/1e2a0638833030d1d763158c687125cfd697f63a))
* secure GT-272 OPA sidecar bundles ([e26aa2e](https://github.com/beyondnetcode/evolith_arch32/commit/e26aa2eb8da9d6ed800344aa3d8c8a5a09093339))
* **security:** GT-251 command injection fix, GT-253 trivy-action pinning, GT-250 evidence backfill ([bbd2e51](https://github.com/beyondnetcode/evolith_arch32/commit/bbd2e5173178f3422404ad09148625826c7d3d8a))
* **security:** GT-254 path traversal protection in MCP resource resolution ([6d39274](https://github.com/beyondnetcode/evolith_arch32/commit/6d39274101286b3ecdaf8fc6e779c9096a6f2aee))
* **security:** GT-255 add CSP/security headers to MCP HTTP transport ([46354c0](https://github.com/beyondnetcode/evolith_arch32/commit/46354c00f9dc9ae30c432e68e1e0c452d9f04c0e))
* **security:** GT-313 part 1 — externalize GH_TOKEN; stop reading plaintext .env ([06a55da](https://github.com/beyondnetcode/evolith_arch32/commit/06a55dafc266e0a0d24aa509c2d65ef1646a4bf2))
* **security:** GT-348/349 — remove file-system-race (TOCTOU) in abac-evaluator ([8feb045](https://github.com/beyondnetcode/evolith_arch32/commit/8feb04500b22065793adbfe62765d2a881681b0a))
* **security:** resolve 72 code scanning alerts — unused imports, variables, and path sanitization ([1ecbd91](https://github.com/beyondnetcode/evolith_arch32/commit/1ecbd9159b73a4ba9f85c8d7c767b10a94dce648))
* **security:** resolve code-scanning findings — 2 ReDoS, 2 dep CVEs, 2 unused ([31abf29](https://github.com/beyondnetcode/evolith_arch32/commit/31abf29f682023367a87b4ad7b62ace19fa2ae82))
* **security:** resolve CodeQL code-scanning alerts ([9ff7e09](https://github.com/beyondnetcode/evolith_arch32/commit/9ff7e09eb5702079ec7b2826b9c1beaef433af53))
* **smart-cli:** GT-346 — run scaffolding providers shell-free (executeFile) + fix latent GT-351 regression ([d34bc3a](https://github.com/beyondnetcode/evolith_arch32/commit/d34bc3a5549238814d89aeb586b4de889b624c57))
* sync progress counters after gap-track sync hook ([825de9c](https://github.com/beyondnetcode/evolith_arch32/commit/825de9c5b6205fd789d3b3de802638c1c07c2fa2))
* **tracing:** SIGTERM only shuts down OTel SDK when it was actually started (avoids crash) ([ed51556](https://github.com/beyondnetcode/evolith_arch32/commit/ed51556f9cde43efcfec8e231b86e5fda1fd6239))
* **tracking:** demote 14 gaps to PENDING per catalog checkbox state ([c25270b](https://github.com/beyondnetcode/evolith_arch32/commit/c25270b0b3c22c955470f10360c1fcc901300b06))
* **tracking:** revert GT-330 to IN-PROGRESS — premature closure on flawed E2E evidence ([93ae64e](https://github.com/beyondnetcode/evolith_arch32/commit/93ae64eb5a66cfdb75afb2aac9b2254e2b82dc5a))
* update Last Updated date in gap tracking to 2026-06-23 ([4b54c3c](https://github.com/beyondnetcode/evolith_arch32/commit/4b54c3c7a64275c312a84824f275e731a9997802))
* update maturity reconciliation with new gap totals (282→311) ([637f36e](https://github.com/beyondnetcode/evolith_arch32/commit/637f36eb865f0938514fff14cbb9d2db66e4524c))
* use /dev/tty for TTY detection so prompts work with git commit -m ([3bf4c88](https://github.com/beyondnetcode/evolith_arch32/commit/3bf4c885ff3adc4e70b9c077b3a436dcaddcc37b))


### Performance Improvements

* **docker:** eliminate build context bloat + smaller dist ([155d87b](https://github.com/beyondnetcode/evolith_arch32/commit/155d87b85b772a6c560fad3ecbdc8613900616ea))
* **docker:** faster builds — npm ci + drop reference/ from image ([32ef2b9](https://github.com/beyondnetcode/evolith_arch32/commit/32ef2b91e2f91ce42618f1838c317b55a61e9974))
* **mcp-server:** GT-348 — cache compiled ABAC OPA policy instead of recompiling per dispatch ([b857b7f](https://github.com/beyondnetcode/evolith_arch32/commit/b857b7f3e28df6ec1ed7850a2c92bf9b60eedd3d))
* **runtime:** disable Swagger in production + remove lockfile from image ([3824a5e](https://github.com/beyondnetcode/evolith_arch32/commit/3824a5e8c9818f1d429635ec7377f536455f3056))

## [1.1.0](https://github.com/beyondnetcode/evolith_arch32/compare/v1.0.0...v1.1.0) (2026-06-16)


### Features

* **arch:** migrate gateway reference from Kong to Traefik (GT-110) ([d7bde77](https://github.com/beyondnetcode/evolith_arch32/commit/d7bde778c7b72338df2c37392c859fd24e5647ed))
* **CLI:** GT-100 API browser + GT-101 auto-update ([e3792aa](https://github.com/beyondnetcode/evolith_arch32/commit/e3792aa01c5a71d7864703b0430ecf3ccaa0a09a))
* **CLI:** GT-102 Real-time progress/streaming ([b4c2dcc](https://github.com/beyondnetcode/evolith_arch32/commit/b4c2dcc95a6f00de53782546ae51ea975a03fce7))
* **CLI:** GT-104 Package manager distribution ([4084db5](https://github.com/beyondnetcode/evolith_arch32/commit/4084db5e61f5f54e691de61c1ba8a169c0291663))
* **CLI:** GT-107 Interactive wizards ([973013a](https://github.com/beyondnetcode/evolith_arch32/commit/973013ab210ac2ab6631601caf839ca966706e54))
* **CLI:** GT-114 Human-in-the-Loop for Mutative MCP Tools ([9430857](https://github.com/beyondnetcode/evolith_arch32/commit/94308575101b1ecd1bd571026003d9b1b276a7e7))
* **CLI:** GT-115 Auto-fix of Architectural Failures via MCP Tools ([a5bc7f9](https://github.com/beyondnetcode/evolith_arch32/commit/a5bc7f9c7164915a8d375c7186b38ee390e5ef6b))
* **cli:** implement dynamic plugin and extension system (GT-98) ([4d71fd3](https://github.com/beyondnetcode/evolith_arch32/commit/4d71fd310b116f1c5dd2cf023e856bfc65b8ca79))
* **cli:** implement GT-108 fixtures command with reproducible test data ([0304f6b](https://github.com/beyondnetcode/evolith_arch32/commit/0304f6b3daa638f5374835b0166268e8e8580289))
* **cli:** resolve GT-103 nested CLI subcommands and update gap tracking evidence ([2c45e89](https://github.com/beyondnetcode/evolith_arch32/commit/2c45e89340539adf0bc83180a2f50c04144fe779))
* **core-domain:** fix tests and dependency injection after core-domain extraction (GT-113) ([7629caa](https://github.com/beyondnetcode/evolith_arch32/commit/7629caa0352a2d661f4394e9f216802eaa20a8b0))
* **GAP-003:** Close - Coverage thresholds met (80.41%/67.35%/79.92%/81.17%) ([5d68902](https://github.com/beyondnetcode/evolith_arch32/commit/5d689023dc24d6c149973b162f7c82c98e8a2b95))
* **GAP-006:** Close - Document auto-fix in architecture ([6e4d2b9](https://github.com/beyondnetcode/evolith_arch32/commit/6e4d2b98baa0804b2116ed2ec9040fb4f0505ca8))
* **GAP-008:** Close - Complete tool design principles ([43a822c](https://github.com/beyondnetcode/evolith_arch32/commit/43a822c526a0fc1d31e8ccfc3e22a93a286db2e3))
* **GAP-009:** Close - Complete MCP security guidelines ([30d80a0](https://github.com/beyondnetcode/evolith_arch32/commit/30d80a01cf57017ce18db584054137222f93b640))
* **GAP-010:** Close - Audit BFF documentation coherence ([4ab6677](https://github.com/beyondnetcode/evolith_arch32/commit/4ab66772c0ba94f1b5b53d1d00e4db66181f5876))
* **governance:** implement bidirectional gap tracking sync with GitHub Projects ([2ae96e9](https://github.com/beyondnetcode/evolith_arch32/commit/2ae96e9ba47009d258baaa8b98828b92e7aeb46b))
* **governance:** map gap complexity to github project size field ([e092820](https://github.com/beyondnetcode/evolith_arch32/commit/e092820934025d4a07abbc492ff8be5077a602ed))
* **infra:** introduce helm charts, opa bundle architecture, and dual-engine governance rules ([0ed5752](https://github.com/beyondnetcode/evolith_arch32/commit/0ed5752c3cd631a8bddd993b789bb097d3b0585f))
* **mcp:** implement human-in-the-loop mutative tools confirmation gating (GT-114) ([570520d](https://github.com/beyondnetcode/evolith_arch32/commit/570520d6ef3959bd81e50e478dc2665bd7002655))
* **OPP-001:** Close - Implement auto-fix domain strategies (6 strategies) ([f456fda](https://github.com/beyondnetcode/evolith_arch32/commit/f456fda5c56420747d03e4894383336199ad53d6))
* **OPP-003, OPP-009:** Close - Test UX improvements ([b5b1b05](https://github.com/beyondnetcode/evolith_arch32/commit/b5b1b059acaf62ac89da2f4cf28bb01eb00bae73))
* **OPP-006, OPP-007, OPP-008:** Close - Complete remaining opportunities ([b39a0bf](https://github.com/beyondnetcode/evolith_arch32/commit/b39a0bf38e16fe9d21604bfca689e54b1aece1f4))
* **OPP-010:** Close - Add confirmation timeout config ([49d59f2](https://github.com/beyondnetcode/evolith_arch32/commit/49d59f2b85ce4d49ebcb728d26c7a173f5d39da7))
* **workflow:** data-driven workflow definitions with IWorkflowDefinition port (GT-85) ([65a2195](https://github.com/beyondnetcode/evolith_arch32/commit/65a219589abc0b071e48b75d74a76d3cb8ba8ca4))


### Bug Fixes

* **adr:** correct ADR-0036 reference in 0077 ([928bd43](https://github.com/beyondnetcode/evolith_arch32/commit/928bd43f9fa310105f0db565bab9acb2e6ba9c4a))
* allow CHANGELOG.md in root optimization rules ([d7ac95d](https://github.com/beyondnetcode/evolith_arch32/commit/d7ac95d219bc0ac965999469266905ec726ae446))
* **GAP-001:** Fix 21 failing CLI tests ([50ab8b2](https://github.com/beyondnetcode/evolith_arch32/commit/50ab8b246ffa4b4526541aaef97fe9cf076e79fa))
* **GAP-003:** Improve test coverage (74.5% → 76.87%) ([bc30e20](https://github.com/beyondnetcode/evolith_arch32/commit/bc30e204df9031f5ed8d2869a19000866600b517))
* **GAP-007:** Remove emoji from documentation ([13df2f8](https://github.com/beyondnetcode/evolith_arch32/commit/13df2f821d8f4372e36babd24d311adcac31c57f))
* **GAP-011:** Close - Fix WizardService goBack navigation drift ([6cb7f28](https://github.com/beyondnetcode/evolith_arch32/commit/6cb7f28b33291a9dd705930f652fa9737aa02ba1))
* **gap:** correct GT-108 closure commit SHA to 0304f6b ([1c86749](https://github.com/beyondnetcode/evolith_arch32/commit/1c867495aa6b970d5915c964981a5f682a77de12))
* **gap:** correct GT-82 closure commit SHA to e7f4490 ([686bb2f](https://github.com/beyondnetcode/evolith_arch32/commit/686bb2fc416897379f7d90300ccc3196c212ac1d))
* **harness:** tally In Progress status correctly during gap sync ([b151e34](https://github.com/beyondnetcode/evolith_arch32/commit/b151e344ffc9cac8fcd3ce0642e25c01ebe63785))

## 1.0.0 (2026-06-15)


### Features

* add annotated master-view highlighting Evolith Tracker ([1baaf6e](https://github.com/beyondnetcode/evolith_arch32/commit/1baaf6e382733741fe277e5ec332f4d8ecef3e30))
* Add complete kit generation script for Evolith SDLC with PowerPoint and Excel outputs ([b1cc5b0](https://github.com/beyondnetcode/evolith_arch32/commit/b1cc5b0bc6b2f0eaa766fc9b19f595794d487e25))
* add Evolith Core gap analysis against product vision ([d5bd60a](https://github.com/beyondnetcode/evolith_arch32/commit/d5bd60ad7eae0949ca1f3de48ed858cd4a8b3370))
* add repository optimization rule ([cdb8ad6](https://github.com/beyondnetcode/evolith_arch32/commit/cdb8ad6292bbf3fc69da6fe31b0e85f285f3526f))
* **adrs:** add ADR-0069 .NET gRPC Service Setup & Protobuf Contracts ([f033270](https://github.com/beyondnetcode/evolith_arch32/commit/f033270c9f9beffd9bd0be420bee01dde9b7c29d))
* **adrs:** migrate 13 satellite ADRs from UMS + dependency-pinning ruleset ([9f77a77](https://github.com/beyondnetcode/evolith_arch32/commit/9f77a7786125c4d96aabef8eb5354620e938617b))
* **architecture:** enforce Data Mapper and DDD boundaries (F1-R12) non-blocking ([b74754f](https://github.com/beyondnetcode/evolith_arch32/commit/b74754f2686400ed3f88012b42fdd6917ed76c78))
* automate maturity and contract conformance ([154aadf](https://github.com/beyondnetcode/evolith_arch32/commit/154aadff6c222039786ab75007f5e5aaa50df246))
* automated inventories and tracking validation (GT-35) ([0fe0696](https://github.com/beyondnetcode/evolith_arch32/commit/0fe0696229f7fbe22669a8f1de6a6b748673f90f))
* **ci:** close G-27 — add evolith-validate composite action for satellite repos ([8ae29d1](https://github.com/beyondnetcode/evolith_arch32/commit/8ae29d1c9f0512d715fe912c9e570ac60e253ec6))
* **cli:** add boilerplate commands (agents, validate, docs, upgrade) ([3a787e7](https://github.com/beyondnetcode/evolith_arch32/commit/3a787e764f7320b9989a4ff07209807533adfd72))
* **cli:** add daemon, watcher, and mcp server for IDE integration ([ef5e228](https://github.com/beyondnetcode/evolith_arch32/commit/ef5e228c5ebeeb3eafe5304b9df9c3d10aefddac))
* **cli:** add evolutionary phase routing and selective SDLC domain generation ([5daa68b](https://github.com/beyondnetcode/evolith_arch32/commit/5daa68b86030b98ac5c7f6b42fbafdea3d9e3f47))
* **cli:** add extensible scaffolding command via strategy pattern and fix missing shebang ([06a1d33](https://github.com/beyondnetcode/evolith_arch32/commit/06a1d33a9b422a842697f4f45945a3bd776fb522))
* **cli:** add HTTP transport support for MCP server with API key auth ([b97eecc](https://github.com/beyondnetcode/evolith_arch32/commit/b97eecc6a88e58d836bbdb8333137271ed709315))
* **cli:** add sdlc ddd and handoff command mocks ([e40260f](https://github.com/beyondnetcode/evolith_arch32/commit/e40260f46c040df7cb034b29860fc498debd2698))
* **cli:** add webhook outbound notification on gate evaluate ([b544411](https://github.com/beyondnetcode/evolith_arch32/commit/b544411e0b9259dddecf614bbb97638e7cb72c4a))
* **cli:** add yaml configuration management and update app module ([bbb4390](https://github.com/beyondnetcode/evolith_arch32/commit/bbb4390701f68cefe4164ffe41fefcab4be97a5f))
* **cli:** complete GT-54 strict hexagonal boundary enforcement ([5c57686](https://github.com/beyondnetcode/evolith_arch32/commit/5c576867419b18096f39f58391e92cd69727e451))
* **cli:** deepen validation for Phase 4 and Phase 5 gates ([d2c0a3d](https://github.com/beyondnetcode/evolith_arch32/commit/d2c0a3d065cb30dee472efddf14697b0c76a07db))
* **cli:** enforce hexagonal layer boundaries with eslint-plugin-boundaries ([2764dbc](https://github.com/beyondnetcode/evolith_arch32/commit/2764dbce4faa14249902292a52c71bd954209706))
* **cli:** gate evaluate command emitting ADR-0073 envelope — close GT-03 ([b151e2f](https://github.com/beyondnetcode/evolith_arch32/commit/b151e2fe8ca48c52c958a56f023709b4fb86dc66))
* **cli:** GT-12 implement --dry-run for scaffold and adr commands ([8c58a04](https://github.com/beyondnetcode/evolith_arch32/commit/8c58a04b2eb2c800edc6c3418d736bb6f00e3fa3))
* **cli:** GT-14 add outbound webhook for gate evaluations ([05f2fef](https://github.com/beyondnetcode/evolith_arch32/commit/05f2fef1ba7563be60147581a1e0fd46c074b326))
* **cli:** implement complete CLI with MCP integration and governance tools ([2fc57f8](https://github.com/beyondnetcode/evolith_arch32/commit/2fc57f87099d6dd5b934de340678cfd63015551f))
* **cli:** implement evolith-phase-advance autonomous runner (GT-13) ([1ab485e](https://github.com/beyondnetcode/evolith_arch32/commit/1ab485e6f26c79dda01d1db69c3b7087e7820438))
* **cli:** implement F1/F2/F3 architecture validation (G-01) ([876ddd0](https://github.com/beyondnetcode/evolith_arch32/commit/876ddd09daf642000d667fbd200dfd40395234d3))
* **cli:** implement file manager and template sync services ([1292be3](https://github.com/beyondnetcode/evolith_arch32/commit/1292be3f3daa82c5402c273b7bae5bf80645a8af))
* **cli:** Phase 1 - Shell autocomplete, command history, table/yaml output ([719c45b](https://github.com/beyondnetcode/evolith_arch32/commit/719c45b4288d4f4845c90093d6955bd2678b0e54))
* **cli:** prompt user dynamically for api, host, and remote app names ([561dafe](https://github.com/beyondnetcode/evolith_arch32/commit/561dafe3a7621a17b540cae5d808aedc872fee27))
* close GT-28, restore CLI build, test, and smoke baseline ([ac4da78](https://github.com/beyondnetcode/evolith_arch32/commit/ac4da789e298d58cef73ad0950e34e6be7a966dd))
* close GT-29, implement native and OPA policy-engine parity ([769651c](https://github.com/beyondnetcode/evolith_arch32/commit/769651c962c458252883f9b506bf0eaec7a11c15))
* Complete remaining gaps - G-10, G-11, G-13, G-14, G-15 DONE; G-17/G-18 IN_PROGRESS; G-02/G-05/G-06 DEFERRED ([8d79e8a](https://github.com/beyondnetcode/evolith_arch32/commit/8d79e8a62d33325d76fe8a7726354da79b06031c))
* **core-api,core-domain:** REST API with clean DI and domain package exports ([2453f9a](https://github.com/beyondnetcode/evolith_arch32/commit/2453f9a25e7c87abc70ee655a138a263dc3c03e6))
* **core:** add declarative rule evaluation engine + real schema validation ([b13a204](https://github.com/beyondnetcode/evolith_arch32/commit/b13a2040fd4c401fb58b64199b3e23dd71bf5ae7))
* **core:** Enforce strict DI boundaries and Hexagonal Architecture ([32db0a4](https://github.com/beyondnetcode/evolith_arch32/commit/32db0a47721c54c3c0db15b8427b992c601de295))
* **core:** implement MCP SDK Streamable HTTP transport (GT-05) ([7415f90](https://github.com/beyondnetcode/evolith_arch32/commit/7415f90875a4a8399bf551cf67ab07969c132bf1))
* **core:** Remove DIContainer and enforce constructor injection ([440b514](https://github.com/beyondnetcode/evolith_arch32/commit/440b514f0922e8e669808937dbcc7e1821ac2d1f))
* **domain:** GateEvidence and output-envelope contract types — close GT-02 ([8b4f673](https://github.com/beyondnetcode/evolith_arch32/commit/8b4f673b660049c075fa08920946389f7025601b))
* Evolith Core governance infrastructure — rulesets, schemas, ADR-encoded rules, and impact analysis agent ([#17](https://github.com/beyondnetcode/evolith_arch32/issues/17)) ([2a5aced](https://github.com/beyondnetcode/evolith_arch32/commit/2a5aced431134571bbedb9acfa74770e5961740c))
* Fix tests and finalize dual-engine abstraction with NativeEvaluator ([ac1d6b4](https://github.com/beyondnetcode/evolith_arch32/commit/ac1d6b4acbfc26a1507718d99b775eb88a7f839b))
* **gap-analysis:** mark G-03 Phase Gate transitions as DONE ([a8345be](https://github.com/beyondnetcode/evolith_arch32/commit/a8345be2a44e577119c280805071e817b2692a1a))
* **gap-analysis:** mark G-04 Architecture Drift detection as DONE ([19a5d47](https://github.com/beyondnetcode/evolith_arch32/commit/19a5d4798ecb2767f89223fc63cb343a49825e7f))
* **gap-analysis:** mark G-07 agents install command as DONE ([dd8b067](https://github.com/beyondnetcode/evolith_arch32/commit/dd8b0673d3c7c1eca8607f924dd3610142424a58))
* **gap-analysis:** mark G-08 satellite upgrade path as DONE ([698282a](https://github.com/beyondnetcode/evolith_arch32/commit/698282a13c7de52229ef206fa2bbac974d7116ec))
* **gap-analysis:** mark G-09 architecture rules validation as DONE ([da40ef4](https://github.com/beyondnetcode/evolith_arch32/commit/da40ef4f95d600845d771c14b2cf6f3b77802086))
* **gaps:** close GT-59 — add Helmet, CORS, and Rate Limiting to Core API ([cbc8b59](https://github.com/beyondnetcode/evolith_arch32/commit/cbc8b594aa14021ad03554b9251699a27d05f265))
* **gaps:** close GT-60 — add class-validator DTOs and global ValidationPipe ([8305332](https://github.com/beyondnetcode/evolith_arch32/commit/8305332902e05ae13bbda573d308f723b4d5022a))
* **gaps:** close GT-61 — implement RFC 9457 Problem Details error responses ([72599da](https://github.com/beyondnetcode/evolith_arch32/commit/72599da1eb1be72aba5628446afb374b2dcd6963))
* **gaps:** close GT-62 — add API Key authentication with Passport ([bbff11f](https://github.com/beyondnetcode/evolith_arch32/commit/bbff11fbbaab79b4aa5b0d3e304fddec18b93fc2))
* **gaps:** close GT-63 — add security audit logging interceptor and throttler logging ([9aa78c6](https://github.com/beyondnetcode/evolith_arch32/commit/9aa78c65b137f3ec237bc7ae93fc7497e4ce3e30))
* **gaps:** close GT-64 — add Pino structured logging and Correlation ID middleware ([9293ef3](https://github.com/beyondnetcode/evolith_arch32/commit/9293ef3bbd2ebceb9a5c8017762dbbbf194b052f))
* **gaps:** close GT-65 — add Prometheus metrics and liveness/readiness probes ([3418a1d](https://github.com/beyondnetcode/evolith_arch32/commit/3418a1d81ff41f72839ed5dafa5f25f0e4bc7d86))
* **gaps:** close GT-66 — add OpenTelemetry distributed tracing ([535959b](https://github.com/beyondnetcode/evolith_arch32/commit/535959b723729b02a4c2d33696823b138b62b2a9))
* **gaps:** close GT-67 — add OpenAPI 3.1 specification with Swagger UI ([b006a16](https://github.com/beyondnetcode/evolith_arch32/commit/b006a16ed0a52825a6f730ce86eff6564400eff8))
* **gaps:** close GT-68 — enable API versioning with /api/v1/ prefix ([d705167](https://github.com/beyondnetcode/evolith_arch32/commit/d7051677dad90074fc4f43752ebdd4c3ff75e2e5))
* **gaps:** close GT-69 — apply Richardson Level 2 HTTP codes and exception filter ([1f1b023](https://github.com/beyondnetcode/evolith_arch32/commit/1f1b0236752f2ceeb4be1f18f284077e4f219122))
* **gaps:** close GT-70 — add graceful shutdown and OS signal handling ([bf7d5bd](https://github.com/beyondnetcode/evolith_arch32/commit/bf7d5bd53454978f3e5b5b920a6153978b0a9d73))
* **gaps:** close GT-71 — add Circuit Breaker with opossum ([ec0a54c](https://github.com/beyondnetcode/evolith_arch32/commit/ec0a54c98a4e035161821b31feef93d812e19c7d))
* **gaps:** close GT-72 — eliminate [@ts-nocheck](https://github.com/ts-nocheck) from core-domain, enable strict mode ([98b4ba8](https://github.com/beyondnetcode/evolith_arch32/commit/98b4ba8e592869d0ecef37a8ed50b35ad62084d8))
* **gaps:** close GT-73 — establish Core API test pyramid with 89.5% coverage ([ea6ab21](https://github.com/beyondnetcode/evolith_arch32/commit/ea6ab21deee84f342499dc5d6bea2a5015a4b072))
* **gaps:** close GT-74 — add ConfigModule with Zod env validation ([3222193](https://github.com/beyondnetcode/evolith_arch32/commit/3222193fbe62d1be0506291630f255935f8ae173))
* **gaps:** close GT-75 — create shared @evolith/infra-providers package ([9ef03bf](https://github.com/beyondnetcode/evolith_arch32/commit/9ef03bf2ef4a843c863296a65a71448b6c62c25c))
* **gaps:** close GT-76 — expose PhaseTransitionUseCase via PhasesController ([47032b7](https://github.com/beyondnetcode/evolith_arch32/commit/47032b78259691b25aa41a114f17e4259153c432))
* **gaps:** close GT-77 — extract CoreDomainModule from AppModule ([443358c](https://github.com/beyondnetcode/evolith_arch32/commit/443358cdebc62cc60988eb2f89f57a92ffcfa2ea))
* **gaps:** close GT-78 — remove debug scripts from repo root ([3e86014](https://github.com/beyondnetcode/evolith_arch32/commit/3e86014dcf0ebaeebb24787d2730fa4634e22a49))
* **governance:** enforce semantic gap closure ([f3c8520](https://github.com/beyondnetcode/evolith_arch32/commit/f3c85208bb41d49c7b6f4d97284f95551482c615))
* **governance:** implement strict ruleset schema validation and fix GT-19 ([bb95a4e](https://github.com/beyondnetcode/evolith_arch32/commit/bb95a4e8899de5cc38dbecf07af8f1664aa379db))
* **governance:** integrate Unimar best practices, AI flow, and INH-06 rule ([ee58ceb](https://github.com/beyondnetcode/evolith_arch32/commit/ee58ceb58acce37f77ef7121de62d24978a0b141))
* harden MCP conformance and Core boundary ([b07460d](https://github.com/beyondnetcode/evolith_arch32/commit/b07460d5eb68b87e47c1ee0c700a2750338ba978))
* harden release pipeline determinism (GT-44) ([26f6a18](https://github.com/beyondnetcode/evolith_arch32/commit/26f6a1809b6258880173a934357d53beb37fcb7b))
* **harness:** add mandatory impact analysis & synchronization agent ([a3a3a59](https://github.com/beyondnetcode/evolith_arch32/commit/a3a3a59e287d6170ed915a481b1548e2aa8c146d))
* improve README navigation menu with visual hierarchy ([65d5915](https://github.com/beyondnetcode/evolith_arch32/commit/65d5915c00176c29b96982c93858304690e7b20a))
* **mcp:** expose evolith-gate-evaluate tool ([acbd2a8](https://github.com/beyondnetcode/evolith_arch32/commit/acbd2a8ed792c89fb1f882c2d211c39419a1a51b))
* **mcp:** implement full MCP validation tools and resources (GT-57) ([c73c209](https://github.com/beyondnetcode/evolith_arch32/commit/c73c209228dc18beeb296837eda5b1e70df4667d))
* **mcp:** implement MCP server protocol directly (G-12) ([580144a](https://github.com/beyondnetcode/evolith_arch32/commit/580144a15012da0e303926179812cb1ceade71e0))
* **metrics:** implement real DORA metrics in gate-status (P2-B) ([19b5e45](https://github.com/beyondnetcode/evolith_arch32/commit/19b5e4526d7b9d347318b25a96768d01279790d2))
* **P1-A:** wire E2E tests into npm test — all 109 E2E tests green ([5f71776](https://github.com/beyondnetcode/evolith_arch32/commit/5f717765195d534c5b49e8c9c57cb32a8de81ffe))
* **P2-A:** implement generate-domain — Mermaid classDiagram → Hexagonal scaffold ([3f01117](https://github.com/beyondnetcode/evolith_arch32/commit/3f0111789a74c29c32f5e5460c6845ddc4acad78))
* **P3-C:** replace throw in scaffoldByRuntime with generic fallback; add spec ([a17d322](https://github.com/beyondnetcode/evolith_arch32/commit/a17d3224d5efbae065e8331154ebb7e1e3484550))
* **P3-D:** framework-aware NxWorkspaceStrategy + Vue support ([1f3201c](https://github.com/beyondnetcode/evolith_arch32/commit/1f3201c488617ccd6a6003252c202eebd2318bb3))
* reconcile maturity with runtime evidence ([e4fa0e3](https://github.com/beyondnetcode/evolith_arch32/commit/e4fa0e3c0c31fd70f4b8ad29f534dc2b4e1fdfe8))
* **rulesets:** add machine-readable governance infrastructure ([0ec3d95](https://github.com/beyondnetcode/evolith_arch32/commit/0ec3d95162085786a208c6d1314cfc417bf09898))
* **rulesets:** add P1 governance improvements ([592fb1c](https://github.com/beyondnetcode/evolith_arch32/commit/592fb1c64ca493b9ac369eb18ac1a970072e3787))
* **rulesets:** close all P0 governance gaps ([170f22e](https://github.com/beyondnetcode/evolith_arch32/commit/170f22e87e2440ed1b0c41e9b3e23f8d36b8b8de))
* **rulesets:** complete coverage — Phase 1 schemas, ADR-encoded rules, cross-cutting baseline ([e3284ce](https://github.com/beyondnetcode/evolith_arch32/commit/e3284ce5310d6a6fd296adcca4d6ff4464b63366))
* **sdk/cli:** add comprehensive architecture diagrams and data models ([6ba4198](https://github.com/beyondnetcode/evolith_arch32/commit/6ba4198f1bb575c4ef08488b47218b806f5b67b4))
* **sdk/cli:** add Smart CLI product vision and concept ([6039681](https://github.com/beyondnetcode/evolith_arch32/commit/60396819e5f66ee6f56f525c863f9ac0816e98c5))
* **sdk/cli:** trigger release for smart-cli v0.0.2-beta ([c1898b3](https://github.com/beyondnetcode/evolith_arch32/commit/c1898b31eec3b380cd77eb3971d48015f93335e4))
* **sdk:** execute GT-15 session-aware chatbox endpoint ([2104c5c](https://github.com/beyondnetcode/evolith_arch32/commit/2104c5c81e3231ef26da432a816589e70d997183))
* **sdlc:** add Phase 1 Discovery artifacts and CLI impact analysis ([c2b1a6f](https://github.com/beyondnetcode/evolith_arch32/commit/c2b1a6f51dce29090e60bf73717df3980320a75c))
* **smoke:** close G-18 — extend mcp:smoke to cover HTTP/SSE transport ([ed32dde](https://github.com/beyondnetcode/evolith_arch32/commit/ed32dde2421dfe43999bbc986c9791dd55b06b85))
* synchronize product docs from a generated surface inventory (GT-47) ([38dfc98](https://github.com/beyondnetcode/evolith_arch32/commit/38dfc985fa4f4a09e561678032b0412098f2273b))
* transform gap analysis into actionable tracking board ([cbadc4a](https://github.com/beyondnetcode/evolith_arch32/commit/cbadc4acaccd4578bf459678a8b5c87b0af4d288))
* validate Build-versus-Compose gate evidence (GT-51) ([54386a3](https://github.com/beyondnetcode/evolith_arch32/commit/54386a3485c987f6b9a09d48d369d8efc837312a))


### Bug Fixes

* add checkout step to docs-release workflow ([21aaa93](https://github.com/beyondnetcode/evolith_arch32/commit/21aaa93cf6d250e3bc2a17e69b8757076dd6025e))
* add fetch-tags to SDK CLI workflows ([ad3c92f](https://github.com/beyondnetcode/evolith_arch32/commit/ad3c92f0d0b17e97d3163548e42e87171f595a85))
* add workflow files to trigger paths so changes run action ([fe3f74a](https://github.com/beyondnetcode/evolith_arch32/commit/fe3f74ae7b6a234a0b0f0498eb817da6894767c1))
* add write permissions for release-please action ([41228be](https://github.com/beyondnetcode/evolith_arch32/commit/41228be1d6a490270b401ba6e61134d91cae0ddf))
* allow sdk directory and release-please files in root cleanliness validation ([2f18a8d](https://github.com/beyondnetcode/evolith_arch32/commit/2f18a8def61925f863211b1a4e38ecdecbcff7b4))
* authorize CLI documentation files in root ([bfc92e1](https://github.com/beyondnetcode/evolith_arch32/commit/bfc92e1dacf40c5747b4d2be785ddfb79314f831))
* **bilingual:** resolve all remaining structural mismatches in bmad-method ([641ff39](https://github.com/beyondnetcode/evolith_arch32/commit/641ff39e40ce33a9953040e28bdf36270b076ca6))
* **bilingual:** resolve all structural header mismatches ([ffc62ce](https://github.com/beyondnetcode/evolith_arch32/commit/ffc62ce398248de82846e7010773b57cdf9b8f23))
* **cli:** add legacy peer deps to prevent ERESOLVE during MFE generation ([706e0dc](https://github.com/beyondnetcode/evolith_arch32/commit/706e0dc2857ba9955932d46e8ef003228826dcca))
* **cli:** clean up TODO stubs injected by Hexagonal Scaffolder (GT-58) ([b9b638c](https://github.com/beyondnetcode/evolith_arch32/commit/b9b638c7b72a223432170922727923946c22b7a3))
* **cli:** remove broken chalk chained call in validate command ([7de2792](https://github.com/beyondnetcode/evolith_arch32/commit/7de27927fb49219f49c5189e67c69f0ddb422041))
* **cli:** resolve silent failures and mock prompts in E2E tests (GT-56) ([da470d4](https://github.com/beyondnetcode/evolith_arch32/commit/da470d460c8fc99e4322b1ec5f5980006b3b7968))
* complete Spanish translation of CLI README with bilingual parity ([07bbd04](https://github.com/beyondnetcode/evolith_arch32/commit/07bbd040a4178a7eb728d46dc1dbb1458406cabc))
* **core:** Phase 2 gate validates real ADR registry content ([fb9a07b](https://github.com/beyondnetcode/evolith_arch32/commit/fb9a07bfc7df8f2f371494d48bfe13bd8a93c03d))
* **core:** Phase 3 gate enforces real coverage threshold ([fbdf401](https://github.com/beyondnetcode/evolith_arch32/commit/fbdf40149a8821d6ab94aac0941fdf624d606b31))
* coverage-dashboard script iterable bug ([57a1810](https://github.com/beyondnetcode/evolith_arch32/commit/57a1810b2805fdb84f726ee04f79c69aa34408af))
* disable invalid ci.yml workflow that references non-existent src/ ([f50030c](https://github.com/beyondnetcode/evolith_arch32/commit/f50030cdcc15208b086219e42f510c4f61921d9f))
* **docs:** Spanish docs now link Spanish counterparts; surface monitoring docs in README ([1eb3051](https://github.com/beyondnetcode/evolith_arch32/commit/1eb3051f5683d1e1f08d22b965fdce756d1a944b))
* fetch tags in CI for git tag verification ([abcb05c](https://github.com/beyondnetcode/evolith_arch32/commit/abcb05c3f03704860904178521f6b359b11f4f58))
* **gaps:** correct GT-61 closure commit hash ([5406fb7](https://github.com/beyondnetcode/evolith_arch32/commit/5406fb7812761fe2729d7dc1b1bc98cce1696d43))
* **gaps:** correct GT-63 closure commit hash ([e462f12](https://github.com/beyondnetcode/evolith_arch32/commit/e462f120f89fda21cbc9a361a7a74a71448d8f7f))
* **gaps:** correct GT-65 closure commit hash ([8d8ef06](https://github.com/beyondnetcode/evolith_arch32/commit/8d8ef06ac5b58d90b755a21ccb9d56bc146dea92))
* **gaps:** correct GT-66 closure commit hash ([98d925c](https://github.com/beyondnetcode/evolith_arch32/commit/98d925c7ce4c20bba291397575ef5e3236dcb2e7))
* **gaps:** correct GT-67 closure commit hash ([49b0fe1](https://github.com/beyondnetcode/evolith_arch32/commit/49b0fe1b5a23a0c9d2a9ce96fd73fe5ff9f62a8a))
* **gaps:** correct GT-68 closure commit hash ([3e917ed](https://github.com/beyondnetcode/evolith_arch32/commit/3e917ed2e012a649c846f6550a03714091bbc2bc))
* **gaps:** correct GT-69 closure commit hash ([b0eca10](https://github.com/beyondnetcode/evolith_arch32/commit/b0eca105645b88300a1116b0343fa921342053aa))
* **gaps:** correct GT-71 closure commit hash ([5139a3f](https://github.com/beyondnetcode/evolith_arch32/commit/5139a3ff022ccf453adcd1e686fac15f862c2edb))
* **gaps:** correct GT-75 closure commit hash ([7a37c45](https://github.com/beyondnetcode/evolith_arch32/commit/7a37c450f69e9c9e3f48df13b7e42c173dc8445e))
* **gaps:** correct GT-76 closure commit hash ([8008df1](https://github.com/beyondnetcode/evolith_arch32/commit/8008df11b425b6693e85d5856bd3f25d12d4626b))
* gracefully skip documentation release when no version is detected ([bd4fb73](https://github.com/beyondnetcode/evolith_arch32/commit/bd4fb73f3a868e9512d741f978e14ea0b4a30f77))
* initialize cli documentation and settings for release ([6c9635d](https://github.com/beyondnetcode/evolith_arch32/commit/6c9635df7b54e8e13475543808f7a3993d2b027a))
* **jest:** remove --forceExit; silence console noise in specs ([14b3d7f](https://github.com/beyondnetcode/evolith_arch32/commit/14b3d7fdce139610370ad0a8f13b5e5584804caa))
* **mcp-server:** harden outer-catch + lifecycle + dead-code removal ([95115a8](https://github.com/beyondnetcode/evolith_arch32/commit/95115a8ed147215ddae163667f8d0b40ef038fc4))
* only publish npm when version bumped ([c3fb0ef](https://github.com/beyondnetcode/evolith_arch32/commit/c3fb0ef7030843f0a69b1b00bb5e259a998e441c))
* **P1-C:** mark generate-domain as [alpha] — fixes false documentation ([826cc73](https://github.com/beyondnetcode/evolith_arch32/commit/826cc735175c295a5643329c301ecb79c1f44edf))
* **P4-A:** install missing wrappy and once deps — restore test:cov ([023bc59](https://github.com/beyondnetcode/evolith_arch32/commit/023bc59fd64ab9633c994b22659d879a134b6333))
* pass --no-sandbox to mermaid-cli for github actions compatibility ([39e9f2a](https://github.com/beyondnetcode/evolith_arch32/commit/39e9f2ae6775de299f14e5741f813d5c01f24a59))
* push Docker image to beyondnetperu namespace ([421f2f2](https://github.com/beyondnetcode/evolith_arch32/commit/421f2f202352a56b9bce4bd0623c6a8a92b5eaf9))
* remove emojis, fix mojibake and resolve structural mismatch ([ce2b2fa](https://github.com/beyondnetcode/evolith_arch32/commit/ce2b2fa828024bd7789cc8cb6ebc67e1bd31b5b5))
* remove invalid yaml backtick in coverage workflow ([81d51df](https://github.com/beyondnetcode/evolith_arch32/commit/81d51dfd407824a9c10ab98f76c300d2960ecfce))
* remove npm cache and npm ci from docs workflows since there is no root package.json ([41e8da0](https://github.com/beyondnetcode/evolith_arch32/commit/41e8da0d1a59397929be0521c1399616a75ce2ad))
* remove npm cache due to path resolution issue ([10d5a64](https://github.com/beyondnetcode/evolith_arch32/commit/10d5a64f725ac2ab7c3b8ca0756c9dd3897ffb6c))
* remove npm cache to avoid path resolution issues ([376f9d7](https://github.com/beyondnetcode/evolith_arch32/commit/376f9d75304d198a6b551f09a005394f5234c5f7))
* remove slashes from release-please output names in workflow ([cba83f8](https://github.com/beyondnetcode/evolith_arch32/commit/cba83f82438d18412c8830e18e55b95fd7d13c8e))
* replace all emoji symbols with ASCII in CLI-BACKLOG ([b70803f](https://github.com/beyondnetcode/evolith_arch32/commit/b70803f48fa5910671dd25fe87fed143178f9acb))
* replace emoji symbols with ASCII in CLI-BACKLOG ([6500971](https://github.com/beyondnetcode/evolith_arch32/commit/6500971191629f3c9c6fbf533c1767649cb1d85c))
* resolve npm metadata and link resolution ([2d51119](https://github.com/beyondnetcode/evolith_arch32/commit/2d51119f6e8d145a23f14ddce590db995cac5846))
* resolve typescript compilation errors in cli build for release ([c147aa4](https://github.com/beyondnetcode/evolith_arch32/commit/c147aa41d1b936ae15ea7617ece608e85b35a9ba))
* **sdk/cli:** fix relative links in ARCHITECTURE.es.md ([f5ae2aa](https://github.com/beyondnetcode/evolith_arch32/commit/f5ae2aa149d45824873dde87f712c89478de67a7))
* **sdk/cli:** fix release-please config and manifest ([52ce4af](https://github.com/beyondnetcode/evolith_arch32/commit/52ce4afa67021321bc88d8c1a4b5e3ee21e9eda7))
* simplify CI/CD, remove cache, fix emojis ([18bd9df](https://github.com/beyondnetcode/evolith_arch32/commit/18bd9dfbba538b4f5261fd6ac44a54b869eb493d))
* sync bilingual CHANGELOG structure - add missing 1.0.3 header to ES version ([e8ac5f0](https://github.com/beyondnetcode/evolith_arch32/commit/e8ac5f00d72770df988f9b7aa6685faa2626744c))
* trigger github action release for sdk cli ([88c197a](https://github.com/beyondnetcode/evolith_arch32/commit/88c197a2514d5b991f3ff6686cbc9b77386b4aaf))
* update release-please to v4 manifest approach ([26d0525](https://github.com/beyondnetcode/evolith_arch32/commit/26d0525c22fdae8504026c58b748218cfdca6f89))
* upgrade pkg to latest version for Node 20 support in SDK CLI release ([71f3ec9](https://github.com/beyondnetcode/evolith_arch32/commit/71f3ec90204b9807c2529c944330559a6fe63f85))
* use correct npm auth token format in CI ([64eea04](https://github.com/beyondnetcode/evolith_arch32/commit/64eea045bc6b614a03e3e45c65f79cc90f5e89d1))
* use custom token to bypass organization PR restrictions ([c98f3c6](https://github.com/beyondnetcode/evolith_arch32/commit/c98f3c613823046aebd3d3dff2c2b389db9f4246))
