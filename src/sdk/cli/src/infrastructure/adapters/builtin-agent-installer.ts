import {
  BuiltinAgent,
  buildBuiltinAgentRuleset,
  findBuiltinAgent,
  findBuiltinAgentSuite,
  renderBuiltinAgentInstructions,
  suiteAgents,
} from '@beyondnet/evolith-core-domain/application/agents/builtin-agents';
import { AgentInfo, AgentRegistryService } from './agent-registry.service';

/** Config recorded for a built-in agent, exactly as the Core defines it. */
export function builtinAgentConfig(agent: BuiltinAgent): AgentInfo {
  return {
    name: agent.name,
    version: '1.0.0',
    template: agent.template,
    description: agent.description.en,
    adrs: [...agent.adrs],
    rulesets: [...agent.rulesets],
    rulesetFiles: ['agent.rules.json'],
    installedAt: new Date().toISOString(),
  };
}

/** Writes one built-in agent: agent.config.json, agent.rules.json, registry entry and AGENT.md. */
export async function writeBuiltinAgentFiles(registry: AgentRegistryService, repoDir: string, agent: BuiltinAgent): Promise<AgentInfo> {
  const config = builtinAgentConfig(agent);
  await registry.installAgent(repoDir, config, buildBuiltinAgentRuleset(agent));
  await registry.writeAgentFiles(repoDir, agent.name, { [agent.instructionsFile]: renderBuiltinAgentInstructions(agent) });
  return config;
}

/**
 * Resolves a list of names (`sdlc`, `all`, `kratos`, `@architect`…) to built-in
 * agents, suites expanded, duplicates removed. Unknown names come back apart so
 * the caller can report them instead of silently dropping them.
 */
export function resolveBuiltinAgents(names: readonly string[]): { agents: BuiltinAgent[]; unknown: string[] } {
  const agents: BuiltinAgent[] = [];
  const unknown: string[] = [];
  for (const raw of names.map(n => n.trim()).filter(Boolean)) {
    const suite = findBuiltinAgentSuite(raw);
    const found = suite ? suiteAgents(suite) : [findBuiltinAgent(raw)].filter((a): a is BuiltinAgent => a !== undefined);
    if (found.length === 0) unknown.push(raw);
    for (const a of found) if (!agents.some(x => x.name === a.name)) agents.push(a);
  }
  return { agents, unknown };
}
