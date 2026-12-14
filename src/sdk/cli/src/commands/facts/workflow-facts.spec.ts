import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { readWorkflowCiFacts } from './workflow-facts';

function satelliteWith(workflows: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adr0132-wf-'));
  const dir = path.join(root, '.github', 'workflows');
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(workflows)) fs.writeFileSync(path.join(dir, name), text);
  return root;
}

/** A workflow with one job whose steps are the given YAML lines (indented under `steps:`). */
function workflow(steps: string[], options: { on?: string; jobIf?: string } = {}): string {
  return [
    `on: ${options.on ?? '[pull_request]'}`,
    'jobs:',
    '  gate:',
    '    runs-on: ubuntu-latest',
    ...(options.jobIf ? [`    if: ${options.jobIf}`] : []),
    '    steps:',
    ...steps.map((line) => `      ${line}`),
    '',
  ].join('\n');
}

const NONE = { hasCodeql: false, hasDependencyAudit: false, hasSecretDetection: false };

describe('ADR-0132 · CI facets from the satellite workflows', () => {
  it('finds the steps that run CodeQL, a dependency audit and a secret scan', () => {
    const root = satelliteWith({
      'codeql.yml': workflow(['- uses: github/codeql-action/analyze@8195958 # v4'], { on: '{ push: { branches: [main] } }' }),
      'gov.yaml': workflow([
        '- name: npm audit',
        '  run: npm audit --package-lock-only --audit-level=high',
        '- run: |',
        '    set -e',
        '    gitleaks dir . --no-banner',
      ]),
    });
    expect(readWorkflowCiFacts(root)).toEqual({ hasCodeql: true, hasDependencyAudit: true, hasSecretDetection: true });
  });

  it('a mention is not a step: installing gitleaks, an echo or a commented audit establishes nothing', () => {
    const root = satelliteWith({
      'ci.yml': workflow([
        '- name: Install gitleaks',
        '  run: gitleaks version',
        '- run: |',
        '    echo "run gitleaks dir . before pushing"',
        '    # npm audit',
        '# - run: npm audit',
      ]),
    });
    expect(readWorkflowCiFacts(root)).toEqual(NONE);
  });

  it('a disabled job or step, or a workflow that never runs on a change, establishes nothing', () => {
    const root = satelliteWith({
      'job-off.yml': workflow(['- uses: github/codeql-action/analyze@v4'], { jobIf: 'false' }),
      'step-off.yml': workflow(['- if: ${{ false }}', '  run: npm audit']),
      'manual.yml': workflow(['- uses: gitleaks/gitleaks-action@v2'], { on: '[workflow_dispatch]' }),
    });
    expect(readWorkflowCiFacts(root)).toEqual(NONE);
  });

  it('a workflow that does not parse is no evidence', () => {
    const root = satelliteWith({ 'broken.yml': 'on: [push\njobs:\n  - uses: github/codeql-action/analyze@v4\n' });
    expect(readWorkflowCiFacts(root)).toEqual(NONE);
  });

  it('a satellite with no workflow directory has none of the three', () => {
    expect(readWorkflowCiFacts(fs.mkdtempSync(path.join(os.tmpdir(), 'adr0132-none-')))).toEqual(NONE);
  });
});
