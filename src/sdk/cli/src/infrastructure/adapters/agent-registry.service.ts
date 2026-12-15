import { IFileSystem } from '@beyondnet/evolith-core-domain/domain/interfaces';
import { AgentRegistry } from '@beyondnet/evolith-core-domain/application/agents/agent-registry';

export type {
  AgentInfo,
  AgentRecord,
  AgentRegistryFile as AgentRegistry,
} from '@beyondnet/evolith-core-domain/application/agents/agent-registry';

/**
 * The CLI's handle on the installed agents. The record itself (config, ruleset,
 * registry entry, AGENT.md, version bump, removal) lives in core-domain, so the
 * MCP server reads and writes exactly the same files (GH #878).
 */
export class AgentRegistryService extends AgentRegistry {
  constructor(fs: IFileSystem) {
    super(fs);
  }
}
