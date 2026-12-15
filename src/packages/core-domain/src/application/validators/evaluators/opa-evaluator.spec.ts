import {
  ABSENCE_IS_A_FACT,
  DECLARED_RULE_IDS_ENTRYPOINT,
  OpaEvaluator,
  RULE_INPUT_PATHS_ENTRYPOINT,
  absentFacets,
  facetOfInputPath,
  readsOnlySuppliedFacets,
  suppliedFieldFacets,
  violationBelongsToRule,
} from './opa-evaluator';
import { createMockFileSystem, createMockLogger } from '../../../test/mocks';
import { NormalizedRule } from '../../../domain/models/normalized-rule';
import { WorkspaceEvaluationContext } from './evaluator.interface';
import * as path from 'path';
import * as fs from 'fs';

jest.mock('@open-policy-agent/opa-wasm', () => {
  return {
    loadPolicy: jest.fn().mockResolvedValue({
      evaluate: jest.fn().mockReturnValue([
        {
          result: [
            { id: 'DEP-01', message: 'package.json#dependencies.lodash=^4.17.21 (Caret pinning not allowed)' }
          ]
        }
      ])
    })
  };
});

describe('OpaEvaluator', () => {
  let fs: ReturnType<typeof createMockFileSystem>;
  let logger: ReturnType<typeof createMockLogger>;
  let evaluator: OpaEvaluator;

  let wasmCounter = 0;

  beforeEach(() => {
    fs = createMockFileSystem();
    logger = createMockLogger();
    evaluator = new OpaEvaluator(fs, logger);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  const mockRule: NormalizedRule = {
    id: 'DEP-01',
    severity: 'MUST',
    category: 'version-pinning',
    title: 'Dependency Pinning',
    description: 'All dependencies must be strictly pinned',
    blocking: true,
    sourceFile: 'rules.json',
  };

  const ctx: WorkspaceEvaluationContext = {
    satellitePath: '/satellite',
    corePath: '/core',
  };

  it('blocks (result: failed) when policy.wasm is absent — GT-362 enforcement', async () => {
    const results = await evaluator.evaluateAll([mockRule], ctx);
    expect(results).toHaveLength(1);
    expect(results[0].result).toBe('failed');
    expect(results[0].message).toMatch(/OPA policy not compiled — enforcement blocked/);

    const errorLogs = logger.getLogsByLevel('ERROR');
    expect(errorLogs.length).toBeGreaterThan(0);
    expect(errorLogs[0].message).toMatch(/OPA WebAssembly policy not found/);
  });

  it('blocks (result: failed) when OPA engine throws — GT-362 enforcement', async () => {
    const { loadPolicy } = require('@open-policy-agent/opa-wasm');
    (loadPolicy as jest.Mock).mockRejectedValueOnce(new Error('wasm engine crash'));

    const wasmPath = path.join('/core', 'rulesets', 'opa', 'policy.wasm');
    fs.setFile(wasmPath, `fake-wasm-error-${++wasmCounter}`);

    const results = await evaluator.evaluateAll([mockRule], ctx);
    expect(results).toHaveLength(1);
    expect(results[0].result).toBe('failed');
    expect(results[0].message).toMatch(/OPA engine error — enforcement blocked/);
    expect(results[0].message).toMatch(/wasm engine crash/);
  });

  it('should evaluate rules using the loaded Wasm policy if present and schema passes', async () => {
    const wasmPath = path.join('/core', 'rulesets', 'opa', 'policy.wasm');
    const schemaPath = path.join('/core', 'rulesets', 'opa', 'schemas', 'version-pinning.input.schema.json');
    
    // Write fake wasm bytes and valid schema
    fs.setFile(wasmPath, `fake-wasm-valid-${++wasmCounter}`);
    fs.setFile(schemaPath, JSON.stringify({
      type: 'object',
      properties: {
        satellite: { type: 'object' }
      }
    }));
    
    const results = await evaluator.evaluateAll([mockRule], ctx);
    
    expect(results).toHaveLength(1);
    expect(results[0].result).toBe('failed');
    expect(results[0].message).toContain('Caret pinning not allowed');
  });

  it('should fail validation if input schema validation fails', async () => {
    const wasmPath = path.join('/core', 'rulesets', 'opa', 'policy.wasm');
    const schemaPath = path.join('/core', 'rulesets', 'opa', 'schemas', 'version-pinning.input.schema.json');
    
    fs.setFile(wasmPath, `fake-wasm-schema-${++wasmCounter}`);
    // Require a field that doesn't exist on standard input builder output to force failure
    fs.setFile(schemaPath, JSON.stringify({
      type: 'object',
      required: ['nonExistentRequiredField']
    }));
    
    const results = await evaluator.evaluateAll([mockRule], ctx);

    expect(results).toHaveLength(1);
    expect(results[0].result).toBe('failed');
    expect(results[0].message).toContain('OPA Input Schema Validation Failed');
    expect(results[0].message).toContain('must have required property');
  });

  // --- GT-382: context-aware policies emit namespaced ids (DOD-*/CB-*/PG-*) that
  // never equal the path-derived rule id (opa-dod/...). A gate rule referencing the
  // policy file owns ALL of that policy's violations — matched by prefix. -----------

  const wasmPath = path.join('/core', 'rulesets', 'opa', 'policy.wasm');
  const sdlcRule = (id: string): NormalizedRule => ({
    id,
    severity: 'MUST',
    category: 'sdlc', // no sdlc.input.schema.json → schema validation skipped
    title: id,
    description: 'gate artifact rule',
    blocking: true,
    sourceFile: 'gate',
  });
  const withViolations = (vs: Array<{ id: string; message: string }>) => {
    const { loadPolicy } = require('@open-policy-agent/opa-wasm');
    (loadPolicy as jest.Mock).mockResolvedValueOnce({ evaluate: () => [{ result: vs }] });
    fs.setFile(wasmPath, `fake-wasm-viol-${++wasmCounter}`);
  };

  it('GT-382: opa-dod rule FAILS when the dod policy emits a DOD-* violation', async () => {
    withViolations([{ id: 'DOD-02', message: 'Test coverage must be >= 80%' }]);
    const results = await evaluator.evaluateAll([sdlcRule('opa-dod')], ctx);
    expect(results[0].result).toBe('failed');
    expect(results[0].message).toContain('coverage');
  });

  it('GT-382: opa-dod rule PASSES when no DOD-* violation is emitted (no false positive)', async () => {
    withViolations([{ id: 'GOV-001', message: 'unrelated' }]);
    const results = await evaluator.evaluateAll([sdlcRule('opa-dod')], ctx);
    expect(results[0].result).toBe('passed');
  });

  it('GT-382: opa-compliance-baseline rule FAILS on a CB-* violation', async () => {
    withViolations([{ id: 'CB-01', message: 'Agnostic Baseline missing' }]);
    const results = await evaluator.evaluateAll([sdlcRule('opa-compliance-baseline')], ctx);
    expect(results[0].result).toBe('failed');
  });

  it('GT-382: opa-phase-gates rule FAILS on a PG-* violation', async () => {
    withViolations([{ id: 'PG-EVIDENCE-MISSING', message: 'mandatory artifact missing' }]);
    const results = await evaluator.evaluateAll([sdlcRule('opa-phase-gates')], ctx);
    expect(results[0].result).toBe('failed');
  });

  it('GT-382: non-context-aware rules keep EXACT id matching (prefix map does not leak)', async () => {
    // A DOD-* violation must NOT satisfy an unrelated exact-id rule.
    withViolations([{ id: 'DOD-02', message: 'coverage' }]);
    const results = await evaluator.evaluateAll([sdlcRule('DEP-01')], ctx);
    expect(results[0].result).toBe('passed');
  });
});


/**
 * GT-688 AC5 — the criterion is "a policy can discriminate on a topology present
 * in the composition". `opa-wasm-composition.spec.ts` already proves `TPC-01`
 * fires in the compiled bundle for `event-driven` and stays silent without it.
 * What was missing is the last hop: the evaluator has to ATTRIBUTE that
 * violation to the gate rule that referenced the policy, and it could not.
 *
 * Before the entry existed, this case returned `passed` — the policy fired, the
 * violation matched no rule, and the run reported conformance over it.
 */
describe('TPC-01 reaches the verdict · GT-688 AC5', () => {
  const wasmMock = require('@open-policy-agent/opa-wasm');

  const tpcRule: NormalizedRule = {
    id: 'opa-topology-composition',
    severity: 'MUST',
    category: 'version-pinning', // any category with no input schema on the mock fs
    title: 'Topology composition',
    description: 'Gate rule referencing rulesets/opa/topology-composition.rego',
    blocking: true,
    sourceFile: 'gate.json',
  };

  it('ATTRIBUTES a TPC-01 violation to the rule that referenced the policy', async () => {
    const fs = createMockFileSystem();
    const logger = createMockLogger();
    fs.setFile(path.join('/core', 'rulesets', 'opa', 'policy.wasm'), 'fake-wasm-tpc');
    (wasmMock.loadPolicy as jest.Mock).mockResolvedValueOnce({
      evaluate: () => [{ result: [{ id: 'TPC-01', message: 'event-driven confirmed without an outbox' }] }],
    });

    const results = await new OpaEvaluator(fs, logger).evaluateAll([tpcRule], {
      satellitePath: '/satellite',
      corePath: '/core',
    });

    expect(results[0].result).toBe('failed');
    expect(results[0].message).toMatch(/event-driven confirmed without an outbox/);
  });

  it('stays PASSED when the policy emits nothing', async () => {
    const fs = createMockFileSystem();
    const logger = createMockLogger();
    fs.setFile(path.join('/core', 'rulesets', 'opa', 'policy.wasm'), 'fake-wasm-tpc-clean');
    (wasmMock.loadPolicy as jest.Mock).mockResolvedValueOnce({ evaluate: () => [{ result: [] }] });

    const results = await new OpaEvaluator(fs, logger).evaluateAll([tpcRule], {
      satellitePath: '/satellite',
      corePath: '/core',
    });

    expect(results[0].result).toBe('passed');
  });
});

/**
 * GT-693 — attribution is now DERIVED, not listed.
 *
 * The test this replaces pinned 27 policy names that the hand-maintained prefix
 * table did not cover, so that the rot at least failed loudly. Its premise is gone:
 * `main.rego` tags every aggregated violation with the policy that emitted it,
 * using exactly the id `deriveRuleId` builds from that policy's path, so a new
 * policy is attributed the moment it is aggregated and no list needs updating.
 *
 * What replaces it is the invariant that makes that true, asserted against the
 * real files: every aggregation rule carries a tag, and every tag equals the
 * derived id of the file declaring the package it aggregates. Adding an import to
 * `main.rego` without a tag — the one way to re-create the defect — fails here.
 */
describe('every policy in the bundle is attributable · GT-693', () => {
  const OPA_DIR = path.resolve(__dirname, '../../../../../../rulesets/opa');
  const MAIN = path.join(OPA_DIR, 'main.rego');

  /** `deriveRuleId`'s transform, from `satellite-evaluation-pipeline.service.ts`. */
  const deriveRuleId = (relPath: string) =>
    relPath.replace(/^.*rulesets\//, '').replace(/\.rego$/, '').replace(/[^a-zA-Z0-9_-]/g, '-');

  function packageToFile(): Map<string, string> {
    const out = new Map<string, string>();
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) { walk(full); continue; }
        if (!entry.name.endsWith('.rego')) continue;
        const pkg = fs.readFileSync(full, 'utf8').split('\n').find((l) => l.startsWith('package '));
        if (pkg) out.set(pkg.slice('package '.length).trim(), full);
      }
    };
    walk(OPA_DIR);
    return out;
  }

  const main = () => fs.readFileSync(MAIN, 'utf8');
  const imports = () =>
    [...main().matchAll(/^import data\.evolith\.([\w.]+)\.violations as (\w+)$/gm)]
      .map((m) => ({ pkg: m[1], alias: m[2] }));
  const aggregations = () =>
    [...main().matchAll(/^violations contains (\{[^}]*\}|v) if \{\n\tv := (\w+)\[_\]\n\}$/gm)]
      .map((m) => ({ head: m[1], alias: m[2] }));

  it('reads the real bundle, so an empty scan cannot pass this vacuously', () => {
    expect(imports().length).toBeGreaterThanOrEqual(30);
    expect(aggregations().length).toBe(imports().length);
  });

  it('EVERY aggregated policy carries provenance — an untagged one is the old defect', () => {
    const untagged = aggregations().filter((a) => !a.head.includes('"policy"')).map((a) => a.alias);
    expect(untagged).toEqual([]);
  });

  it("every tag equals the id `deriveRuleId` builds from that policy's own path", () => {
    const files = packageToFile();
    const wrong: string[] = [];
    for (const { pkg, alias } of imports()) {
      const file = files.get(`evolith.${pkg}`);
      expect([pkg, file !== undefined]).toEqual([pkg, true]);
      const expected = deriveRuleId(file!);
      const agg = aggregations().find((a) => a.alias === alias);
      const tag = agg?.head.match(/"policy":\s*"([^"]+)"/)?.[1];
      if (tag !== expected) wrong.push(`${alias}: tagged ${tag ?? '<none>'}, derives to ${expected}`);
    }
    expect(wrong).toEqual([]);
  });

  /**
   * The projection in `main.rego` is `{"id": v.id, "message": v.message, "policy": …}`,
   * written by hand because the compiled wasm dispatches too few builtins for
   * `object.union` (guard 55). That makes it lossy by construction: whatever an
   * aggregated policy emits beyond those two fields is dropped, and nothing in the
   * bundle says so.
   *
   * `main.rego` used to state the licence for it in prose — "all 251 violation
   * literals carry those two fields and nothing else" — and BOTH halves had rotted:
   * the corpus is 266 literals, and one of them (`TPC-01`) carries five fields. This
   * recomputes both from the real files so the next divergence is a red test rather
   * than a comment nobody re-measures.
   */
  describe('the aggregated corpus is the shape this projection assumes · GT-693', () => {
    /** Violation literals whose top-level keys are known to exceed `{id, message}`. */
    const KNOWN_WIDE = ['TPC-01'];

    /** 251 -> 266 on 2026-08-16: the prose figure was never re-measured after the
     *  policies added since GT-693 were aggregated. Recomputed here, so it cannot
     *  silently drift again — a policy added WITH its aggregation moves this number
     *  and the diff shows the new rules; a policy added without one fails the
     *  `aggregations().length === imports().length` assertion above instead.
     *
     *  266 -> 274 on 2026-08-16 (GT-675): `sdlc/coverage.rego` was compiled into the
     *  bundle and never imported by `main.rego`, so its eight literals sat outside
     *  the aggregation. Wiring it closed the gap between "aggregated" (266) and "all
     *  non-test" (274) exactly — which is the evidence that it was the ONLY policy
     *  in that state. */
    const PINNED_LITERAL_COUNT = 274;

    /** Every `{...}` object literal a policy uses as a violation, head or body. */
    function violationLiterals(text: string): string[] {
      const out: string[] = [];
      // Heads (`violations contains {…} if {`) and bodies (`v := {…}` inside a
      // `violations contains v if {` rule) both matter: phase-gates.rego builds its
      // three through a variable, and a head-only scan would undercount by three.
      const starts = [
        ...text.matchAll(/^violations contains\s+(?=\{)/gm),
        ...text.matchAll(/^\t+v := (?=\{"id")/gm),
      ].map((m) => text.indexOf('{', m.index! + m[0].length - 1));
      for (const start of starts) {
        let depth = 0;
        let inString = false;
        for (let i = start; i < text.length; i++) {
          const c = text[i];
          if (inString) {
            if (c === '\\') i++;
            else if (c === '"') inString = false;
            continue;
          }
          if (c === '"') inString = true;
          else if (c === '{' || c === '[' || c === '(') depth++;
          else if (c === '}' || c === ']' || c === ')') {
            depth--;
            if (depth === 0) {
              out.push(text.slice(start, i + 1));
              break;
            }
          }
        }
      }
      return out;
    }

    /** Keys at nesting level 1 — `sprintf` arguments and nested objects excluded. */
    function topLevelKeys(literal: string): string[] {
      const keys: string[] = [];
      let depth = 0;
      // No `inString` state: the `"` branch below consumes the whole string by
      // jumping to its closing quote, so a separate flag was never assigned `true`
      // and its block was unreachable. CodeQL flagged it as a useless conditional and
      // was right -- removed rather than silenced.
      for (let i = 0; i < literal.length; i++) {
        const c = literal[i];
        if (c === '"') {
          const close = literal.slice(i + 1).search(/(?<!\\)"/) + i + 1;
          const after = literal.slice(close + 1).match(/^\s*:/);
          if (after && depth === 1) keys.push(literal.slice(i + 1, close));
          i = close;
          continue;
        }
        if (c === '{' || c === '[' || c === '(') depth++;
        else if (c === '}' || c === ']' || c === ')') depth--;
      }
      return keys;
    }

    const corpus = () => {
      const files = packageToFile();
      return imports().map(({ pkg }) => {
        const file = files.get(`evolith.${pkg}`)!;
        return { file, literals: violationLiterals(fs.readFileSync(file, 'utf8')) };
      });
    };

    it('recomputes the literal count the projection is written against', () => {
      const total = corpus().reduce((n, { literals }) => n + literals.length, 0);
      expect(total).toBe(PINNED_LITERAL_COUNT);
    });

    it('finds a literal in every aggregated policy — a mis-parse would read as zero', () => {
      const empty = corpus().filter(({ literals }) => literals.length === 0).map(({ file }) => file);
      expect(empty).toEqual([]);
    });

    it('only the KNOWN_WIDE ids carry fields this projection would drop', () => {
      const wide: string[] = [];
      for (const { file, literals } of corpus()) {
        for (const literal of literals) {
          const keys = topLevelKeys(literal);
          const id = literal.match(/"id":\s*"([^"]+)"/)?.[1] ?? '<computed>';
          const extra = keys.filter((k) => k !== 'id' && k !== 'message');
          if (extra.length > 0 && !KNOWN_WIDE.includes(id)) {
            wide.push(`${path.basename(file)}:${id} also emits ${extra.join(', ')}`);
          }
        }
      }
      expect(wide).toEqual([]);
    });

    it('TPC-01 IS one of them — the exception is real, not a stale allowance', () => {
      const tpc = corpus()
        .flatMap(({ literals }) => literals)
        .find((l) => l.includes('"TPC-01"'));
      expect(topLevelKeys(tpc!).sort()).toEqual(['blocking', 'id', 'message', 'severity', 'title']);
    });

    /**
     * The OTHER number this gap states in prose, pinned for the same reason.
     *
     * GT-693's board row said "10 of 203", the AC4 comment above said 197, and the
     * real answer on 2026-08-16 was 196 — three figures for one measurement, none of
     * them re-derived since the day it was written. The collision COUNT was the only
     * part both got right, and it is the part the gap actually turns on, so it is
     * asserted by construction here rather than restated anywhere.
     *
     * 196 -> 203 the same day (GT-675): `sdlc/coverage.rego`'s seven `QT-*` ids
     * joined the aggregated corpus when `main.rego` finally imported it. The board's
     * long-standing "203" turns out to have been right about the SIZE of the corpus
     * and wrong about it being reachable — seven of those ids could not fire.
     */
    it('recomputes the distinct-id count and which ids two policies both emit', () => {
      const byId = new Map<string, Set<string>>();
      for (const { file, literals } of corpus()) {
        for (const literal of literals) {
          const id = literal.match(/"id":\s*"([^"]+)"/)?.[1];
          if (id) byId.set(id, (byId.get(id) ?? new Set()).add(path.basename(file)));
        }
      }
      const collide = [...byId.entries()].filter(([, files]) => files.size > 1).map(([id]) => id);
      expect(byId.size).toBe(203);
      expect(collide.sort()).toEqual([
        'CLI-RR-01', 'CLI-RR-02', 'CLI-RR-03', 'CLI-RR-04', 'CLI-RR-05',
        'TAX-05', 'TAX-06', 'TAX-07', 'TAX-08', 'TAX-11',
      ]);
    });
  });
});

/**
 * GT-693 AC4 — the two id ranges that no id-based scheme can resolve.
 *
 * `CLI-RR-01..05` are emitted by BOTH `cli-readiness` and `cli-release-readiness`;
 * `TAX-05`, `06`, `07`, `08` and `11` by both `taxonomy` and `repository-taxonomy`.
 * 10 of the corpus's **196** distinct ids collide — recounted 2026-08-16 (196 distinct
 * ids then, 203 once GT-675 made `sdlc/coverage.rego` reachable), when the board said
 * 203 and this comment said 197 and neither had been re-measured. (The
 * TAX side was also written `TAX-05..11`, a range that reads as seven; `TAX-09` and
 * `TAX-10` do not collide.) Under the old prefix scheme a gate referencing one of them would have
 * claimed the other's findings and reported them under the wrong rule — a verdict
 * that names the wrong policy is worse than a missing one, because it sends the
 * operator to the wrong file.
 */
describe('colliding ids resolve to the policy that emitted them · GT-693 AC4', () => {
  const readiness = { id: 'CLI-RR-01', message: 'from cli-readiness', policy: 'opa-cli-readiness' };
  const release = { id: 'CLI-RR-01', message: 'from cli-release-readiness', policy: 'opa-cli-release-readiness' };

  it('attributes each to its own policy and NOT to the other', () => {
    expect(violationBelongsToRule(readiness, 'opa-cli-readiness')).toBe(true);
    expect(violationBelongsToRule(readiness, 'opa-cli-release-readiness')).toBe(false);
    expect(violationBelongsToRule(release, 'opa-cli-release-readiness')).toBe(true);
    expect(violationBelongsToRule(release, 'opa-cli-readiness')).toBe(false);
  });

  it('does the same for the TAX- range', () => {
    const tax = { id: 'TAX-05', message: 'x', policy: 'opa-taxonomy' };
    expect(violationBelongsToRule(tax, 'opa-taxonomy')).toBe(true);
    expect(violationBelongsToRule(tax, 'opa-repository-taxonomy')).toBe(false);
  });

  it('falls back to the legacy scheme ONLY when a violation carries no provenance', () => {
    // A bundle compiled before GT-693. The four legacy entries still work…
    expect(violationBelongsToRule({ id: 'DOD-01', message: 'x' }, 'opa-dod')).toBe(true);
    // …and everything else still fails to attribute, which is the defect this
    // fallback deliberately does NOT paper over: a stale wasm must not look healthy.
    expect(violationBelongsToRule({ id: 'DEP-01', message: 'x' }, 'opa-version-pinning')).toBe(false);
  });
});

/**
 * GT-693 AC2 — a violation that no evaluated rule claims must be SURFACED, not
 * dropped. Before this, `violations.filter(...)` simply matched nothing and the
 * finding ceased to exist: there was no way, from any output, to tell "the policy
 * found nothing" apart from "the policy found something and we lost it".
 *
 * Reported at debug rather than warn on purpose. For a partial rule selection most
 * violations legitimately belong to policies the run never asked about, so warning
 * would fire on every healthy run and be muted within a week. What AC2 requires is
 * that the information EXIST and name its policy, which it now does.
 */
describe('an unclaimed violation is named, not dropped · GT-693 AC2', () => {
  const wasmMock = require('@open-policy-agent/opa-wasm');

  const ruleFor = (id: string): NormalizedRule => ({
    id, severity: 'MUST', category: 'version-pinning', title: id,
    description: 'gate rule', blocking: true, sourceFile: 'gate.json',
  });

  it('names the orphan AND the policy that emitted it', async () => {
    const fs = createMockFileSystem();
    const logger = createMockLogger();
    fs.setFile(path.join('/core', 'rulesets', 'opa', 'policy.wasm'), 'fake-wasm-orphan');
    (wasmMock.loadPolicy as jest.Mock).mockResolvedValueOnce({
      evaluate: () => [{ result: [
        { id: 'DEP-01', message: 'claimed', policy: 'opa-version-pinning' },
        { id: 'MTN-04', message: 'nobody asked about this one', policy: 'opa-multi-tenancy' },
      ] }],
    });

    const results = await new OpaEvaluator(fs, logger).evaluateAll(
      [ruleFor('opa-version-pinning')],
      { satellitePath: '/satellite', corePath: '/core' },
    );

    // The rule that WAS asked about gets its own violation and only its own.
    expect(results[0].result).toBe('failed');
    expect(results[0].message).toBe('claimed');

    const debug = logger.getLogsByLevel('DEBUG').map((l) => l.message).join(' ');
    expect(debug).toMatch(/matched no evaluated rule/);
    expect(debug).toMatch(/opa-multi-tenancy: MTN-04/);
    // …and it must NOT claim the one that was attributed.
    expect(debug).not.toMatch(/DEP-01/);
  });

  it('says nothing when every violation found an owner', async () => {
    const fs = createMockFileSystem();
    const logger = createMockLogger();
    fs.setFile(path.join('/core', 'rulesets', 'opa', 'policy.wasm'), 'fake-wasm-no-orphan');
    (wasmMock.loadPolicy as jest.Mock).mockResolvedValueOnce({
      evaluate: () => [{ result: [{ id: 'DEP-01', message: 'claimed', policy: 'opa-version-pinning' }] }],
    });

    await new OpaEvaluator(fs, logger).evaluateAll(
      [ruleFor('opa-version-pinning')],
      { satellitePath: '/satellite', corePath: '/core' },
    );

    expect(logger.getLogsByLevel('DEBUG').map((l) => l.message).join(' ')).not.toMatch(/matched no evaluated rule/);
  });
});

/**
 * GT-700 — a regression GT-693 shipped, found by an adversarial probe on GT-675.
 *
 * GT-693 gave every aggregated violation a `policy` tag so a GATE rule referencing
 * `rulesets/opa/<file>.rego` could claim it. The predicate was written as a
 * short-circuit:
 *
 *     if (typeof provenance === 'string') return provenance === ruleId;
 *     ...
 *     return violation.id === ruleId;      // ← became unreachable
 *
 * Because `main.rego` now tags EVERY violation, the exact-id branch is dead code.
 * A corpus rule stopped being able to claim the violation that carries its own id:
 * `ACL-02` no longer matches `{ id: 'ACL-02', policy: 'opa-anti-corruption-layer' }`.
 *
 * MEASURED: 184 corpus rules are decidable by exact id from the shipped policies, and
 * all 184 lost their attribution the day the tag landed. The whole-corpus OPA run
 * reports 4 issues where the native engine reports 112.
 *
 * The two claims are ADDITIVE, not alternative. One violation legitimately answers to
 * two different rules: the corpus rule that shares its id, and the gate rule that
 * pulled the policy in. Making provenance exclusive silently deleted the first.
 */
describe('provenance ADDS a claimant, it does not replace one · GT-700', () => {
  const tagged = { id: 'ACL-02', message: 'x', policy: 'opa-anti-corruption-layer' };

  it('a CORPUS rule still claims the violation carrying its own id', () => {
    // This is what GT-693 broke: before the tag existed, exact-id matching worked.
    expect(violationBelongsToRule(tagged, 'ACL-02')).toBe(true);
  });

  it('and the GATE rule that pulled in the policy still claims it too', () => {
    expect(violationBelongsToRule(tagged, 'opa-anti-corruption-layer')).toBe(true);
  });

  it('a rule that is neither claims nothing', () => {
    expect(violationBelongsToRule(tagged, 'MTN-01')).toBe(false);
    expect(violationBelongsToRule(tagged, 'opa-multi-tenancy')).toBe(false);
  });

  it('an untagged violation is unaffected — legacy bundles keep working', () => {
    expect(violationBelongsToRule({ id: 'ACL-02', message: 'x' }, 'ACL-02')).toBe(true);
    expect(violationBelongsToRule({ id: 'DOD-01', message: 'x' }, 'opa-dod')).toBe(true);
  });
});

/**
 * GT-675 — the engine gets the third outcome its own type already declared.
 *
 * Before this, `OpaEvaluator` had no `skipped` path at all: `grep -c skipped`
 * returned 0 here against 3 in `native-evaluator.ts`, while
 * `RuleEvaluationOutcome` declared `'passed' | 'failed' | 'skipped' | 'errored'`.
 * "No violation matched" was read as conformance, so a rule no policy decides came
 * back `passed`.
 *
 * Measured on this corpus the day it was fixed: whole-corpus OPA moved from
 * `checked 354 / skipped 0 / 51 issues` to `checked 187 / skipped 167 / 177
 * issues`, and `validate --select src/rulesets/security/injection-prevention.rules.json
 * --engine opa` moved from `exit 0 / passed / checked 2 / skipped 0` to
 * `exit 2 / failed / skipped 2` — matching native exactly.
 */
describe('a rule the bundle cannot decide is skipped, never passed · GT-675', () => {
  const wasmMock = require('@open-policy-agent/opa-wasm');
  const wasmPath = path.join('/core', 'rulesets', 'opa', 'policy.wasm');
  const ctx: WorkspaceEvaluationContext = { satellitePath: '/satellite', corePath: '/core' };
  let seq = 0;

  const rule = (id: string): NormalizedRule => ({
    id,
    severity: 'MUST',
    category: 'governance',
    title: `rule ${id}`,
    description: '',
    blocking: true,
    sourceFile: 'rules.json',
  });

  /** A bundle that declares its scope, the way `compile-opa-wasm.mjs` now builds it. */
  function bundleDeclaring(declaredIds: string[] | null, violations: Array<Record<string, unknown>> = []) {
    const fs = createMockFileSystem();
    const logger = createMockLogger();
    fs.setFile(wasmPath, `fake-wasm-gt675-${++seq}`);
    (wasmMock.loadPolicy as jest.Mock).mockResolvedValueOnce({
      entrypoints: declaredIds === null
        ? { 'evolith/main/violations': 0 }
        : { 'evolith/main/violations': 0, 'evolith/manifest/declared_rule_ids': 2 },
      evaluate: (_input: unknown, entrypoint?: string | number) =>
        entrypoint === DECLARED_RULE_IDS_ENTRYPOINT
          ? [{ result: declaredIds }]
          : [{ result: violations }],
    });
    return { evaluator: new OpaEvaluator(fs, logger), logger };
  }

  it('(a) a rule NO policy emits comes back skipped, with the reason', async () => {
    const { evaluator } = bundleDeclaring(['ACL-01', 'ACL-02']);

    const [result] = await evaluator.evaluateAll([rule('SEC-INJ-01')], ctx);

    expect(result.result).toBe('skipped');
    expect(result.evaluability).toBe('no-policy-in-bundle');
    expect(result.message).toMatch(/No reachable policy in the compiled OPA bundle decides 'SEC-INJ-01'/);
    // The number is published so the reader can tell "small bundle" from "broken bundle".
    expect(result.message).toMatch(/declares 2 rule id\(s\)/);
  });

  it('(b) a rule whose policy EXISTS but did not fire comes back passed, not skipped', async () => {
    // The case the original acceptance criterion would have missed: the bundle can
    // decide this rule and found nothing wrong. That is a real verdict.
    const { evaluator } = bundleDeclaring(['ACL-01', 'ACL-02']);

    const [result] = await evaluator.evaluateAll([rule('ACL-01')], ctx);

    expect(result.result).toBe('passed');
    expect(result.evaluability).toBeUndefined();
  });

  it('a declared rule that DID fire is still failed — the skip path does not swallow violations', async () => {
    const { evaluator } = bundleDeclaring(
      ['ACL-01'],
      [{ id: 'ACL-01', message: 'adapter skipped schema validation', policy: 'opa-anti-corruption-layer' }],
    );

    const [result] = await evaluator.evaluateAll([rule('ACL-01')], ctx);

    expect(result.result).toBe('failed');
    expect(result.message).toMatch(/adapter skipped schema validation/);
  });

  it('a bundle that cannot declare its scope keeps the old behaviour and SAYS SO', async () => {
    // A `policy.wasm` compiled before this entrypoint existed. Silently
    // reclassifying 234 rules against an unknown bundle would be its own false
    // claim, so the fallback is the previous behaviour plus a warning — never a
    // silent one.
    const { evaluator, logger } = bundleDeclaring(null);

    const [result] = await evaluator.evaluateAll([rule('SEC-INJ-01')], ctx);

    expect(result.result).toBe('passed');
    expect(logger.getLogsByLevel('WARN').map((l: any) => l.message ?? String(l)).join(' ')).toMatch(/predates GT-675/);
  });

  it('an empty declaration is treated as unknown, not as "decides nothing"', async () => {
    // Otherwise a build that produced a broken manifest would turn every rule
    // skipped and read as a coverage collapse rather than as a broken build.
    const { evaluator, logger } = bundleDeclaring([]);

    const [result] = await evaluator.evaluateAll([rule('ACL-01')], ctx);

    expect(result.result).toBe('passed');
    expect(logger.getLogsByLevel('WARN').map((l: any) => l.message ?? String(l)).join(' ')).toMatch(/declared an empty rule-id set/);
  });
});

/**
 * GT-716 AC1 — an absent fact is not a verdict.
 *
 * Before this, a rule whose policy read a facet the run never supplied came back
 * DECIDED: `not input.adapter.schemaValidated` fired (`failed`), `input.satellite.git.x`
 * never matched (`passed`). Measured on a satellite fresh from `init` the day the gap was
 * registered: 73 of the 76 rules only the OPA engine decided were exactly that, and
 * six of the run's eight verdict conflicts with the native engine. The bundle now states
 * what each rule reads (`rule_input_paths`, from the compiler's AST) and the evaluator
 * refuses to call an absent facet a verdict — while a facet the builder OBSERVED, or one
 * whose absence is a fact by design, still decides.
 */
describe('a rule whose fact this run did not supply is skipped, not decided · GT-716 AC1', () => {
  const wasmMock = require('@open-policy-agent/opa-wasm');
  const wasmPath = path.join('/core', 'rulesets', 'opa', 'policy.wasm');
  const ctx: WorkspaceEvaluationContext = { satellitePath: '/satellite', corePath: '/core' };
  let seq = 0;

  const rule = (id: string): NormalizedRule => ({
    id,
    severity: 'MUST',
    category: 'governance',
    title: `rule ${id}`,
    description: '',
    blocking: true,
    sourceFile: 'rules.json',
  });

  /** A bundle built the way `compile-opa-wasm.mjs` builds it since GT-716: ids AND what they read. */
  function bundle(opts: {
    declared: string[];
    inputs: Record<string, string[]> | null;
    violations?: Array<Record<string, unknown>>;
  }) {
    const fs = createMockFileSystem();
    const logger = createMockLogger();
    fs.setFile(wasmPath, `fake-wasm-gt716-${++seq}`);
    const entrypoints: Record<string, number> = { 'evolith/main/violations': 0, [DECLARED_RULE_IDS_ENTRYPOINT]: 2 };
    if (opts.inputs !== null) entrypoints[RULE_INPUT_PATHS_ENTRYPOINT] = 3;
    (wasmMock.loadPolicy as jest.Mock).mockResolvedValueOnce({
      entrypoints,
      evaluate: (_input: unknown, entrypoint?: string | number) => {
        if (entrypoint === DECLARED_RULE_IDS_ENTRYPOINT) return [{ result: opts.declared }];
        if (entrypoint === RULE_INPUT_PATHS_ENTRYPOINT) return [{ result: opts.inputs }];
        return [{ result: opts.violations ?? [] }];
      },
    });
    return { evaluator: new OpaEvaluator(fs, logger), logger };
  }
  const fired = (id: string, policy: string) => ({ id, message: `${id} fired`, policy });
  const logged = (logger: any, level: string) =>
    logger.getLogsByLevel(level).map((l: any) => l.message ?? String(l)).join(' ');

  it('(a) a declared rule whose facet is absent is SKIPPED even though its policy fired', async () => {
    const { evaluator, logger } = bundle({
      declared: ['ACL-01'],
      inputs: { 'ACL-01': ['input.adapter.schemaValidated'] },
      violations: [fired('ACL-01', 'opa-anti-corruption-layer')],
    });

    const [result] = await evaluator.evaluateAll([rule('ACL-01')], ctx);

    expect(result.result).toBe('skipped');
    expect(result.evaluability).toBe('supplied-facet-absent');
    expect(result.message).toMatch(/reads `input\.adapter`/);
    expect(result.message).toMatch(/not a verdict about the repository/);
    // The violation raised on the missing premise is claimed, not reported as an orphan
    // of a rule the run never asked about.
    expect(logged(logger, 'DEBUG')).not.toMatch(/matched no evaluated rule/);
  });

  it('(b) …and one whose policy did NOT fire is skipped too, not passed', async () => {
    const { evaluator } = bundle({ declared: ['GIT-01'], inputs: { 'GIT-01': ['input.satellite.git.branchNameInvalid'] } });

    const [result] = await evaluator.evaluateAll([rule('GIT-01')], ctx);

    expect(result.result).toBe('skipped');
    expect(result.message).toMatch(/`input\.satellite\.git`/);
  });

  it('(c) the SAME rule is a real verdict once the caller supplies the facet — failed when it fires', async () => {
    const { evaluator } = bundle({
      declared: ['GIT-01'],
      inputs: { 'GIT-01': ['input.satellite.git.branchNameInvalid'] },
      violations: [fired('GIT-01', 'opa-gitflow-branching')],
    });

    const [result] = await evaluator.evaluateAll([rule('GIT-01')], {
      ...ctx,
      facts: { satellite: { git: { branchNameInvalid: true } } },
    });

    expect(result.result).toBe('failed');
  });

  it('(c′) …and passed when it does not — a facet supplied as `false` is still supplied', async () => {
    const { evaluator } = bundle({ declared: ['GIT-01'], inputs: { 'GIT-01': ['input.satellite.git.branchNameInvalid'] } });

    const [result] = await evaluator.evaluateAll([rule('GIT-01')], {
      ...ctx,
      facts: { satellite: { git: { branchNameInvalid: false } } },
    });

    expect(result.result).toBe('passed');
  });

  it('(c″) a bundle with declared ids but NO input table reports, but never as a verdict (ADR-0131)', async () => {
    // GT-675 bundles that predate GT-716 cannot say what a rule reads, so an absent
    // facet looks exactly like a passing one. The outcome is kept for the OPA run;
    // `notAVerdict` stops it from replacing a native skip under the fallback.
    const quiet = bundle({ declared: ['GIT-01'], inputs: null });
    const [passed] = await quiet.evaluator.evaluateAll([rule('GIT-01')], ctx);
    expect(passed).toMatchObject({ result: 'passed', notAVerdict: true });

    const loud = bundle({ declared: ['CICD-03'], inputs: null, violations: [fired('CICD-03', 'opa-ci')] });
    const [failed] = await loud.evaluator.evaluateAll([rule('CICD-03')], ctx);
    expect(failed).toMatchObject({ result: 'failed', notAVerdict: true });
  });

  it('(c‴) with both tables a supplied facet is a verdict: no `notAVerdict` either way', async () => {
    const facts = { satellite: { git: { branchNameInvalid: true } } };
    const loud = bundle({
      declared: ['GIT-01'],
      inputs: { 'GIT-01': ['input.satellite.git.branchNameInvalid'] },
      violations: [fired('GIT-01', 'opa-gitflow-branching')],
    });
    const [failed] = await loud.evaluator.evaluateAll([rule('GIT-01')], { ...ctx, facts });
    expect(failed.result).toBe('failed');
    expect(failed.notAVerdict).toBeUndefined();

    const quiet = bundle({ declared: ['GIT-01'], inputs: { 'GIT-01': ['input.satellite.git.branchNameInvalid'] } });
    const [passed] = await quiet.evaluator.evaluateAll([rule('GIT-01')], { ...ctx, facts });
    expect(passed.result).toBe('passed');
    expect(passed.notAVerdict).toBeUndefined();
  });

  it('(e) ADR-0132: a SUPPLIED facet is judged field by field — an omitted field keeps its rule skipped', async () => {
    // A forge collector established branch naming but not tags. GIT-04 reads the field it
    // omitted; reading `undefined` as "no violation" would be a pass nobody earned.
    const { evaluator } = bundle({
      declared: ['GIT-01', 'GIT-04'],
      inputs: { 'GIT-01': ['input.satellite.git.branchNameInvalid'], 'GIT-04': ['input.satellite.git.releaseTagInvalid'] },
      violations: [fired('GIT-01', 'opa-gitflow-branching')],
    });

    const [git01, git04] = await evaluator.evaluateAll([rule('GIT-01'), rule('GIT-04')], {
      ...ctx,
      facts: { satellite: { git: { branchNameInvalid: true } } },
    });

    expect(git01.result).toBe('failed');
    expect(git04).toMatchObject({ result: 'skipped', evaluability: 'supplied-facet-absent' });
    expect(git04.message).toMatch(/`input\.satellite\.git\.releaseTagInvalid`/);
  });

  it('(e) ADR-0133: a verdict resting only on supplied facets says so; one that reads an observed facet does not', async () => {
    const { evaluator } = bundle({
      declared: ['TPY-05', 'MIXED'],
      inputs: {
        'TPY-05': ['input.satellite.testing.businessLogicCoverage'],
        MIXED: ['input.satellite.testing.domainCoverage', 'input.satellite.files'],
      },
      violations: [fired('TPY-05', 'opa-testing-pyramid')],
    });

    const [tpy05, mixed] = await evaluator.evaluateAll([rule('TPY-05'), rule('MIXED')], {
      ...ctx,
      facts: { satellite: { testing: { businessLogicCoverage: 61, domainCoverage: 97 } } },
    });

    expect(tpy05).toMatchObject({ result: 'failed', premisesSupplied: true });
    expect(mixed.result).toBe('passed');
    expect(mixed.premisesSupplied).toBeUndefined();
    expect(readsOnlySuppliedFacets([], new Set(['input.satellite.testing']))).toBe(false);
  });

  it('(d) a facet the builder OBSERVES never blocks a verdict, whatever it observed', async () => {
    // `satellite.files` is always emitted (an empty listing is a fact) and
    // `satellite.packageJson` is `null` when there is none — both are answers.
    const { evaluator } = bundle({
      declared: ['INH-06', 'OBS-EVD-01'],
      inputs: {
        'INH-06': ['input.satellite.files', 'input.satellitePath'],
        'OBS-EVD-01': ['input.satellite.packageJson.dependencies'],
      },
      violations: [fired('INH-06', 'opa-governance')],
    });

    const results = await evaluator.evaluateAll([rule('INH-06'), rule('OBS-EVD-01')], ctx);

    expect(results.map((r) => r.result)).toEqual(['failed', 'passed']);
  });

  it('(e) a facet whose absence is a fact by design is evaluated, not skipped', async () => {
    // ADR-0111: "no evidence presented" and "an empty set" are the same verdict, on
    // both engines — skipping PEA-01 here would have moved a rule that agrees today.
    const { evaluator } = bundle({ declared: ['PEA-01'], inputs: { 'PEA-01': ['input.qualityEvidence', 'input.evaluationDate'] } });

    const [result] = await evaluator.evaluateAll([rule('PEA-01')], ctx);

    expect(result.result).toBe('passed');
    expect([...ABSENCE_IS_A_FACT]).toEqual(
      expect.arrayContaining(['input.qualityEvidence', 'input.evaluationDate', 'input.evidence', 'input.waiver']),
    );
  });

  it('(f) a bundle without the entrypoint keeps the old behaviour and SAYS SO', async () => {
    const { evaluator, logger } = bundle({
      declared: ['ACL-01'],
      inputs: null,
      violations: [fired('ACL-01', 'opa-anti-corruption-layer')],
    });

    const [result] = await evaluator.evaluateAll([rule('ACL-01')], ctx);

    expect(result.result).toBe('failed');
    expect(logged(logger, 'WARN')).toMatch(/predates GT-716/);
  });

  it('(g) a rule the bundle does not decide is still `no-policy-in-bundle`, not a facet problem', async () => {
    const { evaluator } = bundle({ declared: ['ACL-01'], inputs: { 'ACL-01': ['input.adapter.schemaValidated'] } });

    const [result] = await evaluator.evaluateAll([rule('SEC-INJ-01')], ctx);

    expect(result.result).toBe('skipped');
    expect(result.evaluability).toBe('no-policy-in-bundle');
  });

  describe('the facet of an input path', () => {
    it('is the first segment under input, or the second under the satellite/core containers', () => {
      expect(facetOfInputPath('input.adapter.schemaValidated')).toBe('input.adapter');
      expect(facetOfInputPath('input.satellite.git.branchNameInvalid')).toBe('input.satellite.git');
      expect(facetOfInputPath('input.core.cli.mcpServerSource')).toBe('input.core.cli');
      expect(facetOfInputPath('input.coverage_percentage')).toBe('input.coverage_percentage');
      expect(facetOfInputPath('input.satellite')).toBeNull();
      expect(facetOfInputPath('input')).toBeNull();
    });

    it('is present when the key exists, whatever its value — null, false and undefined are answers', () => {
      const input = { satellite: { files: [], packageJson: null, git: undefined }, adapter: false };
      expect(absentFacets(input, ['input.satellite.files', 'input.satellite.packageJson.x', 'input.satellite.git.y', 'input.adapter.z'])).toEqual([]);
      expect(absentFacets(input, [
        'input.satellite.multiTenancy.a',
        'input.user.id',
        'input.satellite.multiTenancy.b',
        'input.qualityEvidence', // absence is a fact — never reported
      ])).toEqual(['input.satellite.multiTenancy', 'input.user']);
    });

    it('judges a supplied Definition of Done field by field, and only when one was supplied', () => {
      const paths = ['input.context.dod', 'input.context.dod.coveragePercent'];
      const declared = { facts: { context: { dod: { reviewCount: 1 } } } };
      const input = { context: { tenant: 't', dod: { reviewCount: 1 } } };
      // A DoD that never states coverage has not stated it: DOD-02 stays unasked.
      expect(absentFacets(input, paths, suppliedFieldFacets(declared))).toEqual(['input.context.dod.coveragePercent']);
      const stated = { context: { dod: { reviewCount: 1, coveragePercent: 72 } } };
      expect(absentFacets(stated, paths, suppliedFieldFacets({ facts: { context: stated.context } }))).toEqual([]);
      // The builder's echo of the run (tenant, phase) is not a supplied DoD.
      expect(suppliedFieldFacets({ facts: { context: { tenant: 't' } } }).has('input.context.dod')).toBe(false);
      expect(suppliedFieldFacets({ facts: { context: { dod: {} } } }).has('input.context.dod')).toBe(false);
    });
  });
});
