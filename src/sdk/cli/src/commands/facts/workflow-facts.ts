import * as fs from 'node:fs';
import * as path from 'node:path';
import * as yaml from 'yaml';

/**
 * ADR-0132 — the `satellite.ci` facets the satellite's own tree can establish:
 * whether a workflow RUNS CodeQL, a dependency audit and a secret scan.
 *
 * Read from `.github/workflows/*.yml|yaml` as workflows, not as text: only a
 * step that executes counts. The workflow must run on a change (`push`,
 * `pull_request`, `pull_request_target` or `merge_group`), and neither its job
 * nor the step may be disabled with a constant `if: false`. A step counts by
 * the action it `uses` or by a `run` line that invokes the tool; an `echo` or
 * `printf` line, a comment, a step named "Install gitleaks" or a manual-only
 * workflow establishes nothing. A file that does not parse is no evidence. A
 * satellite with no workflow directory has none of the three, which is itself
 * an established fact.
 */
export interface WorkflowCiFacts {
  readonly hasCodeql: boolean;
  readonly hasDependencyAudit: boolean;
  readonly hasSecretDetection: boolean;
}

interface Detector {
  readonly uses?: RegExp;
  readonly run?: RegExp;
}

const CODEQL: Detector = { uses: /^github\/codeql-action\/analyze@/ };
const DEPENDENCY_AUDIT: Detector = {
  uses: /^actions\/dependency-review-action@/,
  run: /\b(npm|pnpm|yarn)\s+(npm\s+)?audit\b|\bpip-audit\b|\bosv-scanner\b|\bdotnet\s+list\b.*--vulnerable/,
};
const SECRET_SCAN: Detector = {
  uses: /^(gitleaks\/gitleaks-action|trufflesecurity\/trufflehog)@/,
  run: /\bgitleaks\s+(dir|detect|git|protect)\b|\btrufflehog\s+(git|github|filesystem)\b|\bggshield\s+secret\s+scan\b|\bdetect-secrets\s+scan\b/,
};

/** Events on which a workflow gates a change. */
const CHANGE_EVENTS = new Set(['push', 'pull_request', 'pull_request_target', 'merge_group']);

interface Step {
  readonly uses?: string;
  readonly run?: string;
}

type Mapping = Record<string, unknown>;

function isMapping(value: unknown): value is Mapping {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A constant `if: false` (bare or as an expression) disables the job or step. */
function disabled(node: Mapping): boolean {
  const condition = node['if'];
  if (condition === false) return true;
  return typeof condition === 'string' && /^\s*(\$\{\{\s*)?false(\s*\}\})?\s*$/.test(condition);
}

function triggerNames(on: unknown): string[] {
  if (typeof on === 'string') return [on];
  if (Array.isArray(on)) return on.filter((e): e is string => typeof e === 'string');
  return isMapping(on) ? Object.keys(on) : [];
}

function runsOnChange(workflow: Mapping): boolean {
  // YAML 1.1 readers turn a bare `on` key into `true`; accept both spellings.
  const on = workflow['on'] ?? workflow['true'];
  return triggerNames(on).some((event) => CHANGE_EVENTS.has(event));
}

function enabledSteps(workflow: Mapping): Step[] {
  const jobs = isMapping(workflow['jobs']) ? Object.values(workflow['jobs']) : [];
  return jobs
    .filter(isMapping)
    .filter((job) => !disabled(job))
    .flatMap((job) => (Array.isArray(job['steps']) ? job['steps'] : []))
    .filter(isMapping)
    .filter((step) => !disabled(step))
    .map((step) => ({
      uses: typeof step['uses'] === 'string' ? step['uses'] : undefined,
      run: typeof step['run'] === 'string' ? step['run'] : undefined,
    }));
}

/** The lines of a `run` script that execute a command: no comments, no echo/printf. */
function commandLines(run: string): string[] {
  return run
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#') && !/^(echo|printf)\b/.test(line));
}

function stepMatches(step: Step, detector: Detector): boolean {
  if (detector.uses && step.uses && detector.uses.test(step.uses.trim())) return true;
  const run = detector.run;
  return Boolean(run && step.run && commandLines(step.run).some((line) => run.test(line)));
}

function parseWorkflow(file: string): Mapping | undefined {
  try {
    const doc: unknown = yaml.parse(fs.readFileSync(file, 'utf8'));
    return isMapping(doc) ? doc : undefined;
  } catch {
    return undefined;
  }
}

function gatingSteps(satellitePath: string): Step[] {
  const dir = path.join(satellitePath, '.github', 'workflows');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .sort()
    .map((f) => parseWorkflow(path.join(dir, f)))
    .filter((w): w is Mapping => w !== undefined && runsOnChange(w))
    .flatMap(enabledSteps);
}

export function readWorkflowCiFacts(satellitePath: string): WorkflowCiFacts {
  const steps = gatingSteps(satellitePath);
  const any = (detector: Detector) => steps.some((step) => stepMatches(step, detector));
  return {
    hasCodeql: any(CODEQL),
    hasDependencyAudit: any(DEPENDENCY_AUDIT),
    hasSecretDetection: any(SECRET_SCAN),
  };
}
