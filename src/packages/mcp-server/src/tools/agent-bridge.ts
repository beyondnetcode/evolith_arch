import { syncAssistantBridge } from '@beyondnet/evolith-core-domain/application/agents/assistant-bridge';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import type { IFileSystem } from '@beyondnet/evolith-core';

/** This server's version: the bridge pins the MCP server it configures to it. */
function mcpVersion(): string | undefined {
  try {
    return (JSON.parse(readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf-8')) as { version?: string }).version;
  } catch {
    return undefined;
  }
}

/**
 * Regenerates the assistant bridge (AGENTS.md, CLAUDE.md, .claude/agents,
 * Cursor, Copilot, MCP config) after any change to the installed agents — the
 * same core-domain function the CLI calls, so both surfaces write the same files.
 */
export async function syncBridge(dir: string, fs: IFileSystem) {
  const r = await syncAssistantBridge(fs, dir, { mcpVersion: mcpVersion() });
  return { agents: r.agents, instructionsCreated: r.instructionsCreated, written: r.written, removed: r.removed, skipped: r.skipped };
}
