/** Renders the assistant bridge files (pure, no I/O). See `assistant-bridge.ts`. */
import { AGENTS_DIR, BridgeAgent, BridgeFile, BridgeOptions, GENERATED_NOTICE, MCP_PACKAGE, orderBridgeAgents, titleCase, wrapBlock } from './assistant-bridge-model';

// ---------------------------------------------------------------------------

const cell = (s: string) => s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');

function agentsBlock(agents: readonly BridgeAgent[], lang: 'en' | 'es'): string {
  const ordered = orderBridgeAgents(agents);
  const es = lang === 'es';
  const table = ordered.length === 0
    ? [es
        ? '_Aún no hay agentes instalados._ Instala la suite con `evolith agents --install sdlc` (o uno solo con `evolith agents --install <nombre>`); este bloque se regenera solo.'
        : '_No agents installed yet._ Install the suite with `evolith agents --install sdlc` (or one with `evolith agents --install <name>`); this block regenerates itself.']
    : [
        es ? '| Mención | Agente | Propósito | Definición |' : '| Mention | Agent | Purpose | Definition |',
        '|---|---|---|---|',
        ...ordered.map(a =>
          `| \`@${a.name}\` | ${cell(a.title)} | ${cell(es ? a.description.es ?? a.description.en : a.description.en)} | [\`AGENT.md\`](${AGENTS_DIR}/${a.name}/AGENT.md) |`),
      ];
  const example = ordered.find(a => a.name === 'winston') ?? ordered.find(a => a.name !== 'orchestrator') ?? { name: 'architect', title: 'Architect' };
  const exampleName = titleCase(example.name);
  const hasOrchestrator = ordered.some(a => a.name === 'orchestrator');
  const body = es
    ? [
        `Este repositorio está gobernado por [Evolith](./evolith.yaml). Sus agentes están instalados en \`${AGENTS_DIR}/\` y funcionan con cualquier LLM o asistente de código: cada agente se define una sola vez en su \`AGENT.md\` (la persona) y en \`agent.rules.json\` (las reglas que verifica el CLI de evolith).`,
        '',
        '## Cómo usar un agente',
        '',
        `Cuando el usuario mencione un agente —\`@${example.name}\`, o solo su nombre, como «${exampleName}»— actúa como ese agente:`,
        '',
        `1. Lee \`${AGENTS_DIR}/<nombre>/AGENT.md\` y síguelo: alcance, fuentes de conocimiento, salidas, restricciones y traspaso.`,
        `2. Lee \`${AGENTS_DIR}/<nombre>/agent.rules.json\`. Los principios \`MUST\` marcados como \`blocking\` nunca se eximen.`,
        '3. Responde con evidencia (archivos del repositorio, salida del CLI `evolith` o las herramientas MCP de Evolith), nunca de memoria.',
        '',
        ...(hasOrchestrator ? ['Si el pedido no nombra un agente y no está claro a quién le toca, empieza por `@orchestrator`, que lo enruta.', ''] : []),
        '## Agentes',
        '',
        ...table,
        '',
        '## Herramientas de Evolith',
        '',
        '- CLI: `evolith validate`, `evolith sdlc status`, `evolith agents --list`, `evolith agents validate --name <agente>`; `evolith agents sync` regenera este bloque.',
        '- Servidor MCP: herramientas `evolith-*` (validate, sdlc-status, adr-list, agent-list, knowledge-search…), configurado en `.mcp.json`.',
        '- Taxonomía: `src/`, `tests/`, `docs/`; nombres en kebab-case; los documentos mantienen su par EN/ES (`.md` / `.es.md`).',
      ]
    : [
        `This repository is governed by [Evolith](./evolith.yaml). Its agents are installed in \`${AGENTS_DIR}/\` and work with any LLM or coding assistant: each agent is defined once in its \`AGENT.md\` (the persona) and \`agent.rules.json\` (the rules the evolith CLI checks).`,
        '',
        '## How to use an agent',
        '',
        `When the user mentions an agent — \`@${example.name}\`, or just its name, such as "${exampleName}" — act as that agent:`,
        '',
        `1. Read \`${AGENTS_DIR}/<name>/AGENT.md\` and follow it: scope, knowledge sources, outputs, constraints and handoff.`,
        `2. Read \`${AGENTS_DIR}/<name>/agent.rules.json\`. \`MUST\` principles marked \`blocking\` are never waived.`,
        '3. Answer from evidence (repository files, `evolith` CLI output or the Evolith MCP tools), never from memory.',
        '',
        ...(hasOrchestrator ? ['If the request names no agent and its owner is unclear, start with `@orchestrator`, which routes it.', ''] : []),
        '## Agents',
        '',
        ...table,
        '',
        '## Evolith tooling',
        '',
        '- CLI: `evolith validate`, `evolith sdlc status`, `evolith agents --list`, `evolith agents validate --name <agent>`; `evolith agents sync` regenerates this block.',
        '- MCP server: tools `evolith-*` (validate, sdlc-status, adr-list, agent-list, knowledge-search…), configured in `.mcp.json`.',
        '- Taxonomy: `src/`, `tests/`, `docs/`; kebab-case file names; documents keep their EN/ES pair (`.md` / `.es.md`).',
      ];
  return body.join('\n');
}

/** The default AGENTS.md / AGENTS.es.md (heading and navigation outside the managed block). */
export function renderAgentsIndex(repoName: string, agents: readonly BridgeAgent[], lang: 'en' | 'es' = 'en'): string {
  const nav = lang === 'es' ? '> Navegación bilingüe: [English](./AGENTS.md)' : '> Bilingual navigation: [Español](./AGENTS.es.md)';
  return [`# AGENTS.md — ${repoName}`, '', nav, '', wrapBlock(agentsBlock(agents, lang)), ''].join('\n');
}

function claudeSubagent(agent: BridgeAgent): string {
  const description = `Evolith agent @${agent.name} (${agent.title}): ${agent.description.en} Use when the user mentions @${agent.name} or ${titleCase(agent.name)}, or the task is in this agent's scope.`;
  return [
    '---',
    `name: ${agent.name}`,
    `description: ${JSON.stringify(description)}`,
    '---',
    GENERATED_NOTICE,
    '',
    `You are the Evolith agent **@${agent.name}: ${agent.title}** in this repository.`,
    '',
    'Before anything else, read and follow these two files; they are the single source of truth for your role and override anything here:',
    '',
    `1. \`${AGENTS_DIR}/${agent.name}/AGENT.md\`: scope, knowledge sources, outputs, constraints, handoff and output format.`,
    `2. \`${AGENTS_DIR}/${agent.name}/agent.rules.json\`: your principles. \`MUST\` principles marked \`blocking\` are never waived.`,
    '',
    'Work from evidence (repository files, `evolith` CLI output, the Evolith MCP tools), cite your sources, and hand off out-of-scope work to the agent your `AGENT.md` names. See `AGENTS.md` for the other agents.',
    '',
  ].join('\n');
}

function mentions(agents: readonly BridgeAgent[]): string {
  return orderBridgeAgents(agents).map(a => `\`@${a.name}\``).join(', ') || '_none installed yet_';
}

function mcpServerEntry(opts: BridgeOptions, withType: boolean) {
  const pkg = opts.mcpVersion ? `${MCP_PACKAGE}@${opts.mcpVersion}` : MCP_PACKAGE;
  return { ...(withType ? { type: 'stdio' } : {}), command: 'npx', args: ['-y', pkg] };
}

/** Every bridge file for this set of agents. Pure: no I/O. */
export function renderAssistantBridge(agents: readonly BridgeAgent[], opts: BridgeOptions): BridgeFile[] {
  const ordered = orderBridgeAgents(agents);
  return [
    { path: 'AGENTS.md', mode: 'block', content: renderAgentsIndex(opts.repoName, ordered, 'en') },
    { path: 'AGENTS.es.md', mode: 'block', content: renderAgentsIndex(opts.repoName, ordered, 'es') },
    {
      path: 'CLAUDE.md',
      mode: 'block',
      content: ['# CLAUDE.md', '', wrapBlock('The agents and rules of this repository are in AGENTS.md, which applies to Claude too:\n\n@AGENTS.md'), ''].join('\n'),
    },
    {
      path: '.github/copilot-instructions.md',
      mode: 'block',
      content: [
        '# Copilot instructions',
        '',
        wrapBlock(
          `This repository is governed by Evolith and defines its agents in [AGENTS.md](../AGENTS.md). When the user mentions an agent (\`@${ordered.find(a => a.name !== 'orchestrator')?.name ?? 'architect'}\`, or just its name), read \`${AGENTS_DIR}/<name>/AGENT.md\` and \`agent.rules.json\` and act as that agent. Agents: ${mentions(ordered)}.`,
        ),
        '',
      ].join('\n'),
    },
    {
      path: '.cursor/rules/evolith-agents.mdc',
      mode: 'whole',
      content: [
        '---',
        `description: ${JSON.stringify(`Evolith agents of this repository (${ordered.map(a => `@${a.name}`).join(', ') || 'none installed yet'})`)}`,
        'alwaysApply: true',
        '---',
        GENERATED_NOTICE,
        '',
        `This repository defines its agents in AGENTS.md. When the user mentions one (\`@<name>\`, or its name), read \`${AGENTS_DIR}/<name>/AGENT.md\` and \`agent.rules.json\` and act as that agent.`,
        '',
        '@AGENTS.md',
        '',
      ].join('\n'),
    },
    ...ordered.map<BridgeFile>(a => ({ path: `.claude/agents/${a.name}.md`, mode: 'whole', content: claudeSubagent(a) })),
    { path: '.mcp.json', mode: 'json-mcp', content: JSON.stringify({ mcpServers: { evolith: mcpServerEntry(opts, true) } }) },
    { path: '.cursor/mcp.json', mode: 'json-mcp', content: JSON.stringify({ mcpServers: { evolith: mcpServerEntry(opts, false) } }) },
    { path: '.vscode/mcp.json', mode: 'json-mcp', content: JSON.stringify({ servers: { evolith: mcpServerEntry(opts, true) } }) },
  ];
}

