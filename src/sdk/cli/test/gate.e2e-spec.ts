import { PromptService } from '../src/infrastructure/prompts/prompt.service';
import { MockPromptService } from './mock-prompt.service';
import { TestingModule } from '@nestjs/testing';
import { CommandTestFactory } from 'nest-commander-testing';
import { AppModule } from '../src/app.module';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import * as http from 'http';

// CommandTestFactory.run() returns void. Guard against process.exit so the
// test runner survives commands that exit non-zero (failed gates exit 1).
async function runCommand(instance: TestingModule, args: string[]): Promise<void> {
  const exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => undefined as never);
  try {
    await CommandTestFactory.run(instance, args);
  } catch (_err: unknown) {
    // swallow — assertions are made on captured stdout
  } finally {
    exitSpy.mockRestore();
  }
}

// Repo root = .../evolith. The taxonomy refactor (98a20dca) moved rulesets/
// under src/ but left reference/ at the repo root, so the two now live in
// different roots: `gate evaluate --core` needs <root>/reference/governance/
// sdlc/gates, while the ADR-0073 schemas live under <root>/src/rulesets/schema.
const REPO_ROOT = path.resolve(__dirname, '../../../..');
const PHASES = ['discovery', 'design', 'construction', 'qa', 'release'] as const;

function loadValidator(schemaFile: string) {
  const ajv = new Ajv({ allErrors: true, strict: false });
  addFormats(ajv);
  const schema = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'src', 'rulesets', 'schema', schemaFile), 'utf-8'),
  );
  return ajv.compile(schema);
}

describe('Gate Command (e2e) — ADR-0073 contract', () => {
  let commandInstance: TestingModule;
  let projectPath: string;
  let logSpy: jest.SpyInstance;

  const validateEnvelope = loadValidator('output-envelope.schema.json');
  const validateEvidence = loadValidator('gate-evidence.schema.json');

  function capturedJson(): Record<string, unknown> {
    const payload = logSpy.mock.calls.map(c => String(c[0])).join('\n');
    return JSON.parse(payload);
  }

  beforeAll(async () => {
    commandInstance = await CommandTestFactory.createTestingCommand({
      imports: [AppModule],
    }).overrideProvider(PromptService).useClass(MockPromptService).compile();
    projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'evolith-gate-e2e-'));
  });

  afterAll(async () => {
    await fs.remove(projectPath);
  });

  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  for (const phase of PHASES) {
    it(`returns schema-valid GateEvidence in the envelope for phase '${phase}'`, async () => {
      await runCommand(commandInstance, [
        'gate', 'evaluate',
        '--phase', phase,
        '--project', projectPath,
        '--core', REPO_ROOT,
        '--evaluated-by', 'ci',
        '--format', 'json',
      ]);

      const envelope = capturedJson();
      expect(validateEnvelope(envelope)).toBe(true);
      expect(envelope.success).toBe(true);

      const data = (envelope as { data: Record<string, unknown> }).data;
      expect(validateEvidence(data)).toBe(true);
      expect(data.phase).toBe(phase);
      expect(data.evaluatedBy).toBe('ci');
      expect(data.rulesetRef).toBe('rulesets/sdlc/phase-gates.rules.json');
      expect(data.rulesetVersion).toBe('2.0.0');
      // empty tmp project: gates must fail with actionable violations
      expect(data.verdict).toBe('failed');
      expect((data.violations as unknown[]).length).toBeGreaterThan(0);
    });
  }

  it('echoes opaque context in meta and stays schema-valid', async () => {
    await runCommand(commandInstance, [
      'gate', 'evaluate',
      '--phase', 'design',
      '--project', projectPath,
      '--core', REPO_ROOT,
      '--format', 'json',
      '--initiative', 'INIT-42',
      '--tenant', 'acme',
    ]);

    const envelope = capturedJson();
    expect(validateEnvelope(envelope)).toBe(true);
    const meta = (envelope as { meta: { context?: Record<string, string> } }).meta;
    expect(meta.context).toEqual({ initiative: 'INIT-42', tenant: 'acme', phase: 'design' });
  });

  it('returns an INVALID_PHASE error envelope for an unknown phase', async () => {
    await runCommand(commandInstance, [
      'gate', 'evaluate', '--phase', 'phase-9', '--project', projectPath, '--format', 'json',
    ]);

    const envelope = capturedJson();
    expect(validateEnvelope(envelope)).toBe(true);
    expect(envelope.success).toBe(false);
    expect((envelope as { error: { code: string } }).error.code).toBe('INVALID_PHASE');
  });

  it('returns a VALIDATION_FAILED error envelope for an unknown action', async () => {
    await runCommand(commandInstance, [
      'gate', 'destroy', '--phase', 'design', '--format', 'json',
    ]);

    const envelope = capturedJson();
    expect(validateEnvelope(envelope)).toBe(true);
    expect((envelope as { error: { code: string } }).error.code).toBe('VALIDATION_FAILED');
  });

  it('posts GateEvidence to the provided webhook URL', async () => {
    let capturedBody = '';
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', chunk => {
        body += chunk.toString();
      });
      req.on('end', () => {
        capturedBody = body;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'received' }));
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        resolve();
      });
    });

    const address = server.address() as { port: number };
    const port = address.port;
    const webhookUrl = `http://127.0.0.1:${port}/webhook`;

    await runCommand(commandInstance, [
      'gate', 'evaluate',
      '--phase', 'design',
      '--project', projectPath,
      '--core', REPO_ROOT,
      '--webhook-url', webhookUrl,
    ]);

    server.close();

    // Verify webhook payload
    expect(capturedBody).toBeTruthy();
    const payload = JSON.parse(capturedBody);
    expect(payload.phase).toBe('design');
    expect(payload.verdict).toBe('failed');
    expect(payload.rulesetRef).toBe('rulesets/sdlc/phase-gates.rules.json');
    expect(payload.gateId).toBeTruthy();
  });
});

/**
 * Gate F1 on a satellite fixture — the two evidence-validation defects of CLI 1.4.0:
 * every schema-backed artifact failed because the schema path never resolved, and a
 * Markdown artifact (docs/prd.md, …) could never pass because it was parsed as JSON.
 * The fixture holds one valid JSON artifact, one Markdown artifact with valid
 * frontmatter, one with broken frontmatter, one with none, and one whose numeric
 * NFRs are still TBD. Each must be reported for what it is.
 */
describe('Gate Command (e2e) — F1 evidence on a satellite fixture', () => {
  let commandInstance: TestingModule;
  let logSpy: jest.SpyInstance;
  let root: string;

  const SUMMARY = 'A modular monolith with a relational store, deployed as an API and a worker behind ports.';
  const BUILD_VS_COMPOSE = {
    initiative: 'fixture-initiative',
    alternatives: [
      { name: 'Vendor X', kind: 'commercial', functionalCoverage: 'full' },
      { name: 'oss-y', kind: 'open-source', functionalCoverage: 'partial' },
    ],
    disposition: 'Integrate',
    threeYearCost: { currency: 'USD', totalCost: 120000, operatingBurden: '0.5 FTE' },
    licensing: { license: 'MIT', redistributionConstraints: 'none' },
    security: { tenantIsolation: 'row-level per tenant', dataOwnership: 'tenant-owned' },
    providerReplaceability: 'High — adapter behind an ACL port',
    proofOfConcept: { required: false },
  };
  const techFeasibility = (latency: string, concurrency: string) => `---
initiativeId: "docs/discovery-canvas.md"
technicalSummary: "${SUMMARY}"
qualityAttributes:
  latencyMs: ${latency}
  concurrencyRequestsSec: ${concurrency}
  availabilitySla: "99.5%"
technicalConstraints:
  - "Authorised stack only"
---
# Technical Feasibility
`;

  async function satellite(name: string, files: Record<string, string>): Promise<string> {
    const dir = path.join(root, name);
    for (const [rel, content] of Object.entries(files)) {
      await fs.outputFile(path.join(dir, rel), content);
    }
    return dir;
  }

  async function violationsFor(projectPath: string): Promise<Array<{ location: string; message: string }>> {
    await runCommand(commandInstance, [
      'gate', 'evaluate', '--phase', 'discovery', '--project', projectPath, '--core', REPO_ROOT, '--format', 'json',
    ]);
    const payload = logSpy.mock.calls.map(c => String(c[0])).join('\n');
    const envelope = JSON.parse(payload) as { data: { violations: Array<{ location: string; message: string }> } };
    return envelope.data.violations;
  }

  beforeAll(async () => {
    commandInstance = await CommandTestFactory.createTestingCommand({
      imports: [AppModule],
    }).overrideProvider(PromptService).useClass(MockPromptService).compile();
    // A unique, owner-only directory (mkdtemp), not a predictable name in the shared temp dir.
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'evolith-gate-f1-e2e-'));
  });

  afterAll(async () => {
    await fs.remove(root);
  });

  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  it('accepts a valid JSON artifact and a Markdown artifact with valid frontmatter', async () => {
    const project = await satellite('valid', {
      '.evolith/build-vs-compose.json': JSON.stringify(BUILD_VS_COMPOSE),
      'docs/technical-feasibility.md': techFeasibility('300', '50'),
    });
    const violations = await violationsFor(project);
    expect(violations.find(v => v.location === 'Build-versus-Compose Analysis')).toBeUndefined();
    expect(violations.find(v => v.location === 'Technical Feasibility Canvas')).toBeUndefined();
  });

  it('rejects broken frontmatter and a missing frontmatter with an explicit reason', async () => {
    const project = await satellite('invalid', {
      'docs/technical-feasibility.md': '---\ninitiativeId: 42\n---\n# Technical Feasibility\n',
      'docs/discovery-canvas.md': '# Discovery Canvas\n\nProse only.\n',
    });
    const violations = await violationsFor(project);
    const tf = violations.find(v => v.location === 'Technical Feasibility Canvas');
    expect(tf?.message).toContain('schema validation failed');
    expect(tf?.message).toContain('technicalSummary');
    const canvas = violations.find(v => v.location === 'Discovery Canvas');
    expect(canvas?.message).toMatch(/no YAML frontmatter/i);
  });

  it('keeps the gate failed on TBD numeric NFRs and reports them as pending decisions', async () => {
    const project = await satellite('pending', {
      'docs/technical-feasibility.md': techFeasibility('"TBD — decision required"', '"TBD — decision required"'),
    });
    const violations = await violationsFor(project);
    const tf = violations.find(v => v.location === 'Technical Feasibility Canvas');
    expect(tf).toBeDefined();
    expect(tf?.message).toMatch(/pending decision/i);
    expect(tf?.message).toContain('/qualityAttributes/latencyMs');
    expect(tf?.message).not.toContain('schema validation failed');
  });
});
