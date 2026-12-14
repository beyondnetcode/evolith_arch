import * as fs from 'fs';
import * as fsp from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { PhaseGateValidatorService } from './phase-gate-validator.service';
import { EvidenceValidationResult } from './phase-gate-validator.types';
import { DirEntry, IFileSystem, ILogger } from '../../domain/interfaces';

/**
 * Gate F1 «Business Sign-Off» evaluated end to end against the REAL corpus:
 * the real gate-f1.json, the real artifact registry and the real schemas, read
 * through a real filesystem. Nothing about schema location is mocked, because
 * the two defects this suite pins were both invisible behind mocks:
 *
 *  1. The registry composed `schemaRef: 'src/rulesets/schema/<file>'`, which the
 *     evidence validator joined onto `<core>/rulesets/sdlc`, producing
 *     `<core>/rulesets/sdlc/src/rulesets/schema/<file>` — a path that exists in
 *     neither layout. Every artifact with a schema failed, valid or not.
 *  2. Markdown artifacts (`docs/prd.md`, …) went through `JSON.parse`, which a
 *     `.md` can never pass. Their schema fields live in the YAML frontmatter.
 *
 * Both corpus layouts are exercised: the monorepo (`<repo>/src/rulesets` next to
 * `<repo>/reference`) and the published package (`<pkg>/rulesets`).
 */

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..', '..', '..');

class NodeFileSystem implements IFileSystem {
  readFile(p: string): Promise<string> { return fsp.readFile(p, 'utf8'); }
  readFileBuffer(p: string): Promise<Buffer> { return fsp.readFile(p); }
  writeFile(p: string, content: string): Promise<void> { return fsp.writeFile(p, content); }
  async exists(p: string): Promise<boolean> { return fs.existsSync(p); }
  existsSync(p: string): boolean { return fs.existsSync(p); }
  async readJson<T = unknown>(p: string): Promise<T> { return JSON.parse(await fsp.readFile(p, 'utf8')) as T; }
  async writeJson(p: string, content: unknown): Promise<void> { await fsp.writeFile(p, JSON.stringify(content)); }
  async mkdir(p: string): Promise<void> { await fsp.mkdir(p, { recursive: true }); }
  async readdir(p: string): Promise<DirEntry[]> {
    const entries = await fsp.readdir(p, { withFileTypes: true });
    return entries.map(e => ({ name: e.name, isDirectory: () => e.isDirectory(), isFile: () => e.isFile() }));
  }
  readdirNames(p: string): Promise<string[]> { return fsp.readdir(p); }
  async copy(src: string, dest: string): Promise<void> { await fsp.copyFile(src, dest); }
  async ensureDir(p: string): Promise<void> { await fsp.mkdir(p, { recursive: true }); }
  async ensureFile(p: string): Promise<void> { await fsp.writeFile(p, '', { flag: 'a' }); }
  async stat(p: string): Promise<{ isDirectory: () => boolean; isFile: () => boolean }> {
    const s = await fsp.stat(p);
    return { isDirectory: () => s.isDirectory(), isFile: () => s.isFile() };
  }
  async remove(p: string): Promise<void> { await fsp.rm(p, { recursive: true, force: true }); }
}

const silentLogger: ILogger = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined };

const BUILD_VS_COMPOSE = {
  initiative: 'fixture-initiative',
  alternatives: [
    { name: 'Vendor X', kind: 'commercial', functionalCoverage: 'full' },
    { name: 'oss-y', kind: 'open-source', functionalCoverage: 'partial — missing reporting' },
  ],
  disposition: 'Integrate',
  threeYearCost: { currency: 'USD', totalCost: 120000, operatingBurden: '0.5 FTE ongoing' },
  licensing: { license: 'MIT', redistributionConstraints: 'none' },
  security: { tenantIsolation: 'row-level per tenant', dataOwnership: 'tenant-owned' },
  providerReplaceability: 'High — adapter behind an ACL port',
  proofOfConcept: { required: false },
};

const SUMMARY = 'A modular monolith with a relational store, deployed as an API and a worker behind ports.';

/** A Markdown artifact whose frontmatter satisfies technical-feasibility.schema.json. */
const TF_VALID = `---
initiativeId: "docs/discovery-canvas.md"
technicalSummary: "${SUMMARY}"
qualityAttributes:
  latencyMs: 300
  concurrencyRequestsSec: 50
  availabilitySla: "99.5%"
technicalConstraints:
  - "Authorised stack only"
approvalStatus: Approved
---
# Technical Feasibility

Body text is free-form and is not validated.
`;

/** Same artifact, but the numeric NFRs are still undecided. */
const TF_PENDING = `---
initiativeId: "docs/discovery-canvas.md"
technicalSummary: "${SUMMARY}"
qualityAttributes:
  latencyMs: "TBD — decision required (p95 target after the load test)"
  concurrencyRequestsSec: "TBD — decision required"
  availabilitySla: "99.5%"
technicalConstraints:
  - "Authorised stack only"
approvalStatus: Draft
---
# Technical Feasibility
`;

/** Frontmatter present but structurally wrong (missing required fields, wrong type). */
const TF_INVALID = `---
initiativeId: 42
qualityAttributes:
  latencyMs: 300
---
# Technical Feasibility
`;

/** No frontmatter at all. */
const NO_FRONTMATTER = `# Discovery Canvas

The fields are written as prose, so there is nothing to validate.
`;

async function writeSatellite(root: string, files: Record<string, string>): Promise<void> {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await fsp.writeFile(abs, content);
  }
}

function byArtifact(results: EvidenceValidationResult[], artifact: string): EvidenceValidationResult {
  const found = results.find(r => r.artifact === artifact);
  if (!found) throw new Error(`no evidence result for ${artifact}`);
  return found;
}

describe('Gate F1 evidence against the real corpus (schema path + Markdown frontmatter)', () => {
  let tmp: string;
  let packagedCore: string;

  beforeAll(async () => {
    tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'evolith-gate-f1-'));
    // Published-package layout: <pkg>/rulesets + <pkg>/reference.
    packagedCore = path.join(tmp, 'pkg');
    await fsp.mkdir(packagedCore, { recursive: true });
    await fsp.symlink(path.join(REPO_ROOT, 'src', 'rulesets'), path.join(packagedCore, 'rulesets'), 'dir');
    await fsp.symlink(path.join(REPO_ROOT, 'reference'), path.join(packagedCore, 'reference'), 'dir');
  });

  afterAll(async () => {
    await fsp.rm(tmp, { recursive: true, force: true });
  });

  const layouts: Array<[string, () => string]> = [
    ['monorepo layout (<repo>/src/rulesets)', () => REPO_ROOT],
    ['published layout (<pkg>/rulesets)', () => packagedCore],
  ];

  for (const [label, core] of layouts) {
    describe(label, () => {
      function service(): PhaseGateValidatorService {
        return new PhaseGateValidatorService(core(), { fileSystem: new NodeFileSystem(), logger: silentLogger });
      }

      it('accepts a valid JSON artifact (build-vs-compose) — defect 1: schema path', async () => {
        const sat = path.join(tmp, `json-${label.length}`);
        await writeSatellite(sat, { '.evolith/build-vs-compose.json': JSON.stringify(BUILD_VS_COMPOSE) });

        const result = byArtifact((await service().validateGate(1, sat)).evidenceResults, 'Build-versus-Compose Analysis');
        expect(result.found).toBe(true);
        expect(result.validationMessage).not.toContain('Schema file not found');
        expect(result.schemaValid).toBe(true);
        expect(result.passed).toBe(true);
        expect(result.evidenceStatus).toBe('valid');
      });

      it('still rejects an invalid JSON artifact', async () => {
        const sat = path.join(tmp, `json-bad-${label.length}`);
        const { disposition, ...noDisposition } = BUILD_VS_COMPOSE;
        void disposition;
        await writeSatellite(sat, { '.evolith/build-vs-compose.json': JSON.stringify(noDisposition) });

        const result = byArtifact((await service().validateGate(1, sat)).evidenceResults, 'Build-versus-Compose Analysis');
        expect(result.passed).toBe(false);
        expect(result.evidenceStatus).toBe('invalid');
        expect(result.validationMessage).toContain('schema validation failed');
        expect(result.validationMessage).toContain('disposition');
      });

      it('accepts a Markdown artifact whose frontmatter satisfies the schema — defect 2', async () => {
        const sat = path.join(tmp, `md-ok-${label.length}`);
        await writeSatellite(sat, { 'docs/technical-feasibility.md': TF_VALID });

        const result = byArtifact((await service().validateGate(1, sat)).evidenceResults, 'Technical Feasibility Canvas');
        expect(result.found).toBe(true);
        expect(result.schemaValid).toBe(true);
        expect(result.passed).toBe(true);
        expect(result.evidenceStatus).toBe('valid');
      });

      it('rejects a Markdown artifact whose frontmatter breaks the schema, naming the fields', async () => {
        const sat = path.join(tmp, `md-bad-${label.length}`);
        await writeSatellite(sat, { 'docs/technical-feasibility.md': TF_INVALID });

        const result = byArtifact((await service().validateGate(1, sat)).evidenceResults, 'Technical Feasibility Canvas');
        expect(result.passed).toBe(false);
        expect(result.evidenceStatus).toBe('invalid');
        expect(result.validationMessage).toContain('schema validation failed');
        expect(result.validationMessage).toContain('technicalSummary');
      });

      it('says plainly when a Markdown artifact has no frontmatter', async () => {
        const sat = path.join(tmp, `md-none-${label.length}`);
        await writeSatellite(sat, { 'docs/discovery-canvas.md': NO_FRONTMATTER });

        const result = byArtifact((await service().validateGate(1, sat)).evidenceResults, 'Discovery Canvas');
        expect(result.found).toBe(true);
        expect(result.passed).toBe(false);
        expect(result.evidenceStatus).toBe('invalid');
        expect(result.validationMessage).toMatch(/no YAML frontmatter/i);
      });

      it('fails a Markdown artifact with TBD numeric NFRs as PENDING, not as malformed, and lists the fields', async () => {
        const sat = path.join(tmp, `md-tbd-${label.length}`);
        await writeSatellite(sat, { 'docs/technical-feasibility.md': TF_PENDING });

        const result = byArtifact((await service().validateGate(1, sat)).evidenceResults, 'Technical Feasibility Canvas');
        // The gate is NOT relaxed: an undecided NFR is an unmet requirement.
        expect(result.passed).toBe(false);
        expect(result.schemaValid).toBe(false);
        // …but the reason is distinguishable from a broken artifact.
        expect(result.evidenceStatus).toBe('pending');
        expect(result.pendingFields).toEqual(
          expect.arrayContaining(['/qualityAttributes/latencyMs', '/qualityAttributes/concurrencyRequestsSec']),
        );
        expect(result.validationMessage).toMatch(/pending decision/i);
        expect(result.validationMessage).toContain('/qualityAttributes/latencyMs');
      });

      it('fails a TBD in a free-text field the schema accepts — schema-valid is not decided', async () => {
        const sat = path.join(tmp, `md-tbd-text-${label.length}`);
        await writeSatellite(sat, {
          'docs/technical-feasibility.md': TF_VALID.replace('"99.5%"', '"TBD — decision required (SLA with Business)"'),
        });

        const result = byArtifact((await service().validateGate(1, sat)).evidenceResults, 'Technical Feasibility Canvas');
        expect(result.passed).toBe(false);
        expect(result.evidenceStatus).toBe('pending');
        expect(result.pendingFields).toEqual(['/qualityAttributes/availabilitySla']);
      });
    });
  }
});
