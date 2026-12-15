import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GitHubApiAdapter } from '@beyondnet/evolith-infra-providers';
import type { IGitHubApiClient } from '@beyondnet/evolith-core-domain';
import {
  installSatelliteAssistant,
  parseAgentList,
} from '@beyondnet/evolith-core-domain/application/agents/satellite-assistant';
import type { SatelliteAssistantSummary } from '@beyondnet/evolith-core-domain/domain/satellite-record';

/** `agents` input shared by `evolith-satellite-create` and `evolith-satellite-adopt`. */
export const SATELLITE_AGENTS_PROPERTY = {
  oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
  description:
    'Built-in agents to install in the repository: `sdlc` (Kratos and every SDLC persona), `kratos`, persona names; ' +
    'comma-separated or an array. The assistant files (AGENTS.md, CLAUDE.md, .claude/agents, Cursor, Copilot, .mcp.json) are committed either way.',
} as const;

/** Reads the `agents` tool argument: a comma-separated string or an array of names. */
export function agentsArgument(value: unknown): string[] {
  if (typeof value === 'string') return parseAgentList(value);
  if (Array.isArray(value)) return parseAgentList(value.filter((v): v is string => typeof v === 'string'));
  return [];
}

/**
 * Installs the agents and the assistant bridge in the satellite repository.
 * Never throws: a failure is reported in the summary, the satellite stays.
 */
export async function setUpSatelliteAssistant(
  client: IGitHubApiClient,
  request: { owner: string; repo: string; mode: 'create' | 'adopt'; branch?: string; agents: string[] },
): Promise<SatelliteAssistantSummary> {
  try {
    return await installSatelliteAssistant(client, { ...request, mcpVersion: mcpServerVersion() });
  } catch (error) {
    return {
      agents: [],
      unknown: [],
      written: [],
      unchanged: [],
      skipped: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** The GitHub client the satellite tools commit through. */
export function createGitHubClient(token: string): IGitHubApiClient {
  return new GitHubApiAdapter(token);
}

/** This server's version, used to pin the MCP server the bridge configures. */
function mcpServerVersion(): string | undefined {
  try {
    return (JSON.parse(readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf-8')) as { version?: string }).version;
  } catch {
    return undefined;
  }
}
