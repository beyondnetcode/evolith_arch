import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { FactsCommand, repositoryFromRemote } from './facts.command';
import type { ForgeClient } from './forge-client';

jest.mock('../../infrastructure/prompts/prompt.service', () => ({
  PromptService: jest.fn().mockImplementation(() => ({
    showIntro: jest.fn(), showOutro: jest.fn(), showSuccess: jest.fn(),
    showError: jest.fn(), showWarning: jest.fn(), showInfo: jest.fn(),
    startSpinner: jest.fn(), stopSpinner: jest.fn(), confirm: jest.fn(),
  })),
}));

const forge = (overrides: Partial<ForgeClient> = {}): ForgeClient => ({
  name: 'fake',
  repository: 'acme/app',
  defaultBranch: async () => 'main',
  branchProtection: async () => ({ enforcementLevel: 'off', requiredChecks: 0 }),
  mergedPulls: async () => [{ number: 1, head: 'feat/x', base: 'main', author: 'alice', mergedAt: '2026-12-14T00:00:00Z' }],
  reviews: async () => [],
  commits: async () => [{ sha: 'a', subject: 'feat: x', parents: 1 }],
  pullsForCommit: async () => [1],
  releaseTags: async () => [],
  ...overrides,
});

describe('ADR-0132 · evolith facts', () => {
  const env = { ...process.env };
  let logSpy: jest.SpyInstance;
  let command: FactsCommand;
  let printed: () => any;

  beforeEach(() => {
    process.env = { ...env, GH_TOKEN: 'secret-token-value' };
    delete process.env.GITHUB_REPOSITORY;
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    process.exitCode = undefined;
    command = new FactsCommand();
    command.forgeFactory = () => forge();
    printed = () => JSON.parse(String(logSpy.mock.calls[logSpy.mock.calls.length - 1]?.[0]));
  });

  afterEach(() => {
    process.env = env;
    logSpy.mockRestore();
    process.exitCode = undefined;
  });

  it('reads the repository from an https or ssh origin on github.com', () => {
    expect(repositoryFromRemote('https://github.com/acme/app.git')).toBe('acme/app');
    expect(repositoryFromRemote('git@github.com:acme/app.git\n')).toBe('acme/app');
    expect(repositoryFromRemote('https://gitlab.com/acme/app.git')).toBeNull();
  });

  it.each([
    [{}, /--forge \(github\) or --coverage <report> is required/],
    [{ forge: 'github', repo: 'acme/app', layer: ['domain=src/**'] }, /--layer applies to a --coverage report/],
    [{ coverage: 'lcov.info', layer: ['core=src/**'] }, /unknown layer 'core'/],
    [{ forge: 'gitlab' }, /has no adapter yet/],
    [{ forge: 'github', repo: 'acme/app', window: 0 }, /--window must be an integer/],
  ])('refuses %o with exit 3', async (options, message) => {
    await command.executeCommand([], { ...options, format: 'json' } as any);
    expect(printed()).toMatchObject({ success: false, error: { code: 'VALIDATION_FAILED' } });
    expect(printed().error.message).toMatch(message);
    expect(process.exitCode).toBe(3);
  });

  it('refuses to run without a token, before any request', async () => {
    delete process.env.GH_TOKEN;
    delete process.env.GITHUB_TOKEN;
    const factory = jest.fn();
    command.forgeFactory = factory;
    await command.executeCommand([], { forge: 'github', repo: 'acme/app', format: 'json' });
    expect(printed().error.message).toMatch(/GH_TOKEN or GITHUB_TOKEN/);
    expect(factory).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(3);
  });

  it('writes a document validate --facts accepts, and never the token', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adr0132-cmd-'));
    const out = path.join(dir, 'facts.json');
    await command.executeCommand([], { forge: 'github', repo: 'acme/app', satellite: dir, output: out, format: 'json' });

    const doc = JSON.parse(fs.readFileSync(out, 'utf8'));
    expect(doc.satellite.ci).toEqual({ hasCodeql: false, hasDependencyAudit: false, hasSecretDetection: false, gatesRequiredBeforeMerge: false });
    expect(doc.satellite.git).toMatchObject({ branchNameInvalid: true, prHasMinimumReview: false, directPushToProtectedBranch: false });
    const envelope = printed();
    expect(envelope).toMatchObject({ success: true, data: { repository: 'acme/app', window: { branch: 'main', pulls: 1, commits: 1, releases: 0 } } });
    expect(envelope.data.omitted.map((o: { facet: string }) => o.facet)).toContain('git.releaseTagInvalid');
    expect(JSON.stringify(envelope) + fs.readFileSync(out, 'utf8')).not.toContain('secret-token-value');
    expect(process.exitCode).toBeUndefined();
  });

  it('a repository the forge cannot read is a tool failure (exit 1), not a verdict', async () => {
    command.forgeFactory = () => forge({ defaultBranch: async () => Promise.reject(new Error('GET / answered HTTP 404')) });
    await command.executeCommand([], { forge: 'github', repo: 'acme/app', format: 'json' });
    expect(printed()).toMatchObject({ success: false, error: { code: 'IO_ERROR' } });
    expect(process.exitCode).toBe(1);
  });

  describe('ADR-0133 · --coverage', () => {
    const satellite = () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adr0133-cmd-'));
      fs.writeFileSync(
        path.join(dir, 'lcov.info'),
        ['SF:src/domain/order.ts', 'LF:10', 'LH:9', 'end_of_record', 'SF:src/api/c.ts', 'LF:10', 'LH:5', 'end_of_record'].join('\n'),
      );
      return dir;
    };

    it('writes the coverage of the declared layers, without needing a forge or a token', async () => {
      delete process.env.GH_TOKEN;
      const factory = jest.fn();
      command.forgeFactory = factory;
      const dir = satellite();
      const out = path.join(dir, 'facts.json');
      await command.executeCommand([], {
        coverage: path.join(dir, 'lcov.info'),
        layer: ['domain=src/domain/**', 'api=src/api/**'],
        satellite: dir,
        output: out,
        format: 'json',
      });
      expect(factory).not.toHaveBeenCalled();
      expect(JSON.parse(fs.readFileSync(out, 'utf8'))).toEqual({
        satellite: { testing: { domainCoverage: 90, apiCoverage: 50, businessLogicCoverage: 90 } },
      });
      const data = printed().data;
      expect(data.coverage).toMatchObject({ format: 'lcov', files: 2, percent: 70 });
      expect(data.omitted.map((o: { facet: string }) => o.facet)).toEqual(['testing.applicationCoverage', 'testing.infrastructureCoverage']);
      expect(data.forge).toBeUndefined();
      expect(process.exitCode ?? 0).toBe(0);
    });

    it('an unrecognised report exits 3, an unreadable one exits 1', async () => {
      const dir = satellite();
      fs.writeFileSync(path.join(dir, 'page.html'), '<html></html>');
      await command.executeCommand([], { coverage: path.join(dir, 'page.html'), format: 'json' });
      expect(printed().error.message).toMatch(/unrecognised coverage report/);
      expect(process.exitCode).toBe(3);

      process.exitCode = undefined;
      await command.executeCommand([], { coverage: path.join(dir, 'missing.info'), format: 'json' });
      expect(printed()).toMatchObject({ success: false, error: { code: 'IO_ERROR' } });
      expect(process.exitCode).toBe(1);
    });
  });
});
