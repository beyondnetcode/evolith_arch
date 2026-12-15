/** Merges a rendered bridge file with what is on disk, respecting the user's edits. */
import { BLOCK_END, BridgeFile, GENERATED_NOTICE, LEGACY_DOCS_AGENTS_MD, LEGACY_NOTICE, findBlockStart } from './assistant-bridge-model';

// ---------------------------------------------------------------------------

function extractBlock(content: string): string | undefined {
  const start = findBlockStart(content);
  if (start < 0) return undefined;
  const end = content.indexOf(BLOCK_END, start);
  return end < 0 ? undefined : content.slice(start, end + BLOCK_END.length);
}

export type MergeOutcome =
  | { action: 'write'; content: string }
  | { action: 'unchanged' }
  | { action: 'skip'; reason: string };

/** Decides what to write for one bridge file given what is on disk (`undefined`: absent). */
export function mergeBridgeFile(file: BridgeFile, existing: string | undefined): MergeOutcome {
  const write = (content: string): MergeOutcome => (content === existing ? { action: 'unchanged' } : { action: 'write', content });
  if (existing === undefined) return { action: 'write', content: file.mode === 'json-mcp' ? `${JSON.stringify(JSON.parse(file.content), null, 2)}\n` : file.content };

  if (file.mode === 'json-mcp') {
    let current: Record<string, Record<string, unknown> | undefined>;
    try {
      current = JSON.parse(existing);
    } catch {
      return { action: 'skip', reason: 'not valid JSON; add the evolith MCP server by hand' };
    }
    const wanted = JSON.parse(file.content) as Record<string, Record<string, unknown>>;
    const key = Object.keys(wanted)[0];
    if (current?.[key] && typeof current[key] === 'object' && 'evolith' in (current[key] as object)) return { action: 'unchanged' };
    const next = { ...current, [key]: { ...(current?.[key] ?? {}), ...wanted[key] } };
    return write(`${JSON.stringify(next, null, 2)}\n`);
  }

  const legacy = existing.startsWith(LEGACY_NOTICE) || existing.trim().startsWith(LEGACY_DOCS_AGENTS_MD);
  if (file.mode === 'whole') {
    // The hand-made bridge put its notice after the frontmatter, not on line 1.
    if (legacy || existing.includes(GENERATED_NOTICE) || existing.includes(LEGACY_NOTICE)) return write(file.content);
    return { action: 'skip', reason: 'edited by hand (no evolith:generated line); left untouched' };
  }

  // block mode
  if (legacy) return write(file.content);
  const block = extractBlock(file.content)!;
  const current = extractBlock(existing);
  if (current !== undefined) return write(existing.replace(current, block));
  // A CLAUDE.md that already imports AGENTS.md needs nothing more.
  if (file.path === 'CLAUDE.md' && /^@AGENTS\.md\s*$/m.test(existing)) return { action: 'unchanged' };
  return write(`${existing.replace(/\s*$/, '')}\n\n${block}\n`);
}

