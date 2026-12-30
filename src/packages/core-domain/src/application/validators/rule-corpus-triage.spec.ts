/**
 * GT-595 — the measurement, recomputed on every run against the real corpus.
 *
 * GT-569 published an honest denominator ("269 of 380 skipped") and GT-595 asked
 * the next question: WHY. This suite answers it by loading every
 * `src/rulesets/**\/*.rules.json` in the repository, asking the real
 * {@link NativeEvaluator} handler set which rules it claims, and classifying the
 * rest through {@link classifyRule}. Nothing here is mocked: if the corpus grows
 * a rule the triage table has not seen, the coverage assertions move and this
 * suite says so.
 *
 * The two figures worth remembering:
 *  - the handler backlog is **48 rules**, not 240;
 *  - **129 rules are documentation** — 126 auto-generated ADR-conformance
 *    placeholders that say in their own text that no check was wired, plus 3
 *    board-judgement rules — and 91 of those are flagged `blocking: true`.
 *
 * Every assertion below fails against the pre-GT-595 code: `classifyRule`,
 * `summarizeEvaluability` and `AdrConformanceRuleHandler` did not exist, and all
 * 240 unhandled rules were one undifferentiated `skipped`.
 */

import * as fs from 'fs';
import * as path from 'path';
import {
  RuleEvaluability,
  isNonExecutable,
} from './rule-evaluability';
import { REPO_ROOT, RULESETS_ROOT, triageCorpus, renderSnapshot } from '../../../test/rule-corpus-triage';

// The corpus loader, the real handler set, the classification AND the snapshot
// renderer live in `test/rule-corpus-triage.ts`. They used to live HERE, which
// meant jest was the only thing that could run them — and that is why
// `native-evaluability-snapshot.json` was maintained by hand and drifted.
//
// GT-640 (registered as GT-633) RECONCILIATION: the renderer in particular had two implementations, one
// here and one in `capture-native-evaluability-snapshot.mjs`, written in parallel
// by sessions that could not see each other. Two generators for one artifact is
// the defect GT-640 exists to remove, one level up: whichever ran last would win
// and the other's `--check` would go red for no visible reason. There is now ONE
// renderer, and this suite is its PIN rather than a second copy of it.
const TRIAGE = triageCorpus();
const { corpus: CORPUS, classified: CLASSIFIED, summary: SUMMARY, claims, evaluates } = TRIAGE;

/**
 * The class counts this repository is pinned to.
 *
 * Also the counts `native-evaluability-snapshot.json` must reproduce. READ OUT OF
 * THIS FILE by `src/rulesets/standards/iso-5055-mapping.test.mjs`, which runs in a
 * job with no node_modules and so cannot recompute them — keep it a plain literal,
 * and note that that guard THROWS if it cannot find this declaration rather than
 * passing. Restoring it is what a reconciliation that deleted it owes back.
 */
const PINNED_CLASS_COUNTS: Readonly<Record<RuleEvaluability, number>> = {
  // 154 -> 158 on 2026-07-31: GT-584 added PEA-01..04
  // (`src/rulesets/evidence/probabilistic-evidence-admissibility.rules.json`) and
  // `ProbabilisticEvidenceRuleHandler` claims all four, so the corpus grew by
  // exactly four rules that RUN. A rule added without its handler would have
  // landed in `unimplemented-native` instead, and that difference is the whole
  // point of pinning both numbers.
  //
  // 136 -> 137 on 2026-08-02: ADR-0125 (a single artifact registry, GT-650) was
  // written, and `generate-adr-rulesets.mjs` emits one conformance placeholder per
  // ADR. It lands in `documentation-only` because its `validationQuery` says no
  // check was ever wired — which is correct for a `Proposed` decision nobody has
  // implemented yet. Every other class is unchanged, and that is the assertion:
  // an ADR is prose until someone writes its handler, and pinning both numbers is
  // what stops a new decision looking like new enforcement.
  //
  // 158 -> 166 on 2026-08-08: GT-600 shipped the first international standard as
  // an evaluable ruleset — `src/rulesets/standards/ssdf-v1.1.rules.json`, eight
  // SSDF v1.1 practices — and `SsdfRuleHandler` claims all eight, so the corpus
  // grew by exactly eight rules that RUN. That equality is the assertion: a
  // standards pack shipped as JSON alone would have landed all eight in
  // `unimplemented-native` while reading, from outside, like standards coverage.
  // The practices whose evidence is a repository SETTING rather than a file are
  // deliberately NOT in the ruleset; they are named in its `notEvaluableHere`
  // block, so the corpus did not grow by rules nothing can decide.

  //
  // GT-662 (+4, 2026-08-09): the ISO/IEC 5055 pack, one rule per measure. They
  // land in `unimplemented-native` because no NATIVE handler decides them —
  // which is correct and is the whole design: they carry `enforce:` and are
  // decided by an adapter over a free analyser's SARIF. Counting them as
  // native-handler would claim a capability this Core does not have.
  //
  // 166 -> 170 on 2026-08-09 (GT-665): the SLSA v1 Build track pack, four rules,
  // and `SlsaRuleHandler` claims all four. They land in `native-handler` and NOT
  // in `unimplemented-native` — the opposite of the ISO/IEC 5055 rules directly
  // above — because the two standards are different SHAPES, and the classes are
  // where that difference has to be visible. ISO/IEC 5055 names 138 structural
  // CWEs that only a code parser decides, so it is an adapter. The SLSA Build
  // track asks what the PRODUCER declares — provenance generated on publish, the
  // publishing job able to mint the identity that signs it, the artifact built by
  // the run being attested, no route to the registry that bypasses CI — and a
  // workflow file plus a package manifest answer all four. The half a filesystem
  // cannot decide (Build L3's platform properties, the predicate type the
  // registry serves, whether a signature verifies) is NOT in the pack at all; it
  // is named in the ruleset's `notEvaluableHere` block, so the corpus did not
  // grow by four rules and six promises.
  //
  // GT-675 (+0, 2026-08-16): `no-policy-in-bundle` joined the vocabulary. It is
  // pinned at ZERO on purpose and must stay there — this triage classifies the
  // corpus against the NATIVE handler table, and that class is a statement the
  // compiled OPA bundle makes about itself at evaluation time. A non-zero here
  // would mean the native triage had started asserting something about a bundle
  // it never loaded.
  // GT-716 AC2 (2026-09-20) — the classes are DERIVED from each rule's own `facts`
  // declaration now, and forty-four rules moved when the declaration replaced the
  // table. Not a regression: the table defaulted every un-triaged rule to "decidable
  // from the tree", and the policies that decide 21 of them read a posture only the
  // owners can declare (`needs-supplied-facts`, new), 4 read the CI system or the
  // findings store, 6 read a test run; the 12 the table called non-executable while
  // Rego decided them (KI-R01..07, INH-03..05, PROT-03/06) now declare what Rego reads.
  //   unimplemented-native   52 -> 21   needs-external-system 20 -> 27
  //   needs-runtime          17 -> 23   needs-supplied-facts   0 -> 31
  //   documentation-only    141 -> 138  underspecified        14 -> 4
  // GT-716 AC4 (2026-09-21) — three in, one out: `TelemetryEvidenceRuleHandler` decides
  // OBS-EVD-01..03 from the satellite's dependencies (the same proxy telemetry-evidence.rego
  // reads; the rules declare `satellite.packageJson` and nothing they do not read), and
  // QT-05 left `SdlcRuleHandler`, whose "always passes — requires runtime analysis" was a
  // fixed answer: it declares `satellite.testing` now. The seven source-scan security rules
  // (SEC-INJ/PATH/TIMING-01/02, SEC-RL-03) declare `satellite.findings`: a scanner's finding
  // over the AST, not a regex over the tree (MM-R10), so they are adapter work, not handler work.
  //   native-handler       171 -> 173   unimplemented-native   21 -> 14
  //   needs-external-system 27 -> 33   needs-runtime          23 -> 22
  // 173 -> 172 on 2026-12-14 (ADR-0133): QT-01 left `SdlcRuleHandler` too. It passed
  // whenever a `coverage/` folder or `lcov.info` existed, whatever the figure, and that
  // pass kept the supplied measurement from the policy; it declares `satellite.testing`.
  // 172 -> 171 on 2026-12-14 (ADR-0133 follow-up): DOD-02 left `CrossCuttingRuleHandler`.
  // Coverage >= 80% passed on a `coverage` folder's existence, whatever the figure, and that
  // pass kept a supplied `context.dod.coveragePercent` from the policy.
  'native-handler': 171,
  // 137 -> 138 on 2026-08-16: ADR-0126's generated conformance ruleset. An accepted
  // ADR owes one, `generate-adr-rulesets.mjs` wrote it, and it lands here for the same
  // reason every generated ADR ruleset does — its validationQuery says nothing a native
  // handler can execute. A decision written down, not a check that stopped working.
  // 138 -> 139 on 2026-08-18: ADR-0127's, by the same mechanism. Worth noting what the
  // count is measuring here — the ADR retires Knowledge-First Discovery, so the corpus
  // grows by one rule in order to record the removal of a concept that never had one.
  // 140 -> 141 on 2026-08-22: ADR-0129's (the tenant master is UMS; ADR-0106's MMS was
  // never built). Same mechanism again, and the same reading: superseding a decision
  // costs one more rule nothing can run, because the superseding ADR owes a conformance
  // placeholder of its own while the superseded one keeps the placeholder it already had.
  // 139 -> 140 on 2026-12-14: ADR-0131's (a native run delegates supplied-fact rules to
  // OPA). Same mechanism: one accepted ADR, one generated conformance placeholder.
  // 140 -> 141 on 2026-12-14: ADR-0132's (forge facts collected client-side) generated
  // conformance placeholder, the same shape.
  // 141 -> 142 on 2026-12-14: ADR-0133's (coverage facts measured client-side), the
  // same shape.
  // 142 -> 143 on 2026-12-16: ADR-0134's (multitenant SaaS security baseline, Proposed)
  // generated conformance placeholder, the same shape.
  // 143 -> 144 on 2026-12-17: ADR-0135's (PostgreSQL as the .NET relational engine,
  // Proposed) generated conformance placeholder, the same shape.
  // 144 -> 145 on 2026-12-17: ADR-0136's (Kafka as the suite event bus, Proposed)
  // generated conformance placeholder, the same shape.
  // 145 -> 146 on 2026-12-30: ADR-0137's (direct use of the Shell libraries)
  // generated conformance placeholder, the same shape.
  'documentation-only': 146,
  'unimplemented-native': 14,
  'needs-external-system': 33,
  // 22 -> 23 on 2026-12-14 (ADR-0133): QT-01, released by `SdlcRuleHandler`.
  'needs-runtime': 23,
  // 31 -> 32 on 2026-12-14 (ADR-0133 follow-up): DOD-02, which declares `context` (supplied).
  'needs-supplied-facts': 32,
  underspecified: 4,
  'no-policy-in-bundle': 0,
  // GT-716 (+0, 2026-09-20): `supplied-facet-absent` joined it, for the same reason and
  // with the same pin — a rule the bundle declines because the run supplied no fact is a
  // statement about the INPUT the OPA path saw, never about the native handler table.
  'supplied-facet-absent': 0,
};

const SNAPSHOT_FILE = path.join(REPO_ROOT, 'src', 'rulesets', 'standards', 'native-evaluability-snapshot.json');

/**
 * `capturedOn` is carried forward from the committed document, exactly as the
 * capture script does, so the pin compares classification against classification
 * and never fails on a date.
 */
function committedCapturedOn(): string {
  return (JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8')) as { capturedOn: string }).capturedOn;
}

describe('GT-595 · the capture consumed by src/rulesets/standards', () => {
  it('renders one class per rule, losing no id to a key collision', () => {
    // `classes` is keyed by rule id alone, so two rules sharing an id in
    // different files would silently collapse into one entry and understate
    // every count downstream of it.
    const rendered = JSON.parse(renderSnapshot(TRIAGE, { capturedOn: committedCapturedOn() })) as {
      counts: Record<string, number>;
      classes: Record<string, string>;
    };
    expect(Object.keys(rendered.classes)).toHaveLength(CORPUS.length);
    expect(Object.values(rendered.counts).reduce((a, b) => a + b, 0)).toBe(CORPUS.length);
  });

  it('keeps native-evaluability-snapshot.json byte-identical to a fresh capture', () => {
    // Deliberately does NOT write. There is one writer —
    // `node src/rulesets/standards/capture-native-evaluability-snapshot.mjs` —
    // and it is the one the GT-630 chain guard and `docs.yml` invoke. A second
    // writer is how this artifact ended up with two generators in the first place.
    const fresh = renderSnapshot(TRIAGE, { capturedOn: committedCapturedOn() });

    expect(fs.readFileSync(SNAPSHOT_FILE, 'utf8')).toBe(fresh);
  });
});

describe('GT-595 · the corpus is fully classified', () => {
  it('loads a corpus of the expected size (guards the measurement itself)', () => {
    // If this moves, every number below moved with it — re-triage before editing.
    expect(CORPUS.length).toBeGreaterThanOrEqual(370);
    // 400 -> 410 on 2026-08-08: the corpus is 402 after GT-600's eight SSDF
    // rules. The band is widened rather than pinned to the exact number, because
    // its job is to catch a corpus that COLLAPSED — the failure this whole file
    // exists to make impossible — not to be edited on every legitimate addition.
    //
    // 410 -> 420 on 2026-08-09: GT-665's four SLSA rules put the corpus at
    // exactly 410, i.e. on the ceiling. Widened rather than left there, because a
    // band whose upper bound equals the current value stops being a band: the
    // next legitimate pack fails an assertion that has nothing to say about it,
    // and an assertion that fails for the wrong reason gets raised reflexively
    // until it means nothing. The floor is the half that catches a collapse and
    // it is untouched.
    //
    // 420 -> 430 on 2026-12-17: ADR-0135's conformance placeholder puts the corpus
    // at 421, past the ceiling. Widened by the same reasoning, floor untouched.
    expect(CORPUS.length).toBeLessThanOrEqual(430);
  });

  it('assigns EVERY rule exactly one evaluability class', () => {
    const classes = new Set(CLASSIFIED.map(c => c.evaluability));
    for (const c of classes) {
      expect([
        'native-handler', 'unimplemented-native', 'needs-external-system',
        'needs-runtime',
        'needs-supplied-facts', 'documentation-only', 'underspecified',
      ]).toContain(c);
    }
    const counted = Object.values(SUMMARY.byClass).reduce((a, b) => a + b, 0);
    expect(counted).toBe(CORPUS.length);
    expect(SUMMARY.total).toBe(CORPUS.length);
  });

  it('never leaves an unrecognised rule out of the denominator by accident', () => {
    // A rule leaves the executable denominator only by DECLARING no fact
    // (`facts: []`) — never by omission. GT-716 AC2 replaced the triage table with
    // that declaration, so the only way out is written in the rule's own file.
    const escaped = CLASSIFIED.filter(c => isNonExecutable(c.evaluability))
      .filter(c => { const rule = CORPUS.find(r => r.id === c.ruleId); return !rule?.facts || rule.facts.length > 0; });
    expect(escaped).toEqual([]);
  });
});

/**
 * GT-716 AC2 — one evaluability declaration per rule, and both engines derive from it.
 *
 * The native class is derived here from the facts' provenance; the OPA bundle build
 * (`compile-opa-wasm.mjs`) refuses a policy that reads a facet its rule did not
 * declare. This suite holds the corpus half of that contract.
 */
describe('GT-716 AC2 · every corpus rule declares its facts, and the declaration is the source', () => {
  it('every rule carries a `facts` declaration — silence is not "decidable from the tree"', () => {
    const silent = CORPUS.filter(r => !r.facts).map(r => `${r.id} (${r.sourceFile})`);
    expect(silent).toEqual([]);
  });

  it('every declared facet is in the vocabulary, with a provenance', () => {
    const unknown = CORPUS.flatMap(r => (r.facts ?? []).filter(f => !f.provenance).map(f => `${r.id}: ${f.facet}`));
    expect(unknown).toEqual([]);
  });

  it('no rule a native handler EVALUATES declares no fact — a verdict with no declared premise is the contradiction this row closes', () => {
    const contradictions = CORPUS.filter(r => evaluates(r) && r.facts && r.facts.length === 0).map(r => r.id);
    expect(contradictions).toEqual([]);
  });

  it('the twelve rules the native triage called non-executable while Rego decided them now declare what Rego reads', () => {
    // KI-R01..07 (knowledge-intake.rego), INH-03..05 (governance.rego), PROT-03/06
    // (protocol-selection.rego) — measured 2026-09-20 in the GT-716 row.
    const ids = ['KI-R01', 'KI-R02', 'KI-R03', 'KI-R04', 'KI-R05', 'KI-R06', 'KI-R07', 'INH-03', 'INH-04', 'INH-05', 'PROT-03', 'PROT-06'];
    const byId = new Map(CORPUS.map(r => [r.id, r]));
    for (const id of ids) {
      const rule = byId.get(id);
      expect([id, (rule?.facts ?? []).length > 0]).toEqual([id, true]);
      expect([id, isNonExecutable(CLASSIFIED.find(c => c.ruleId === id)!.evaluability)]).toEqual([id, false]);
    }
  });

  it('PEA-01..04 stay where they were — native-handler, with the evidence facet declared', () => {
    for (const id of ['PEA-01', 'PEA-02', 'PEA-03', 'PEA-04']) {
      expect([id, CLASSIFIED.find(c => c.ruleId === id)?.evaluability]).toEqual([id, 'native-handler']);
      expect(CORPUS.find(r => r.id === id)?.facts?.map(f => f.facet)).toEqual(expect.arrayContaining(['qualityEvidence']));
    }
  });
});

describe('GT-595 · the published breakdown, with its denominator', () => {
  it('reports the measured class counts', () => {
    // Measured 2026-07-28 against 379 rules in 167 ruleset files. Recomputed on
    // every run: these are the numbers that turn "240 handlers to write" into a
    // costed decision, so they are pinned rather than merely printed.
    //
    // 139 -> 151 on 2026-07-29, from TWO independent closures that landed
    // together and touch DISJOINT rule sets, so their effects add:
    //   +8  the config-shaped rules (GT-595) — ED-R04/R05/R06 and DAM-R05
    //       (topology flags, claimed by ID because their bare categories are
    //       shared across topologies) and MTN-05, GIT-08, SEC-RL-01, SEC-RL-02
    //       (config assertions in GovernanceRuleHandler);
    //   +4  the module-boundary rules (GT-632) — HXA-01/02/04/05 each authored a
    //       complete `from`/`to` module-graph clause that nothing read, because
    //       `enforce` was dropped at normalization. It is now carried, and
    //       `ModuleBoundaryRuleHandler` evaluates it.
    // `unimplemented-native` drops by the same twelve; nothing else moved.
    // Asserted against the SINGLE declaration above, not against a second inline
    // copy of the same six numbers. There used to be two — this constant, read by
    // the dependency-free guard in `src/rulesets/standards`, and a literal here —
    // which is GT-640's own defect in miniature: two copies of one fact, and
    // editing either leaves the other silently disagreeing.
    expect(SUMMARY.byClass).toEqual(PINNED_CLASS_COUNTS);
  });

  it('publishes the honest denominator: 151 rules nothing can ever run', () => {
    // 137 documentation-only + 14 underspecified.
    //
    // 150 -> 151 on 2026-08-02: the ADR-0125 conformance placeholder. See the
    // note on PINNED_CLASS_COUNTS — the +1 is a decision written down, not a
    // check that stopped working.
    //
    // 143 -> 150 on 2026-07-28, and the +7 is a finding rather than drift: the
    // committed generated corpus was SEVEN rulesets behind its own generator.
    // ADR-0118 and the six security standards ADR-0119..0124 (SSRF, input
    // validation, shell-execution safety, timing-safe comparison, credential
    // management) had no conformance ruleset at all, because nobody re-ran
    // `generate-adr-rulesets.mjs` after they were accepted. Regenerating for
    // GT-571 surfaced them, and this snapshot failing is what made it visible.
    //
    // 151 -> 152 on 2026-08-16: ADR-0126's generated conformance ruleset, the same +1
    // recorded against `documentation-only` above.
    // 152 -> 153 on 2026-08-18: ADR-0127's, by the same mechanism — the ADR that retires
    // Knowledge-First Discovery. The corpus grows by one rule nothing can run in order to
    // record the removal of a concept nothing could run either.
    // 154 -> 155 on 2026-08-22: ADR-0129's. Superseding ADR-0106 does not retire 0106's
    // placeholder — a superseded decision keeps its record — so the denominator grows by
    // one rather than trading one for another.
    // 155 -> 142 on 2026-09-20 (GT-716 AC2): the thirteen that left are the twelve the
    // table called non-executable while a Rego policy decided them, plus OCB-07 — all
    // now declaring the supplied or external facts their check reads.
    // 142 -> 143 on 2026-12-12: ADR-0130's generated conformance placeholder (maturity
    // evidence renewed from green runs), the same +1 recorded against `documentation-only`.
    // 143 -> 144 on 2026-12-14: ADR-0131's generated conformance placeholder, the same +1.
    // 144 -> 145 on 2026-12-14: ADR-0132's, the same +1.
    // 145 -> 146 on 2026-12-14: ADR-0133's, the same +1.
    // 146 -> 147 on 2026-12-16: ADR-0134's, the same +1.
    // 147 -> 148 on 2026-12-17: ADR-0135's, the same +1.
    // 148 -> 149 on 2026-12-17: ADR-0136's, the same +1.
    // 149 -> 150 on 2026-12-30: ADR-0137's, the same +1.
    expect(SUMMARY.nonExecutable).toBe(150);
    expect(SUMMARY.executableTotal).toBe(SUMMARY.total - 150);
    expect(SUMMARY.nonExecutableRuleIds).toHaveLength(150);
  });

  it('names the blocking rules that can never produce a verdict', () => {
    // Was 96 auto-generated ADR placeholders + 11 hand-authored rules with no
    // validationQuery at all (EC-SEC / SV-SEC x2 each, KI-R01..07). GT-595 AC2
    // made `blocking` + `skipped` fail the run, which turned the 96 placeholders
    // from a reported oddity into 96 run-failing issues — so
    // `generate-adr-rulesets.mjs` now emits them `blocking: false`, since their
    // own validationQuery says no check was ever wired. What is left is the 11
    // that a human declared blocking and never gave a check to; those are a
    // governance decision (author the check or drop the flag), not a generator
    // bug, so they stay visible and keep failing the run.
    // 11 -> 4 on 2026-09-20 (GT-716 AC2): KI-R01..07 declare the intake facets
    // `knowledge-intake.rego` reads and are executable again (needs-supplied-facts);
    // what remains is EC-SEC-01/02 and SV-SEC-01/02 — blocking, no fact, no query.
    expect(SUMMARY.blockingNonExecutable.length).toBe(4);
    expect(SUMMARY.blockingNonExecutable).not.toContain('CORE-0111-01');
    expect(SUMMARY.blockingNonExecutable).toContain('EC-SEC-01');
    expect(SUMMARY.blockingNonExecutable).not.toContain('KI-R01');
  });

  it('publishes a coverage ratio per ruleset (AC3)', () => {
    expect(SUMMARY.perRuleset.length).toBeGreaterThan(100);
    for (const r of SUMMARY.perRuleset) {
      expect(r.handled).toBeLessThanOrEqual(r.executable);
      expect(r.executable).toBeLessThanOrEqual(r.total);
      expect(r.total).toBeGreaterThan(0);
    }

    // A generated ADR ruleset: one rule, documentation-only ⇒ zero executable.
    const generated = SUMMARY.perRuleset.find(r => r.sourceFile.includes('adr-0111-quality-signal'));
    expect(generated).toMatchObject({ total: 1, executable: 0, handled: 0 });

    // A ruleset the engine really does evaluate keeps a non-zero ratio.
    const evidence = SUMMARY.perRuleset.find(r => r.sourceFile.endsWith('evidence/evidence-manifest.rules.json'));
    expect(evidence!.handled).toBeGreaterThan(0);
  });
});

describe('GT-595 · the handler slice that landed', () => {
  it('shrinks the unclaimed corpus from 240 rules to 102', () => {
    // 114 -> 102 on 2026-07-29: the eight config-shaped closures (GT-595) plus
    // the four module-boundary closures (GT-632). Disjoint sets, so -8 and -4.
    //
    // 102 -> 106 on 2026-08-09 (GT-662): the four ISO/IEC 5055 measure rules.
    // "Unclaimed" here means "no native handler", and they have none by design —
    // an adapter over a free analyser's SARIF decides them. The number going UP
    // for a capability that was ADDED is the honest reading, and pretending
    // otherwise would be the claim this file exists to prevent.
    const unclaimed = CORPUS.filter(r => !claims(r));
    // 106 -> 104 on 2026-09-21 (GT-716 AC4): OBS-EVD-01..03 claimed by
    // `TelemetryEvidenceRuleHandler` (−3); QT-05 released by `SdlcRuleHandler` (+1),
    // whose "always passes" was never a claim on the rule, only on the reader.
    // 104 -> 105 on 2026-12-14 (ADR-0133): QT-01 released by `SdlcRuleHandler` (+1),
    // the same movement as QT-05.
    // 105 -> 106 on 2026-12-14: DOD-02 released by `CrossCuttingRuleHandler` (+1).
    expect(unclaimed).toHaveLength(106);

    // ...and every one of the 134 ADR-conformance rules is now claimed.
    // 126 -> 133 on 2026-07-28: the committed corpus was seven rulesets behind
    // its generator (ADR-0118 plus the six security standards 0119..0124), which
    // regenerating for GT-571 surfaced.
    // 133 -> 134 on 2026-08-02: ADR-0125 (GT-650). One ADR, one placeholder. The
    // `every(claims)` below is the assertion that matters — a new ADR must arrive
    // CLAIMED by the conformance handler, not land in the unclaimed pile.
    // 134 -> 135 on 2026-08-16: ADR-0126 (the bilingual mandate narrows to an entry
    // surface). Same shape as the ADR-0125 bump above — one accepted ADR, one generated
    // conformance placeholder, claimed by the conformance handler.
    // 135 -> 136 on 2026-08-18: ADR-0127 (Knowledge-First Discovery is retired). Same shape.
    // 137 -> 138 on 2026-08-22: ADR-0129 (the tenant master is UMS). Same shape once more,
    // and the `every(claims)` below is again the assertion that matters: the new decision
    // arrives CLAIMED by the conformance handler rather than in the unclaimed pile.
    // 138 -> 139 on 2026-12-12: ADR-0130 (maturity evidence renewed from green runs). Same shape.
    // 139 -> 140 on 2026-12-14: ADR-0131 (supplied-fact rules delegated to OPA). Same shape.
    // 140 -> 141 on 2026-12-14: ADR-0132 (forge facts collected client-side). Same shape.
    // 141 -> 142 on 2026-12-14: ADR-0133 (coverage facts measured client-side). Same shape.
    // 142 -> 143 on 2026-12-16: ADR-0134 (multitenant SaaS security baseline). Same shape.
    // 143 -> 144 on 2026-12-17: ADR-0135 (PostgreSQL as the .NET relational engine). Same shape.
    const adrConformance = CORPUS.filter(r => r.category === 'adr-conformance');
    // 144 -> 145 on 2026-12-17: ADR-0136 (Kafka as the suite event bus). Same shape.
    // 145 -> 146 on 2026-12-30: ADR-0137 (direct use of the Shell libraries). Same shape.
    expect(adrConformance).toHaveLength(146);
    expect(adrConformance.every(claims)).toBe(true);
  });

  it('leaves 73 unclaimed blocking rules, down from 176', () => {
    // 176 -> 85 (GT-595 handler slice) -> 73, from two closures that landed
    // together over DISJOINT rule sets: -8 config-shaped (GT-595) and -4
    // module-boundary (GT-632). Every one of the twelve is `blocking: true`,
    // which is why the whole of each closure lands on this figure.
    const unclaimedBlocking = CORPUS.filter(r => !claims(r) && r.blocking);
    // 73 -> 71 on 2026-09-21 (GT-716 AC4): the same movement, blocking rules only.
    // 71 -> 72 on 2026-12-14 (ADR-0133): QT-01, which is blocking.
    // 72 -> 73 on 2026-12-14: DOD-02, which is blocking.
    expect(unclaimedBlocking).toHaveLength(73);
  });

  it('claims each of the four module-boundary rules closed on 2026-07-29', () => {
    // GT-632. Named rather than counted, for the same reason as the eight
    // below: the count alone cannot tell a closure from a rule that left the
    // corpus. HXA-03 is the control — same ruleset, no `enforce` block, so it
    // must stay unclaimed.
    const byId = new Map(CORPUS.map(r => [r.id, r]));
    for (const id of ['HXA-01', 'HXA-02', 'HXA-04', 'HXA-05']) {
      expect(byId.get(id)).toBeDefined();
      expect(claims(byId.get(id)!)).toBe(true);
    }
    expect(claims(byId.get('HXA-03')!)).toBe(false);
  });

  it('claims each of the eight config-shaped rules closed on 2026-07-29', () => {
    // Named rather than merely counted: the count alone cannot tell a closure
    // from a rule that left the corpus.
    const byId = new Map(CORPUS.map(r => [r.id, r]));
    for (const id of ['ED-R04', 'ED-R05', 'ED-R06', 'DAM-R05', 'MTN-05', 'GIT-08', 'SEC-RL-01', 'SEC-RL-02']) {
      expect(byId.get(id)).toBeDefined();
      expect(claims(byId.get(id)!)).toBe(true);
    }

    // The non-blocking halves of the two SHARED topology categories stay
    // unclaimed on purpose: `retention` belongs to DAM-R05 *and* ED-R07,
    // `schema-evolution` to ED-R06 *and* DAM-R08, and each pair points at a
    // different config file. If a category-keyed dispatch ever replaces the
    // id-keyed one, these two get claimed and answered against the wrong file.
    expect(claims(byId.get('ED-R07')!)).toBe(false);
    expect(claims(byId.get('DAM-R08')!)).toBe(false);
  });

  it('does not pretend the ADR-conformance rules were EVALUATED', () => {
    // The handler claims them so they can be classified; it never returns
    // `passed`. Coverage is honest precisely because this is true.
    const adrIds = new Set(CORPUS.filter(r => r.category === 'adr-conformance').map(r => r.id));
    const classifiedAdr = CLASSIFIED.filter(c => adrIds.has(c.ruleId));
    expect(classifiedAdr.every(c => c.evaluability === 'documentation-only')).toBe(true);
  });
});

describe('GT-595 AC2 · the corpus rules that still declare `blocking` and cannot run', () => {
  // A rule declared `blocking: true` whose class is anything but `native-handler`
  // will come back `skipped`, and GT-595 AC2 makes that combination FAIL the run.
  // This is therefore the live defect list, measured rather than asserted.
  const offenders = CLASSIFIED.filter(c => c.blocking && c.evaluability !== 'native-handler');
  const countOf = (klass: RuleEvaluability) => offenders.filter(o => o.evaluability === klass).length;

  it('no longer includes the auto-generated ADR placeholders (fixed at the generator)', () => {
    // Was 96. Every one carried a validationQuery that ends "Concrete checks to
    // be wired into the harness" — the corpus claiming enforcement it never
    // wired. `generate-adr-rulesets.mjs` now emits `blocking: false` for them;
    // `severity: MUST` and `enforcement: executable` are kept, because those
    // describe the ADR and this stays real handler backlog.
    expect(countOf('documentation-only')).toBe(0);
    expect(offenders.map(o => o.ruleId)).not.toContain('CORE-0111-01');
  });

  it('enumerates the 73 that remain, by what each one would cost to close', () => {
    // NOT a tolerance and NOT a suppression list: every one of these fails a run
    // today. It is pinned so the number can only move deliberately, and so a new
    // rule cannot quietly join it.
    //  - unimplemented-native  : write the handler (decidable from the tree).
    //  - needs-external-system : write the adapter (VCS host, tracker, live DB, mesh).
    //  - needs-runtime         : write the adapter that observes a running system.
    //  - underspecified        : author the check, or drop the flag — a human
    //                            declared these blocking and gave them no
    //                            validationQuery at all, so unlike the generated
    //                            placeholders the fix is a governance decision.
    //
    // 85 -> 73 on 2026-07-29. All twelve came out of `unimplemented-native`
    // (48 -> 36), which is what that class was always supposed to mean: a
    // handler was all that was missing. Eight were config-shaped (GT-595) and
    // four were module-boundary clauses the corpus already carried and the
    // engine never read (GT-632). The other three classes are untouched — no
    // adapter was written and no rule was re-authored.
    // 73 -> 71 on 2026-09-21 (GT-716 AC4): OBS-EVD-01..03 are decided now (−3); QT-05 joins
    // as `needs-runtime` (+1) — it was never decided, it was answered. Six blocking source-scan
    // rules moved from "write the handler" to "write the adapter" (SEC-RL-03 is not blocking).
    // 71 -> 72 on 2026-12-14 (ADR-0133): QT-01 joins as `needs-runtime` (+1), answered
    // by a folder's existence until then; `evolith facts --coverage` supplies its fact.
    // 72 -> 73 on 2026-12-14: DOD-02 joins as `needs-supplied-facts` (+1), answered by a
    // folder's existence until then.
    expect(offenders).toHaveLength(73);
    // 2026-09-20 (GT-716 AC2): the 73 are the same 73 — a declaration moves a rule
    // between classes, never in or out of "blocking and did not run" — but what each
    // one costs changed: 25 of the 36 "write the handler" rows were never handler work
    // (a declared posture, the CI system, a test run), and the seven KI-R rows are no
    // longer "author the check" but "supply the intake record".
    expect(countOf('unimplemented-native')).toBe(5);
    expect(countOf('needs-external-system')).toBe(21);
    // 14 -> 15 on 2026-12-14 (ADR-0133): QT-01.
    expect(countOf('needs-runtime')).toBe(15);
    // 27 -> 28 on 2026-12-14: DOD-02.
    expect(countOf('needs-supplied-facts')).toBe(28);
    expect(countOf('underspecified')).toBe(4);

    expect(offenders.filter(o => o.evaluability === 'underspecified').map(o => o.ruleId).sort()).toEqual(['EC-SEC-01', 'EC-SEC-02', 'SV-SEC-01', 'SV-SEC-02']);
  });
});

describe('GT-595 · the remaining backlog is costed, not a lump', () => {
  const of = (klass: RuleEvaluability) => CLASSIFIED.filter(c => c.evaluability === klass).map(c => c.ruleId);

  it('separates handler work from adapter work from authoring work', () => {
    // Two rules left this list on 2026-07-29 and are asserted absent rather
    // than silently dropped:
    //  - MTN-05 (GT-595) — GovernanceRuleHandler now evaluates it;
    //  - HXA-01 (GT-632) — it is `native-handler` now. HXA-03, from the same
    //    ruleset, takes its place: genuine handler backlog, because
    //    "Infrastructure implements Core ports" is not a module-graph clause
    //    and the rule authors no `enforce` block.
    // OCB-02 stays, and deliberately: see the vacuity note below.
    // OCB-02 left this list on 2026-09-20 (GT-716 AC2): `open-core-boundary.rego`
    // decides it from a declared boundary, so it is `needs-supplied-facts` — see the
    // vacuity note below, which still holds.
    // SEC-INJ-01 left this list on 2026-09-21 (GT-716 AC4): it declares `satellite.findings`
    // — a scanner's finding, not a handler's regex (MM-R10) — so it is adapter work now.
    expect(of('unimplemented-native')).toEqual(expect.arrayContaining(['HXA-03']));
    expect(of('unimplemented-native')).not.toContain('SEC-INJ-01');
    expect(of('unimplemented-native')).not.toContain('OCB-02');
    expect(of('needs-supplied-facts')).toEqual(expect.arrayContaining(['OCB-02', 'MTN-01', 'RUNT-01', 'KI-R01', 'PROT-03']));
    expect(of('unimplemented-native')).not.toContain('MTN-05');
    expect(of('unimplemented-native')).not.toContain('HXA-01');
    expect(of('needs-external-system')).toEqual(expect.arrayContaining(['GIT-02', 'MTN-02', 'SEC-INJ-01']));
    expect(of('needs-runtime')).toEqual(expect.arrayContaining(['QT-05', 'TPY-05', 'ABAC-01']));
    // OBS-EVD-01..03 are `native-handler` since 2026-09-21 (GT-716 AC4).
    expect(of('native-handler')).toEqual(expect.arrayContaining(['OBS-EVD-01', 'OBS-EVD-02', 'OBS-EVD-03']));
    expect(of('underspecified')).toEqual(expect.arrayContaining(['EC-SEC-01', 'SV-SEC-01']));
    expect(of('underspecified')).not.toContain('KI-R01');
  });

  it('keeps runtime/external rules INSIDE the denominator — an adapter can close them', () => {
    expect(isNonExecutable('needs-external-system')).toBe(false);
    expect(isNonExecutable('needs-runtime')).toBe(false);
    expect(isNonExecutable('unimplemented-native')).toBe(false);
    expect(isNonExecutable('documentation-only')).toBe(true);
    expect(isNonExecutable('underspecified')).toBe(true);
  });
});

/**
 * OCB-02 — the ninth config-shaped rule, left OPEN on purpose.
 *
 * Its validationQuery reads: "Enterprise artifacts include metadata field
 * 'availability: enterprise'. Core artifacts either omit the field or set
 * 'availability: core'."
 *
 * The subject of that sentence is the empty set. NO artifact in this repository
 * carries an `availability` marker of either value — the measurement below is
 * the evidence, recomputed on every run rather than asserted once. So the rule
 * as written reduces to "for every enterprise artifact, ...", quantified over
 * nothing: a handler implementing it faithfully would return `passed` on every
 * repository that has ever existed and on every repository that ever could,
 * because the only way to produce a violation is to first add the very marker
 * whose absence is the actual problem.
 *
 * Wiring it would move OCB-02 out of the blocking-and-skipped list and into the
 * `native-handler` count — buying a number, not a check, and reproducing exactly
 * the false green GT-569 and GT-595 exist to remove. It therefore stays in the
 * backlog, flagged for RE-AUTHORING alongside OCB-05 (whose own check —
 * "Core rulesets contain no references to 'tracker', 'saas', 'dashboard'" — is
 * separately unsatisfiable against a corpus that names those concepts in prose).
 *
 * The honest closure for OCB-02 is a rule about the open-core MATRIX that the
 * ruleset already carries (`openCoreMatrix.core` / `.enterprise`), which is
 * populated and therefore decidable. That is authoring work, not handler work.
 */
describe('GT-595 · OCB-02 is vacuous as written — measured, not asserted', () => {
  const AVAILABILITY_MARKER = /(?:"availability"\s*:\s*"|^\s*availability\s*:\s*)(enterprise|core)\b/mi;

  /** Every artifact in the corpus — rulesets, schemas, rego, docs — not just *.rules.json. */
  function allArtifacts(dir: string, depth = 0): string[] {
    if (depth > 6) return [];
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (fs.statSync(full).isDirectory()) { out.push(...allArtifacts(full, depth + 1)); continue; }
      if (/\.(json|ya?ml|md|rego|csv)$/.test(entry)) out.push(full);
    }
    return out;
  }

  it('finds zero artifacts carrying `availability: enterprise` or `availability: core`', () => {
    const artifacts = allArtifacts(RULESETS_ROOT);
    expect(artifacts.length).toBeGreaterThan(150); // the scan really did run
    const marked = artifacts.filter(file => AVAILABILITY_MARKER.test(fs.readFileSync(file, 'utf8')));
    expect(marked).toEqual([]);
  });

  it('keeps OCB-02 in the backlog rather than closing it vacuously', () => {
    const ocb02 = CLASSIFIED.find(c => c.ruleId === 'OCB-02');
    expect(ocb02).toBeDefined();
    // `needs-supplied-facts` since GT-716 AC2 — still inside the executable
    // denominator, still blocking: the boundary it should be written against is a
    // declared one, and until it is declared the rule fails the run rather than
    // closing vacuously.
    expect(ocb02!.evaluability).toBe('needs-supplied-facts');
    expect(ocb02!.blocking).toBe(true);
  });

  it('shows the open-core matrix IS populated — the re-authoring target', () => {
    // What OCB-02 should have been written against: a list with members.
    const file = path.join(RULESETS_ROOT, 'governance', 'open-core-boundary.rules.json');
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { openCoreMatrix?: { core?: string[]; enterprise?: string[] } };
    expect(parsed.openCoreMatrix?.core?.length).toBeGreaterThan(0);
    expect(parsed.openCoreMatrix?.enterprise?.length).toBeGreaterThan(0);
  });
});
