> **Bilingual Navigation:** [Ver versión en Español](./0130-maturity-evidence-renewed-from-green-runs.es.md)

# ADR-0130: Runtime Maturity Evidence Is Renewed From Green Runs, and Its Age Blocks Promotions, Not Every PR

## Status

Accepted — 2026-12-12. In force.

<!-- implementation-status: .harness/scripts/ci/09-reconcile-maturity.mjs, .github/workflows/docs.yml, .github/workflows/maturity-evidence-reobserve.yml, .github/scripts/reobserve-maturity-evidence.mjs -->
> **Implementation status in this repository: full** (2026-12-12). `09-reconcile-maturity.mjs`
> honours `--stale-evidence=warn` / `EVOLITH_STALE_EVIDENCE=warn`; `docs.yml` sets it only for pull
> requests into `develop` and pushes or dispatches on `develop`; `.github/workflows/maturity-evidence-reobserve.yml`
> with `.github/scripts/reobserve-maturity-evidence.mjs` renews the evidence from successful runs.

## Date

2026-12-12

## Context and Problem

`reference/core/control-center/maturity-reports/maturity-evidence.json` records four runtime checks
(`cli-baseline`, `coverage`, `documentation`, `release`). Each is valid for 30 days
(`EVIDENCE_MAX_AGE_DAYS`); past that, `09-reconcile-maturity.mjs --check` rejects it and
**`Validate documentation`, a required check on `develop` and `main` with `enforce_admins` on, is
red on every pull request**, whatever the PR touched.

The window is deliberate and stays: evidence that ages out is re-taken, never extended (GT-711).
What failed was everything around it:

- The re-taking was manual. GT-711 announced the expiry a week ahead with an issue (#808), and
  still nobody re-observed it: the 2026-09-19 entries aged out on 2026-10-20 and every PR stayed
  blocked until 2026-12-12 — seven weeks — including dependency PRs that fixed critical advisories.
- The block landed on the wrong people. A PR into `develop` that never touched the evidence could
  not merge, while the evidence matters for what is promoted to `main` and released.
- The block was circular: the `documentation` evidence is observed from a green `Documentation
  Validation` run, which cannot be green while the evidence it checks is stale.

## Objective and Scope

Keep the 30-day window and the "re-take, never extend" rule intact, and:

1. stop the calendar alone from blocking integration work on `develop`;
2. keep the age rule fully binding where it protects something: `main` and promotions to `main`;
3. make the re-taking routine and mechanical, from runs anybody can open.

Out of scope: the content of the four checks, the window length, and what a check observes.

## Options Considered

1. **Leave it as is (manual re-observation, strict everywhere).** Already failed twice; the cost is
   every PR in the repository.
2. **Lengthen the window (e.g. 90 days).** Moves the date instead of re-taking the evidence; exactly
   what GT-711 rules out.
3. **Drop the age rule from the required check.** Evidence would silently rot; promotions to `main`
   would ship on observations nobody re-took.
4. **Chosen: age is a warning on `develop`, an error on `main`; renewal is automated from green
   runs.**

## Decision and Rationale

- `09-reconcile-maturity.mjs` accepts `--stale-evidence=warn` (or `EVOLITH_STALE_EVIDENCE=warn`).
  In that mode **only** the age rule becomes a warning, printed in the log with the day it turned
  stale. A malformed, future-dated, unsourced, unknown-commit or unowned-BLOCKED entry is still an
  error. Without the flag the script is strict, as before.
- `docs.yml` sets `warn` for `pull_request` into `develop` and `push` or `workflow_dispatch` on `develop` (the re-observation dispatch must be able to go green while the evidence is stale), and `error` for
  everything else — in particular promotion PRs into `main` and pushes to `main`. Stale evidence can
  therefore never reach `main`.
- `maturity-evidence-reobserve.yml` runs daily. When any check is inside the 7-day warning band (or
  past it), `reobserve-maturity-evidence.mjs` looks for a **successful** run of each observing
  workflow on `develop`, at most 7 days old. If one is missing it dispatches that workflow on
  `develop` (the release pipeline without `release_tag`, which publishes nothing) and stops. With all
  four green it rewrites each entry from the run — `observedAt` = the run's date, `commit` = its head
  SHA, `source` = its URL, `summary` = its jobs and, for coverage, the figures the Unit Tests job
  prints — regenerates the reconciliation, proves `--check` passes in strict mode and opens a PR to
  `develop`. A human merges it.
- Because `Documentation Validation` on `develop` now runs in `warn` mode, it can be green while the
  evidence is aged, which breaks the circularity of the `documentation` check.

A red run is never picked, so it is never recorded as PASS; the GT-711 issue stays open until what
is red is fixed.

## Evidence and Evaluation Criteria

- `node --test .harness/scripts/reconcile-maturity.test.mjs` — includes the ADR-0130 case: only an
  explicit `warn` relaxes the age rule; no flag, `error` or any other value is strict.
- `node --test .github/scripts/reobserve-maturity-evidence.test.mjs` — a red, running or older than
  7 days run is never picked; coverage figures are read from the log or the run is rejected; the
  release pipeline is only dispatched without a release tag. Both suites run in `docs.yml`.
- `node .harness/scripts/ci/09-reconcile-maturity.mjs --check` fails on stale evidence;
  `--check --stale-evidence=warn` passes with one warning per stale check.

## Consequences, Risks, and Trade-offs

- **`develop` may carry aged evidence for a while.** Accepted: it is announced in every docs log
  and by the GT-711 issue, renewed automatically, and cannot be promoted to `main`.
- **A PR opened with `GITHUB_TOKEN` does not trigger its own workflows.** The workflow uses the
  `MATURITY_BOT_TOKEN` secret when present (fine-grained token: contents, pull-requests and actions
  on this repository); without it the PR still opens and a maintainer re-runs its checks.
- **Automatic summaries are terser than hand-written ones.** They state only what the run shows;
  anybody can open the `source` to verify it.
- The `dispatch` step spends CI minutes when `develop` has been quiet for a week. Bounded: at most
  three workflow runs per renewal.

## References

- GT-711 — the maturity-evidence window is announced, not discovered (`maturity-evidence-freshness.yml`).
- Issue #808 — the expiry announcement that nobody acted on for seven weeks.
- Commits `3e5aac80` and `2ee3f9a0` — the manual re-observation procedure this ADR automates.

## Related Decisions and Standards

- `.harness/scripts/ci/09-reconcile-maturity.mjs` — `EVIDENCE_MAX_AGE_DAYS` (30) and
  `EVIDENCE_WARN_DAYS` (7) are unchanged.

---
[Back to Index](./README.md)

> **Agent Signature:** Architect Agent
