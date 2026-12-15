import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import chalk from 'chalk';
import { parseAgentList } from '@beyondnet/evolith-core-domain/application/agents/satellite-assistant';
import type { InitializeSatelliteInput, SatelliteAssistantSummary } from '@beyondnet/evolith-core-domain/domain/satellite-record';

/** `--agents` help shared by `satellite:create` and `satellite:adopt`. */
export const SATELLITE_AGENTS_OPTION_DESCRIPTION =
  'Built-in agents to install, comma-separated: `sdlc` (Kratos and every SDLC persona), `kratos`, `architect`, `dev`… ' +
  'The assistant files (AGENTS.md, CLAUDE.md, .claude/agents, Cursor, Copilot, .mcp.json) are committed either way';

/** The use-case `assistant` input for a `--agents` value; the bridge is always written. */
export function satelliteAssistantInput(agents: unknown): NonNullable<InitializeSatelliteInput['assistant']> {
  // A bare `--agents` (no value) arrives as `true`: no agents, bridge only.
  return { agents: typeof agents === 'string' ? parseAgentList(agents) : [], mcpVersion: cliVersion() };
}

/** Warnings worth showing for an assistant setup (unknown agents, skipped files, failure). */
export function satelliteAssistantWarnings(summary: SatelliteAssistantSummary | undefined): string[] {
  if (!summary) return [];
  const warnings: string[] = [];
  if (summary.error) warnings.push(`Agents/assistant files not set up: ${summary.error}. Run \`evolith agents sync\` in a clone.`);
  if (summary.unknown.length > 0) warnings.push(`Unknown agent(s) not installed: ${summary.unknown.join(', ')}. See \`evolith agents --list\`.`);
  for (const s of summary.skipped) warnings.push(`${s.path}: ${s.reason}`);
  return warnings;
}

/** Human-readable lines for the assistant setup. */
export function printSatelliteAssistant(summary: SatelliteAssistantSummary | undefined, indent = ''): void {
  if (!summary || summary.error) return;
  const agents = summary.agents.length > 0 ? summary.agents.map(a => `@${a}`).join(', ') : chalk.dim('none (bridge only)');
  console.log(`${indent}${chalk.bold('Agents:')}   ${agents}`);
  console.log(`${indent}${chalk.bold('Files:')}    ${summary.written.length} committed, ${summary.unchanged.length} unchanged, ${summary.skipped.length} skipped`);
}

/** This CLI's version, used to pin the MCP server the bridge configures. */
function cliVersion(): string | undefined {
  try {
    return (JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'package.json'), 'utf-8')) as { version?: string }).version;
  } catch {
    return undefined;
  }
}
