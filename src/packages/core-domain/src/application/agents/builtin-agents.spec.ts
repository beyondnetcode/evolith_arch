import {
  BUILTIN_AGENTS,
  buildBuiltinAgentRuleset,
  findBuiltinAgent,
  KRATOS,
  renderBuiltinAgentInstructions,
  REQUIRED_PERSONA_SECTIONS,
  BUILTIN_AGENT_SUITES,
  findBuiltinAgentSuite,
  SDLC_SUITE,
  suiteAgents,
  CLAUDE_CODE_PLUGIN_AGENTS_DIR,
  renderClaudeCodeAgent,
} from './builtin-agents';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ARCHITECT, DISCOVERY, SDLC_PERSONA_TEMPLATE, SDLC_PERSONAS } from './sdlc-personas';

describe('built-in agents · Kratos, the Evolith expert', () => {
  it('is always in the catalog, first and recommended', () => {
    expect(BUILTIN_AGENTS[0]).toBe(KRATOS);
    expect(KRATOS.name).toBe('kratos');
    expect(KRATOS.recommended).toBe(true);
  });

  it('is found case-insensitively and nothing else is', () => {
    expect(findBuiltinAgent(' Kratos ')).toBe(KRATOS);
    expect(findBuiltinAgent('my-agent')).toBeUndefined();
    expect(findBuiltinAgent(undefined)).toBeUndefined();
  });

  it('builds a ruleset the agent validators accept, with the KRA principles', () => {
    const ruleset = buildBuiltinAgentRuleset(KRATOS);
    expect(ruleset.agent).toEqual(expect.objectContaining({ name: 'kratos', template: 'kratos' }));
    expect(ruleset.ruleset.version).toBeTruthy();
    const ids = ruleset.principles.map(p => p.id);
    expect(ids).toEqual(expect.arrayContaining(['AGT-01', 'AGT-02', 'KRA-01', 'KRA-02', 'KRA-03', 'KRA-04', 'KRA-05']));
    for (const p of ruleset.principles) expect(p.severity).toBeTruthy();
  });

  it('renders instructions that send the agent to the CLI and MCP before answering', () => {
    const md = renderBuiltinAgentInstructions(KRATOS);
    expect(md).toContain('evolith api --list');
    expect(md).toContain('evolith validate --engine opa --format json');
    expect(md).toContain('MCP');
    expect(md).toContain(KRATOS.description.es);
  });

  describe('persona contract (AGENTS.md · Agent Update Quality)', () => {
    const md = renderBuiltinAgentInstructions(KRATOS);
    const headings = md.split('\n').filter(l => l.startsWith('## ')).map(l => l.slice(3).trim());

    it('requires exactly the seven persona sections', () => {
      expect([...REQUIRED_PERSONA_SECTIONS]).toEqual([
        'Scope',
        'Inputs',
        'Outputs',
        'Constraints',
        'Handoff',
        'Validation checklist',
        'Audit output format',
      ]);
    });

    it.each([...REQUIRED_PERSONA_SECTIONS])('renders a non-empty "%s" section', section => {
      expect(headings).toContain(section);
      const start = md.indexOf(`## ${section}\n`);
      const next = md.indexOf('\n## ', start + 1);
      const body = md.slice(start + section.length + 4, next === -1 ? undefined : next).trim();
      expect(body.length).toBeGreaterThan(0);
    });

    it('declares a non-empty contract for every built-in agent', () => {
      for (const agent of BUILTIN_AGENTS) {
        const c = agent.contract;
        for (const list of [c.scope, c.inputs, c.outputs, c.constraints, c.handoff, c.validationChecklist, c.auditOutputColumns]) {
          expect(list.length).toBeGreaterThan(0);
        }
      }
    });

    it('lists the KRA principles as constraints and names handoff roles', () => {
      const constraints = md.slice(md.indexOf('## Constraints'), md.indexOf('## How to work'));
      for (const id of ['KRA-01', 'KRA-02', 'KRA-03', 'KRA-04', 'KRA-05']) expect(constraints).toContain(id);
      const handoff = md.slice(md.indexOf('## Handoff'), md.indexOf('## Validation checklist'));
      expect(handoff).toContain('@architect');
      expect(handoff).toContain('@dev');
    });

    it('renders the validation checklist as checkboxes and the audit format as a table header', () => {
      expect(md).toMatch(/## Validation checklist\n\n- \[ \] /);
      expect(md).toContain(`| ${KRATOS.contract.auditOutputColumns.join(' | ')} |`);
      expect(KRATOS.contract.auditOutputColumns).toEqual(expect.arrayContaining(['Severity', 'Recommended Fix']));
    });
  });
});

describe('built-in agents · the SDLC personas', () => {
  const HANDLES = ['@winston', '@po', '@analyst', '@pm', '@architect', '@sm', '@dev', '@qa', '@docs', '@devops'];

  it('ships the ten agent-specs personas plus the orchestrator and the discovery pipeline, after Kratos', () => {
    expect(BUILTIN_AGENTS[0]).toBe(KRATOS);
    const handles = SDLC_PERSONAS.map(p => p.handle);
    expect(handles).toEqual(expect.arrayContaining([...HANDLES, '@orchestrator', '@discovery']));
    expect(SDLC_PERSONAS).toHaveLength(12);
    for (const p of SDLC_PERSONAS) {
      expect(BUILTIN_AGENTS).toContain(p);
      expect(p.recommended).toBe(false);
      expect(p.template).toBe(SDLC_PERSONA_TEMPLATE);
    }
    expect(new Set(BUILTIN_AGENTS.map(a => a.name)).size).toBe(BUILTIN_AGENTS.length);
  });

  it('is found by install name or by handle', () => {
    expect(findBuiltinAgent('architect')).toBe(ARCHITECT);
    expect(findBuiltinAgent(' @Architect ')).toBe(ARCHITECT);
  });

  it.each(SDLC_PERSONAS.map(p => [p.handle as string, p] as const))('%s renders the seven AGENTS.md sections, non-empty', (_h, p) => {
    const md = renderBuiltinAgentInstructions(p);
    for (const section of REQUIRED_PERSONA_SECTIONS) {
      const start = md.indexOf(`## ${section}\n`);
      expect(start).toBeGreaterThanOrEqual(0);
      const next = md.indexOf('\n## ', start + 1);
      expect(md.slice(start + section.length + 4, next === -1 ? undefined : next).trim().length).toBeGreaterThan(0);
    }
    expect(md).toContain(p.description.es);
    expect(md).toContain(`| ${p.contract.auditOutputColumns.join(' | ')} |`);
    expect(md).not.toContain('KRA-01');
  });

  it('installs the Shared Operating Contract as SDLC principles', () => {
    const ids = buildBuiltinAgentRuleset(ARCHITECT).principles.map(p => p.id);
    expect(ids).toEqual(expect.arrayContaining(['AGT-01', 'AGT-02', 'SDLC-01', 'SDLC-02', 'SDLC-03']));
    expect(ids).not.toContain('KRA-01');
    expect(renderBuiltinAgentInstructions(ARCHITECT)).toContain('SDLC-03');
  });

  it('documents the discovery pipeline in its own section', () => {
    expect(renderBuiltinAgentInstructions(DISCOVERY)).toMatch(/## Pipeline\n\n\| Agent \| Output \| Hands off to \|/);
  });

  it('offers the full suite under one name and its aliases', () => {
    expect(findBuiltinAgentSuite('sdlc')).toBe(SDLC_SUITE);
    expect(findBuiltinAgentSuite('ALL')).toBe(SDLC_SUITE);
    expect(findBuiltinAgentSuite('architect')).toBeUndefined();
    expect(BUILTIN_AGENT_SUITES).toContain(SDLC_SUITE);
    expect(suiteAgents(SDLC_SUITE)).toEqual([...BUILTIN_AGENTS]);
    for (const s of BUILTIN_AGENT_SUITES) {
      for (const n of [s.name, ...s.aliases]) expect(findBuiltinAgent(n)).toBeUndefined();
    }
  });
});

describe('built-in agents · Claude Code plugin', () => {
  const repoRoot = resolve(__dirname, '../../../../../..');
  const pluginDir = join(repoRoot, CLAUDE_CODE_PLUGIN_AGENTS_DIR);

  it('renders a subagent file with name/description frontmatter and the AGENT.md body', () => {
    const md = renderClaudeCodeAgent(ARCHITECT);
    expect(md).toMatch(/^---\nname: architect\ndescription: ".+"\n---\n/);
    expect(md).toContain('evolith agents --install architect');
    expect(md).toContain(renderBuiltinAgentInstructions(ARCHITECT));
  });

  it('ships exactly the catalog, byte for byte (regenerate with .harness/scripts/generate-plugin-agents.mjs)', () => {
    expect(existsSync(pluginDir)).toBe(true);
    const files = readdirSync(pluginDir).filter(f => f.endsWith('.md')).sort();
    expect(files).toEqual(BUILTIN_AGENTS.map(a => `${a.name}.md`).sort());
    for (const agent of BUILTIN_AGENTS) {
      expect(readFileSync(join(pluginDir, `${agent.name}.md`), 'utf8')).toBe(renderClaudeCodeAgent(agent));
    }
  });
});
