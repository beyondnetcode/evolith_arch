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

describe('ADR-0132 · CI facets from the satellite workflows', () => {
  it('finds the steps that run CodeQL, a dependency audit and a secret scan', () => {
    const root = satelliteWith({
      'codeql.yml': '      - uses: github/codeql-action/analyze@8195958 # v4\n',
      'gov.yaml': [
        '      - name: npm audit',
        '        run: npm audit --package-lock-only --audit-level=high',
        '      - run: |',
        '          gitleaks dir . --no-banner',
      ].join('\n'),
    });
    expect(readWorkflowCiFacts(root)).toEqual({ hasCodeql: true, hasDependencyAudit: true, hasSecretDetection: true });
  });

  it('a mention is not a step: installing gitleaks or a commented audit establishes nothing', () => {
    const root = satelliteWith({
      'ci.yml': ['      - name: Install gitleaks', '        run: gitleaks version', '      # run: npm audit'].join('\n'),
    });
    expect(readWorkflowCiFacts(root)).toEqual({ hasCodeql: false, hasDependencyAudit: false, hasSecretDetection: false });
  });

  it('a satellite with no workflow directory has none of the three', () => {
    expect(readWorkflowCiFacts(fs.mkdtempSync(path.join(os.tmpdir(), 'adr0132-none-')))).toEqual({
      hasCodeql: false,
      hasDependencyAudit: false,
      hasSecretDetection: false,
    });
  });
});
