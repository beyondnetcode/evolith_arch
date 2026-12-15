import { BUILTIN_AGENTS, BUILTIN_AGENT_SUITES } from '@beyondnet/evolith-core-domain/application/agents/builtin-agents';

export interface InitPromptOption<T extends string = string> {
  value: T;
  label: string;
  hint?: string;
}

export const CI_CD_OPTIONS: InitPromptOption[] = [
  { value: 'github', label: 'GitHub Actions', hint: 'Primary CI/CD' },
  { value: 'gitlab', label: 'GitLab CI', hint: 'Integrated registry' },
  { value: 'azure', label: 'Azure DevOps', hint: 'Enterprise ALM' },
  { value: 'none', label: 'None', hint: 'Skip CI/CD' },
];

export const OBSERVABILITY_OPTIONS: InitPromptOption[] = [
  { value: 'otel', label: 'OpenTelemetry (All)', hint: 'Traces + Metrics + Logs' },
  { value: 'otel-traces', label: 'Traces only', hint: 'Distributed tracing' },
  { value: 'minimal', label: 'Minimal', hint: 'Basic logging' },
  { value: 'none', label: 'None', hint: 'Skip observability' },
];

export const FEATURE_OPTIONS: InitPromptOption[] = [
  { value: 'otel', label: 'OpenTelemetry', hint: 'Traces + Metrics + Logs' },
  { value: 'acl', label: 'Anti-Corruption Layer', hint: 'Schema validation' },
  { value: 'bilingual', label: 'Bilingual Docs', hint: 'EN + ES docs' },
  { value: 'hooks', label: 'Git Hooks', hint: 'Husky pre-commit' },
  { value: 'adr', label: 'ADR System', hint: 'Architecture Decisions' },
];

/**
 * Agents `evolith init` can install, straight from the Core's built-in catalog
 * (the old `bmad`/`architecture` values installed nothing). The suite comes
 * first and is the recommended choice.
 */
export const AGENT_OPTIONS: InitPromptOption[] = [
  ...BUILTIN_AGENT_SUITES.map(s => ({ value: s.name, label: s.displayName, hint: 'Recommended' })),
  ...BUILTIN_AGENTS.map(a => ({ value: a.name, label: a.displayName })),
];

export function validateProjectName(value: string | undefined): string | undefined {
  if (!value) return 'Please enter a name.';
  if (value.includes(' ')) return 'The name must not contain spaces.';
  if (!/^[a-zA-Z][a-zA-Z0-9-_]*$/.test(value)) {
    return 'The name must start with a letter and contain only letters, numbers and hyphens.';
  }
  return undefined;
}
