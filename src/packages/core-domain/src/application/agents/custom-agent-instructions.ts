/**
 * `AGENT.md` for agents that do not ship one: the custom templates (`standard`,
 * `minimal`, `enterprise`). Derived from the agent's config and ruleset so every
 * statement traces to a principle, an ADR or a ruleset it declares.
 */
import { AGENTS_DIR, titleCase } from './assistant-bridge-model';

// ---------------------------------------------------------------------------

export interface CustomAgentConfig {
  readonly name: string;
  readonly template?: string;
  readonly description?: string;
  readonly adrs?: readonly string[];
  readonly rulesets?: readonly string[];
}

export interface CustomAgentPrinciple {
  readonly id?: string;
  readonly principle?: string;
  readonly statement?: string;
  readonly severity?: string;
  readonly blocking?: boolean;
}

const TEMPLATE_PROFILES: Record<string, { role: string; en: string; es: string }> = {
  enterprise: {
    role: 'Enterprise Governance Reviewer',
    en: 'Enterprise governance review of the satellite: hexagonal boundaries, anti-corruption at every external edge, the testing pyramid, audit trail and approval of critical actions.',
    es: 'Revisión de gobernanza empresarial del satélite: límites hexagonales, anticorrupción en cada borde externo, pirámide de pruebas, rastro de auditoría y aprobación de acciones críticas.',
  },
  standard: {
    role: 'Governance Reviewer',
    en: 'Governance review of the satellite against the principles of its ruleset and the ADRs and rulesets it declares.',
    es: 'Revisión de gobernanza del satélite frente a los principios de su ruleset y los ADRs y rulesets que declara.',
  },
  minimal: {
    role: 'Governance Agent',
    en: 'Lightweight governance agent: checks the satellite against the essential principles of its ruleset.',
    es: 'Agente de gobernanza ligero: verifica el satélite frente a los principios esenciales de su ruleset.',
  },
};

/**
 * `AGENT.md` for a custom agent (templates `standard`, `minimal`, `enterprise`),
 * derived from its config and ruleset so every statement traces to a principle,
 * an ADR or a ruleset it declares.
 */
export function renderCustomAgentInstructions(config: CustomAgentConfig, principles: readonly CustomAgentPrinciple[]): string {
  const template = config.template || 'standard';
  const profile = TEMPLATE_PROFILES[template] ?? TEMPLATE_PROFILES.standard;
  const handle = `@${config.name}`;
  const en = config.description?.trim() || profile.en;
  const es = config.description?.trim() ? undefined : profile.es;
  const adrs = config.adrs ?? [];
  const rulesets = config.rulesets ?? [];
  const ids = principles.map(p => p.id).filter(Boolean).join(', ');
  const rulesFile = `${AGENTS_DIR}/${config.name}/agent.rules.json`;
  return [
    `# ${titleCase(config.name)} — ${profile.role} (${handle})`,
    '',
    `Mention: \`${handle}\``,
    '',
    en,
    '',
    ...(es ? [`> ES: ${es}`, ''] : []),
    `> Derived by evolith from \`agent.rules.json\` (template \`${template}\`). Every statement traces to one of its principles or to its declared ADRs and rulesets. Edit this file freely: it is only generated when missing.`,
    '',
    '## Scope',
    '',
    `- Reviews of code, designs, PRs and ADRs against this agent's principles${ids ? ` (${ids})` : ''}.`,
    ...(rulesets.length || adrs.length
      ? [`- Compliance with${rulesets.length ? ` the rulesets ${rulesets.map(r => `\`${r}\``).join(', ')}` : ''}${rulesets.length && adrs.length ? ' and' : ''}${adrs.length ? ` the Core ADRs ${adrs.join(', ')}` : ''}.`]
      : []),
    '- Out of scope: implementing fixes, writing the design, approving waivers or phase advances — route to `@architect`, `@dev`, `@devops` or the owner.',
    '',
    '## Inputs',
    '',
    '- The change, design or repository area under review, plus any prior handoff.',
    `- \`${rulesFile}\` and the inherited rulesets.`,
    '- The satellite\'s ADRs (`reference/architecture/adrs/`) and `evolith.yaml`.',
    '',
    '## Knowledge sources — consult them, in this order, before answering',
    '',
    '| Source | Covers |',
    '|---|---|',
    `| \`${rulesFile}\` | this agent's principles, severity and blocking flags |`,
    '| `evolith rulesets` / MCP `evolith-ruleset-list` | the inherited rulesets |',
    '| `evolith validate --engine opa --format json` / MCP `evolith-validate` | the satellite\'s current rule verdicts |',
    '| `evolith adr --list` / MCP `evolith-adr-list` | Core and local ADRs |',
    '| MCP `evolith-knowledge-search` | the Core knowledge base |',
    '',
    '## Outputs',
    '',
    '- An audit table (format below) with one row per finding, each citing the principle or rule it breaks.',
    '- For each blocking finding: the smallest change that satisfies it and the command or test that verifies it.',
    '',
    '## Constraints',
    '',
    ...principles.map(p => `- **${p.id ?? '?'} — ${p.principle ?? ''}** (${p.severity ?? 'SHOULD'}${p.blocking ? ', blocking' : ''}). ${p.statement ?? ''}`.trimEnd()),
    '- Never weaken a gate, mark a blocking rule non-blocking, add a waiver or fabricate evidence.',
    '- Read-only by default: do not edit files or run `evolith phase advance` without the user\'s explicit request.',
    '- Recommend only evolith commands, flags and MCP tools confirmed in the installed version.',
    '',
    '## Handoff',
    '',
    '- Design changes to `@architect`, code fixes to `@dev`, executable checks to `@devops`/`@qa`.',
    '- Each finding carries its location, evidence and the command that reproduces it.',
    '',
    '## Validation checklist',
    '',
    '- [ ] Every finding cites a principle id, rule id or ADR.',
    '- [ ] Blocking findings are separated from advisory (SHOULD) ones.',
    '- [ ] Skipped and not-applicable rules are reported as unknown, never as compliant.',
    '- [ ] The handoff names the receiving persona, artifact paths and reproducible commands.',
    '',
    '## Audit output format',
    '',
    '| Document | Location | Issue Type | Severity | Recommended Fix |',
    '|---|---|---|---|---|',
    '',
    'One row per finding. Severity is the principle\'s own (`MUST`/`SHOULD`, blocking or not).',
    '',
  ].join('\n');
}

