import {
  BuiltinAgent,
  buildBuiltinAgentRuleset,
  renderBuiltinAgentInstructions,
} from '@beyondnet/evolith-core-domain/application/agents/builtin-agents';
import { resolveBuiltinAgentNames } from '@beyondnet/evolith-core-domain/application/agents/satellite-assistant';
import { builtinAgentConfig } from '@beyondnet/evolith-core-domain/application/agents/agent-registry';
import { AgentInfo, AgentRegistryService } from './agent-registry.service';

export { builtinAgentConfig };

/** Writes one built-in agent: agent.config.json, agent.rules.json, registry entry and AGENT.md. */
export async function writeBuiltinAgentFiles(registry: AgentRegistryService, repoDir: string, agent: BuiltinAgent): Promise<AgentInfo> {
  // Same steps as core-domain `AgentRegistry.installBuiltinAgent`, which the MCP server calls.
  const config = builtinAgentConfig(agent);
  await registry.installAgent(repoDir, config, buildBuiltinAgentRuleset(agent));
  await registry.writeAgentFiles(repoDir, agent.name, { [agent.instructionsFile]: renderBuiltinAgentInstructions(agent) });
  return config;
}

/**
 * Resolves a list of names (`sdlc`, `all`, `kratos`, `@architect`…) to built-in
 * agents, suites expanded, duplicates removed. Unknown names come back apart so
 * the caller can report them instead of silently dropping them. Shared with
 * `satellite create/adopt` through core-domain.
 */
export const resolveBuiltinAgents = resolveBuiltinAgentNames;
