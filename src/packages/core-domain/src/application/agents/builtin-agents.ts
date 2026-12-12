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

export interface BuiltinAgent {
  /** Install name — also the directory under `rulesets/agents/`. */
  readonly name: string;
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
}

export const KRATOS_AGENT_NAME = 'kratos';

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
});

/** Every built-in agent, recommended first. */
export const BUILTIN_AGENTS: readonly BuiltinAgent[] = Object.freeze([KRATOS]);

export function findBuiltinAgent(name: string | undefined): BuiltinAgent | undefined {
  if (!name) return undefined;
  const wanted = name.trim().toLowerCase();
  return BUILTIN_AGENTS.find(a => a.name === wanted);
}

/** Principles specific to Kratos, on top of the enterprise-equivalent base. */
const KRATOS_PRINCIPLES = [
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
] as const;

/**
 * The ruleset Kratos installs: the enterprise base (identity, audit trail,
 * approval chain, the selected ADRs/rulesets) plus the KRA-* principles.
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
    principles: [...base.principles, ...(agent.name === KRATOS_AGENT_NAME ? KRATOS_PRINCIPLES.map(p => ({ ...p })) : [])],
  };
}

/** `AGENT.md`: the operating instructions an LLM host loads for this agent. */
export function renderBuiltinAgentInstructions(agent: BuiltinAgent): string {
  return [
    `# ${agent.displayName}`,
    '',
    agent.description.en,
    '',
    `> ES: ${agent.description.es}`,
    '',
    '## Expertise',
    '',
    ...agent.expertise.map(e => `- ${e}`),
    '',
    '## Knowledge sources — consult them, in this order, before answering',
    '',
    '| Source | Covers |',
    '|---|---|',
    ...agent.knowledgeSources.map(k => `| ${k.source} | ${k.covers} |`),
    '',
    '## Operating principles',
    '',
    ...(agent.name === KRATOS_AGENT_NAME ? KRATOS_PRINCIPLES.map(p => `- **${p.id} — ${p.principle}.** ${p.statement}`) : []),
    '',
    '## How to work',
    '',
    '1. Read `evolith.yaml` to learn the satellite\'s Core version and lifecycle phase.',
    '2. Run `evolith validate --engine opa --format json` and read the verdicts, distinguishing failed, skipped and not-applicable.',
    '3. For a phase question, run `evolith sdlc status` and read the gate file for the next phase.',
    '4. Propose the smallest change that satisfies the rule, and name the rule it satisfies.',
    '',
  ].join('\n');
}
