import {
  BUILTIN_AGENTS,
  buildBuiltinAgentRuleset,
  findBuiltinAgent,
  KRATOS,
  renderBuiltinAgentInstructions,
  REQUIRED_PERSONA_SECTIONS,
} from './builtin-agents';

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
