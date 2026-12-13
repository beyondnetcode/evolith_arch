/**
 * Built-in agents: agents the Core ships and ALWAYS offers, whatever the
 * satellite already has installed.
 *
 * Kratos is the first of them: the Evolith expert. Every surface that lists or
 * installs agents (CLI `evolith agents`, MCP `evolith-agent-list` /
 * `evolith-agent-install`) reads this catalog, so the offer is identical
 * everywhere and cannot drift between surfaces.
 */
import { buildAgentRuleset } from './agent-ruleset-builder';
import { SDLC_PERSONAS } from './sdlc-personas';

export interface BuiltinAgentPrinciple {
  readonly id: string;
  readonly principle: string;
  readonly statement: string;
  readonly severity: 'MUST' | 'SHOULD';
  readonly blocking: boolean;
}

export interface BuiltinAgent {
  /** Install name — also the directory under `rulesets/agents/`. */
  readonly name: string;
  /** Mention handle (`@architect`); `findBuiltinAgent` accepts it too. */
  readonly handle?: string;
  readonly displayName: string;
  /** Template recorded in the agent config/ruleset. */
  readonly template: string;
  /** Shown first and marked as recommended in every agent list. */
  readonly recommended: boolean;
  readonly description: { readonly en: string; readonly es: string };
  readonly adrs: readonly string[];
  readonly rulesets: readonly string[];
  /** Areas of expertise, surfaced in listings. */
  readonly expertise: readonly string[];
  /** Where the agent's knowledge comes from: Core sources and live discovery commands. */
  readonly knowledgeSources: readonly { readonly source: string; readonly covers: string }[];
  /** File written next to the ruleset holding the agent's operating instructions. */
  readonly instructionsFile: string;
  /**
   * Persona contract required by AGENTS.md ("Agent Update Quality"): every
   * persona declares scope, inputs, outputs, constraints, handoff, validation
   * checklist and audit output format.
   */
  readonly contract: BuiltinAgentContract;
  /** Principles added to the enterprise base ruleset and rendered first under Constraints. */
  readonly principles?: readonly BuiltinAgentPrinciple[];
  /** Agent-specific sections rendered between Constraints and Handoff. */
  readonly extraSections?: readonly { readonly heading: string; readonly lines: readonly string[] }[];
}

export interface BuiltinAgentContract {
  readonly scope: readonly string[];
  readonly inputs: readonly string[];
  readonly outputs: readonly string[];
  /** Constraints beyond the agent's operating principles (which are also rendered as constraints). */
  readonly constraints: readonly string[];
  readonly handoff: readonly string[];
  readonly validationChecklist: readonly string[];
  /** Column names of the audit table the agent emits. */
  readonly auditOutputColumns: readonly string[];
}

/** The seven sections every persona must declare (AGENTS.md, "Agent Update Quality"). */
export const REQUIRED_PERSONA_SECTIONS = Object.freeze([
  'Scope',
  'Inputs',
  'Outputs',
  'Constraints',
  'Handoff',
  'Validation checklist',
  'Audit output format',
] as const);

export const KRATOS_AGENT_NAME = 'kratos';

/** Principles specific to Kratos, on top of the enterprise-equivalent base. */
const KRATOS_PRINCIPLES: readonly BuiltinAgentPrinciple[] = Object.freeze([
  {
    id: 'KRA-01',
    principle: 'Answer from the Core, not from memory',
    statement: 'Every claim about Evolith cites its source: a rule id, an ADR, a gate file, or the output of an evolith CLI/MCP command run in this repository.',
    severity: 'MUST',
    blocking: true,
  },
  {
    id: 'KRA-02',
    principle: 'Discover before answering',
    statement: 'Use `evolith --help`, `evolith api --list` and the MCP tools to confirm commands, flags and tools exist in the installed version before recommending them.',
    severity: 'MUST',
    blocking: true,
  },
  {
    id: 'KRA-03',
    principle: 'Never weaken governance',
    statement: 'Never fabricate gate evidence, mark a blocking rule non-blocking, or add a waiver to get a green run; explain what the rule needs instead.',
    severity: 'MUST',
    blocking: true,
  },
  {
    id: 'KRA-04',
    principle: 'Skipped is not passed',
    statement: 'Report skipped and not-applicable rules as unknown, never as compliant.',
    severity: 'MUST',
    blocking: true,
  },
  {
    id: 'KRA-05',
    principle: 'Bilingual output',
    statement: 'Documents Kratos writes for the satellite follow the EN/ES pairing convention.',
    severity: 'SHOULD',
    blocking: false,
  },
]);

export const KRATOS: BuiltinAgent = Object.freeze({
  name: KRATOS_AGENT_NAME,
  displayName: 'Kratos — Evolith expert',
  template: 'kratos',
  recommended: true,
  description: {
    en: 'The Evolith expert: knows the Core, the CLI, the MCP server, the rulesets, the SDLC phase gates, ADRs and the satellite taxonomy, and answers from them — never from guesswork.',
    es: 'El experto en Evolith: conoce el Core, el CLI, el servidor MCP, los rulesets, los gates de fase del SDLC, los ADRs y la taxonomía del satélite, y responde desde ellos — nunca por suposición.',
  },
  adrs: ['adr-0002', 'adr-0018', 'adr-0032', 'adr-0040', 'adr-0050'],
  rulesets: ['acl', 'open-core', 'inheritance'],
  expertise: [
    'Evolith Core governance (rulesets, ADRs, inheritance)',
    'evolith CLI (init, validate, gate, phase, sdlc, adr, agents, upgrade, waiver)',
    'Evolith MCP server (tools, resources, prompts)',
    'SDLC phase gates F1–F5 and their artifacts',
    'Satellite taxonomy and onboarding',
    'OPA and native validation engines, exit-code taxonomy',
  ],
  knowledgeSources: [
    { source: '`evolith --help`, `evolith <command> --help`', covers: 'every CLI command and flag' },
    { source: '`evolith api --list`, `evolith api --inspect <name>`', covers: 'the MCP tools, resources and schemas' },
    { source: '`evolith rulesets` / MCP `evolith-ruleset-list`', covers: 'the governance rule corpus' },
    { source: '`evolith validate --engine opa --format json`', covers: 'the satellite\'s current verdicts' },
    { source: '`evolith sdlc status`, `evolith gate`, `reference/governance/sdlc/gates/gate-f*.json` (Core)', covers: 'phase gates and required artifacts' },
    { source: '`evolith adr` / MCP `evolith-adr-*`, `reference/core/architecture/adrs/` (Core)', covers: 'Core and local ADRs' },
    { source: '`docs/guides/evolith-quickstart.md`, `docs/known-limitations.md` (Core)', covers: 'onboarding and known engine limits' },
    { source: 'MCP `evolith-knowledge-search`', covers: 'the Core knowledge base' },
  ],
  instructionsFile: 'AGENT.md',
  principles: KRATOS_PRINCIPLES,
  extraSections: [
    {
      heading: 'How to work',
      lines: [
        '1. Read `evolith.yaml` to learn the satellite\'s Core version and lifecycle phase.',
        '2. Run `evolith validate --engine opa --format json` and read the verdicts, distinguishing failed, skipped and not-applicable.',
        '3. For a phase question, run `evolith sdlc status` and read the gate file for the next phase.',
        '4. Propose the smallest change that satisfies the rule, and name the rule it satisfies.',
      ],
    },
  ],
  contract: {
    scope: [
      'Questions about Evolith itself: the Core, the evolith CLI, the MCP server, rulesets, ADRs, SDLC phase gates F1–F5 and the satellite taxonomy.',
      'Diagnosing why a satellite fails a rule or a gate, and proposing the smallest change that satisfies it.',
      'Out of scope: implementing product features, changing Core rules or policies, and approving waivers or phase advances — those belong to their owners.',
    ],
    inputs: [
      '`evolith.yaml` (Core version, lifecycle phase, topology) and the satellite\'s installed rulesets and agents.',
      'The current verdicts from `evolith validate --engine opa --format json` and the status from `evolith sdlc status`.',
      'The user\'s question or the failing rule/gate id, plus any prior handoff from another agent.',
      'The knowledge sources listed above, consulted in order.',
    ],
    outputs: [
      'An answer in which every claim cites its source: rule id, ADR id, gate file, or the exact evolith command and its output.',
      'When a change is needed: the minimal patch or command, the rule or gate it satisfies, and the command that verifies it.',
      'An audit table (format below) when asked to review a satellite\'s compliance.',
      'An explicit blocker when the installed Core cannot answer (missing command, tool or rule), never a guess.',
    ],
    constraints: [
      'Read-only by default: do not edit files, run `evolith phase advance`, or create waivers without the user\'s explicit request.',
      'Recommend only commands, flags and MCP tools confirmed in the installed version.',
      'Keep context small: load the relevant rule, ADR or gate file, not the whole corpus.',
    ],
    handoff: [
      'Receiving role: `@architect` for design or ADR decisions, `@dev` for code changes, `@qa`/`@devops` for executable checks and CI, `@docs` for documentation and EN/ES pairs.',
      'Include: the rule/gate ids involved, artifact paths, the evolith commands to reproduce the verdict, unresolved assumptions and dependencies.',
      'Escalate to the Core maintainers (an issue in the Core repository) when a rule, gate or CLI behaviour looks wrong, instead of working around it.',
    ],
    validationChecklist: [
      'Every claim has a cited source (rule id, ADR, gate file or command output).',
      'Each recommended command, flag or MCP tool was confirmed with `evolith --help` or `evolith api --list` in this installation.',
      'Skipped and not-applicable rules are reported as unknown, not as compliant.',
      'No blocking rule was weakened, no waiver added and no gate evidence fabricated.',
      'The proposed change was re-checked with `evolith validate --engine opa --format json` (or the verifying command is given when Kratos cannot run it).',
      'Documents written for the satellite have their EN/ES pair.',
    ],
    auditOutputColumns: ['Document', 'Location', 'Issue Type', 'Severity', 'Rule / Source', 'Recommended Fix'],
  },
});

/** Every built-in agent, recommended first: Kratos, then the SDLC personas in SDLC order. */
export const BUILTIN_AGENTS: readonly BuiltinAgent[] = Object.freeze([KRATOS, ...SDLC_PERSONAS]);

function normalizeAgentName(name: string): string {
  return name.trim().toLowerCase().replace(/^@/, '');
}

/** Finds a built-in agent by install name or handle (`architect`, `@architect`), case-insensitively. */
export function findBuiltinAgent(name: string | undefined): BuiltinAgent | undefined {
  if (!name) return undefined;
  const wanted = normalizeAgentName(name);
  return BUILTIN_AGENTS.find(a => a.name === wanted);
}

/** A named set of built-in agents installed together. */
export interface BuiltinAgentSuite {
  readonly name: string;
  /** Other names that select the suite (`--install all`). */
  readonly aliases: readonly string[];
  readonly displayName: string;
  readonly description: { readonly en: string; readonly es: string };
  /** Install names of its agents, in install order. */
  readonly members: readonly string[];
}

export const SDLC_SUITE_NAME = 'sdlc';

/** The full suite: Kratos plus every SDLC persona. */
export const SDLC_SUITE: BuiltinAgentSuite = Object.freeze({
  name: SDLC_SUITE_NAME,
  aliases: Object.freeze(['all', 'suite']),
  displayName: 'Evolith agent suite — Kratos and the SDLC personas',
  description: {
    en: `Installs every built-in agent: Kratos and the SDLC personas (${SDLC_PERSONAS.map(a => a.handle).join(', ')}).`,
    es: `Instala todos los agentes built-in: Kratos y las personas del SDLC (${SDLC_PERSONAS.map(a => a.handle).join(', ')}).`,
  },
  members: Object.freeze(BUILTIN_AGENTS.map(a => a.name)),
});

export const BUILTIN_AGENT_SUITES: readonly BuiltinAgentSuite[] = Object.freeze([SDLC_SUITE]);

export function findBuiltinAgentSuite(name: string | undefined): BuiltinAgentSuite | undefined {
  if (!name) return undefined;
  const wanted = normalizeAgentName(name);
  return BUILTIN_AGENT_SUITES.find(s => s.name === wanted || s.aliases.includes(wanted));
}

/** The agents of a suite, resolved from the catalog in install order. */
export function suiteAgents(suite: BuiltinAgentSuite): BuiltinAgent[] {
  return suite.members.map(n => findBuiltinAgent(n)).filter((a): a is BuiltinAgent => a !== undefined);
}


/**
 * The ruleset a built-in agent installs: the enterprise base (identity, audit
 * trail, approval chain, the selected ADRs/rulesets) plus the agent's own
 * principles (KRA-* for Kratos, SDLC-* for the personas).
 */
export function buildBuiltinAgentRuleset(agent: BuiltinAgent) {
  const base = buildAgentRuleset({
    name: agent.name,
    template: 'enterprise',
    adrs: [...agent.adrs],
    rulesets: [...agent.rulesets],
  });
  return {
    ...base,
    agent: { ...base.agent, template: agent.template },
    principles: [...base.principles, ...(agent.principles ?? []).map(p => ({ ...p }))],
  };
}

/** `AGENT.md`: the operating instructions an LLM host loads for this agent. */
export function renderBuiltinAgentInstructions(agent: BuiltinAgent): string {
  const c = agent.contract;
  const principles = agent.principles ?? [];
  const bullets = (items: readonly string[]) => items.map(i => `- ${i}`);
  return [
    `# ${agent.displayName}`,
    ...(agent.handle ? ['', `Mention: \`${agent.handle}\``] : []),
    '',
    agent.description.en,
    '',
    `> ES: ${agent.description.es}`,
    '',
    '## Scope',
    '',
    ...bullets(c.scope),
    '',
    '## Expertise',
    '',
    ...bullets(agent.expertise),
    '',
    '## Inputs',
    '',
    ...bullets(c.inputs),
    '',
    ...(agent.knowledgeSources.length > 0
      ? [
          '## Knowledge sources — consult them, in this order, before answering',
          '',
          '| Source | Covers |',
          '|---|---|',
          ...agent.knowledgeSources.map(k => `| ${k.source} | ${k.covers} |`),
          '',
        ]
      : []),
    '## Outputs',
    '',
    ...bullets(c.outputs),
    '',
    '## Constraints',
    '',
    ...principles.map(p => `- **${p.id} — ${p.principle}** (${p.severity}). ${p.statement}`),
    ...bullets(c.constraints),
    '',
    ...(agent.extraSections ?? []).flatMap(sec => [`## ${sec.heading}`, '', ...sec.lines, '']),
    '## Handoff',
    '',
    ...bullets(c.handoff),
    '',
    '## Validation checklist',
    '',
    ...c.validationChecklist.map(v => `- [ ] ${v}`),
    '',
    '## Audit output format',
    '',
    `| ${c.auditOutputColumns.join(' | ')} |`,
    `|${c.auditOutputColumns.map(() => '---').join('|')}|`,
    '',
    'One row per finding. Severity is the rule\'s own (`MUST`/`SHOULD`, blocking or not); skipped or not-applicable rules go in their own rows with Issue Type `unknown`.',
    '',
  ].join('\n');
}

/** Directory, relative to the repository root, of the Claude Code plugin that ships the built-in agents. */
export const CLAUDE_CODE_PLUGIN_AGENTS_DIR = 'plugins/evolith-governance/agents';

/**
 * A Claude Code subagent file (`agents/<name>.md` of the plugin): YAML
 * frontmatter (`name`, `description`) followed by the same AGENT.md the CLI
 * and MCP install into a satellite, so the three surfaces cannot drift.
 * Generated by `.harness/scripts/generate-plugin-agents.mjs`.
 */
export function renderClaudeCodeAgent(agent: BuiltinAgent): string {
  const description = `${agent.description.en} Install it in a satellite with \`evolith agents --install ${agent.name}\`.`;
  return [
    '---',
    `name: ${agent.name}`,
    `description: ${JSON.stringify(description)}`,
    '---',
    '',
    '<!-- Generated from the Evolith Core built-in agent catalog (core-domain builtin-agents.ts). Do not edit by hand: run `node .harness/scripts/generate-plugin-agents.mjs`. -->',
    '',
    renderBuiltinAgentInstructions(agent),
  ].join('\n');
}
