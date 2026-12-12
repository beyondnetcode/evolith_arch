# Quickstart

> **Bilingual Navigation:** [Versión en Español](./evolith-quickstart.es.md)

Three commands. No server to boot, no database, no cluster.

## 1. Install

```bash
npm install -g @beyondnet/evolith-cli
```

The package installs two equivalent bins: `evolith` (the documented name) and `evolith-cli`.
Requires Node 20.

## 2. Initialize a satellite

A *satellite* is any repository governed by an Evolith Core. Initializing writes
`evolith.yaml`, the runtime and commit-convention files, and the **standard satellite
taxonomy**: the directories the Core reads documents from, each with a bilingual
`README.md`/`README.es.md` stating what belongs there.

```bash
evolith init --name my-sat --yes
```

| Path | What goes there | Read by |
|---|---|---|
| `docs/` | `prd.md`, `discovery-canvas.md`, `technical-feasibility.md`, `ballpark-estimation.md`, `definition-of-done.md` | TAX-06, gates F1/F3 |
| `docs/architecture/` | `reference-blueprint.md`, `bounded-context-map.md`, `simplicity-checklist-phase-01.md`, `adr-matrix.json` | gate F2 |
| `docs/quality/` | `test-summary-report.md` | gate F4 |
| `docs/releases/` | `release-notes.md`, `rollback-procedure.md`, `on-call-handoff.md` | gate F5 |
| `tests/` | integration, e2e and contract suites | TAX-06 |
| `reference/architecture/adrs/` | local ADRs written by `evolith adr create` | `evolith adr` (CLI and MCP) |
| `contracts/` | OpenAPI, AsyncAPI, Protobuf | QT-08, drift |
| `.evolith/` | machine-written state and evidence (`moscow/`, `*-evidence.json`) | moscow, sdlc, gates |
| `DECISIONS.md` (+ `.es.md`) | log of the satellite's local decisions | INH-04, INH-06 |

`init` never fabricates gate evidence: `.github/workflows/`, `coverage/`, `observability/` and
`docs/documentation-delta/` are left for you to create, because their mere existence is what
gates F3 and F5 check.

**Safe on an existing repository.** `init` never overwrites a file. An existing `README.md`
keeps its text and gains one marked *Evolith governance* section; an existing `package.json`
keeps every field and only gains the `validate` script and the commitlint devDependencies
GIT-08 needs; everything else that already exists is left untouched and listed in the
warnings. Running `init` twice changes nothing.

`--yes` runs without prompts, which is also implied by a non-TTY stdin or `--format json`.
The interactive wizard scaffolds the same taxonomy. To scaffold into a new directory instead,
pass it positionally: `evolith init my-sat --yes`. `--dry-run` writes nothing, and its report
already lists which existing files would be merged or kept.

## 3. Validate

```bash
evolith validate --engine opa
```

Real output from `@beyondnet/evolith-cli@1.3.0` against a freshly initialized satellite, in a
container with nothing but Node:

```
Rules: 133 checked / 26 skipped / 0 errored / 159 total
37 blocking issue(s)
exit code 2
```

Those figures are the published 1.3.0's. What each engine decides, and why the OPA engine reports a rule whose facts you did not supply as `skipped` rather than deciding it (GT-716), is on the [known limitations](../known-limitations.md#the-two-engines-do-not-cover-the-same-ground) page.

## What the numbers mean

**Expect findings on the first run.** A freshly initialized satellite is a baseline, not a
pass: many rules assume a fuller repository than a phase-0 project has.

The number that matters is **skipped**. Those 26 rules were not evaluated, so their result is
*unknown* -- not *passed*. Nine of the 37 blocking issues are exactly that: rules the engine
could not decide, reported as failures rather than rounded up into the green. Most linters do
not draw this distinction, which is why their coverage and their compliance look identical.

Exit codes are a taxonomy, not a boolean:

| Code | Meaning |
|:---:|---|
| `0` | passed |
| `1` | the tool failed -- no verdict was produced |
| `2` | the gate blocked -- a real verdict, and it says no |
| `3` | invalid invocation -- nothing was evaluated |

`1` and `3` are **not** weaker forms of `2`. They mean your repository was never examined.

## Next steps

- Narrow what runs: `evolith rulesets` lists the packs, and `--select <ref>` evaluates only
  the ones you name. Naming nothing evaluates the whole corpus this Core carries, reported as
  `selection.source: core-default`.
- Put it in CI: see [In CI](../../README.md#in-ci).
- Serve it to an AI agent: `npx -y @beyondnet/evolith-mcp` over stdio.
- Run the Core API yourself -- only needed for the REST surface and multi-repository
  scenarios, never for the CLI: [Self-hosting the Core API](./self-hosting-core-api.md).
