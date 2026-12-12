import {
  BUILTIN_AGENTS,
  buildBuiltinAgentRuleset,
  findBuiltinAgent,
  KRATOS,
  renderBuiltinAgentInstructions,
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
});
