import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * ADR-0132 — the `satellite.ci` facets the satellite's own tree can establish:
 * whether a workflow RUNS CodeQL, a dependency audit and a secret scan.
 *
 * Read from `.github/workflows/*.yml|yaml`, comment lines ignored, matching the
 * step that does the work rather than any mention of the tool: a step named
 * "Install gitleaks" does not scan. A satellite with no workflow directory has
 * none of the three, which is itself an established fact.
 */
export interface WorkflowCiFacts {
  readonly hasCodeql: boolean;
  readonly hasDependencyAudit: boolean;
  readonly hasSecretDetection: boolean;
}

const CODEQL = /github\/codeql-action\/analyze@/;
const DEPENDENCY_AUDIT =
  /\b(npm|pnpm|yarn)\s+(npm\s+)?audit\b|\bpip-audit\b|\bosv-scanner\b|\bdotnet\s+list\b[^\n]*--vulnerable|actions\/dependency-review-action@/;
const SECRET_SCAN =
  /\bgitleaks\s+(dir|detect|git|protect)\b|gitleaks\/gitleaks-action@|trufflesecurity\/trufflehog@|\btrufflehog\s+(git|github|filesystem)\b|\bggshield\s+secret\s+scan\b|\bdetect-secrets\s+scan\b/;

function workflowText(satellitePath: string): string {
  const dir = path.join(satellitePath, '.github', 'workflows');
  if (!fs.existsSync(dir)) return '';
  return fs
    .readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .sort()
    .map((f) => fs.readFileSync(path.join(dir, f), 'utf8'))
    .join('\n')
    .split('\n')
    .filter((line) => !line.trim().startsWith('#'))
    .join('\n');
}

export function readWorkflowCiFacts(satellitePath: string): WorkflowCiFacts {
  const text = workflowText(satellitePath);
  return {
    hasCodeql: CODEQL.test(text),
    hasDependencyAudit: DEPENDENCY_AUDIT.test(text),
    hasSecretDetection: SECRET_SCAN.test(text),
  };
}
