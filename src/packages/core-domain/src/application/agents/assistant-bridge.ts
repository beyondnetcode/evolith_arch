/**
 * The assistant bridge: the files that let any LLM or coding assistant find the
 * Evolith agents installed in a satellite.
 *
 * An agent is defined once, in `rulesets/agents/<name>/AGENT.md` (the persona)
 * and `agent.rules.json` (the rules the CLI checks). Assistants do not look
 * there on their own, so the bridge renders thin adapters that point at those
 * files and never restate them:
 *
 *   - `AGENTS.md` / `AGENTS.es.md` — the cross-tool convention: mention table
 *     and how to act as an agent, `@orchestrator` as the default entry point.
 *   - `CLAUDE.md` — imports `@AGENTS.md`.
 *   - `.claude/agents/<name>.md` — one Claude Code subagent per agent.
 *   - `.cursor/rules/evolith-agents.mdc` and `.github/copilot-instructions.md`.
 *   - `.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json` — the Evolith MCP server.
 *
 * Regeneration is idempotent and respects the user's edits: shared files carry
 * a managed block between markers and only that block is rewritten; files that
 * are wholly generated carry a notice and are only overwritten while it is
 * there; MCP configs only gain the `evolith` server when it is missing.
 *
 * CLI (`evolith agents`, `evolith init`, `evolith docs`) and MCP (agent tools,
 * docs scaffold) all call these functions, so both surfaces write the same files.
 */
export * from './assistant-bridge-model';
export * from './custom-agent-instructions';
export * from './assistant-bridge-render';
export * from './assistant-bridge-merge';
export * from './assistant-bridge-sync';
