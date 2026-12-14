/**
 * C-09 — the evolith-governance PreToolUse guard denies edits to the standard
 * inside a satellite and allows everything in the Core.
 *
 *   node --test .harness/scripts/plugin-guard-standard.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decide, readManifest } from '../../plugins/evolith-governance/hooks/guard-standard.mjs';

const HOOK = resolve(dirname(fileURLToPath(import.meta.url)), '../../plugins/evolith-governance/hooks/guard-standard.mjs');

function repo(manifest) {
  const root = mkdtempSync(join(tmpdir(), 'evolith-guard-'));
  if (manifest !== undefined) writeFileSync(join(root, 'evolith.yaml'), manifest);
  mkdirSync(join(root, 'src', 'app'), { recursive: true });
  return root;
}

const SATELLITE = `apiVersion: evolith.dev/v1
kind: Satellite
metadata:
  name: demo
spec:
  documentation:
    languages: [es]
`;

test('readManifest reads kind and both list styles of languages', () => {
  assert.deepEqual(readManifest(SATELLITE), { kind: 'Satellite', audience: undefined, languages: ['es'] });
  assert.deepEqual(readManifest('kind: Satellite\nmetadata:\n  audience: satellite\nspec:\n  documentation:\n    languages:\n      - es\n      - pt\n'), { kind: 'Satellite', audience: 'satellite', languages: ['es', 'pt'] });
  assert.deepEqual(readManifest('kind: "Core" # the Core\nspec:\n  audience: core\n'), { kind: 'Core', audience: undefined, languages: undefined });
});

test('denies the standard paths in a satellite', (t) => {
  const root = repo(SATELLITE);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const p of ['rulesets/x.rules.json', 'schema/a.json', '.harness/evidence/m.json', '.claude/agents/kratos.md', '.claude/settings.json', 'docs/guia.en.md']) {
    assert.ok(decide({ toolName: 'Write', filePath: join(root, p), cwd: root }), `${p} should be denied`);
  }
});

test('reads a block language list with comments and blank lines before the items', () => {
  const m = readManifest('kind: Satellite\nspec:\n  documentation:\n    languages:\n      # Spanish only (SD-08)\n\n      - es\n    other: x\n');
  assert.deepEqual(m.languages, ['es']);
});

test('denies case variants of the protected paths (case-insensitive file systems)', (t) => {
  const root = repo(SATELLITE);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const p of ['Rulesets/x.json', 'SCHEMA/a.json', '.Harness/m.json', '.claude/Agents/k.md', '.Claude/Settings.json', 'docs/Guia.EN.md']) {
    assert.ok(decide({ toolName: 'Edit', filePath: join(root, p), cwd: root }), `${p} should be denied`);
  }
});

test('allows ordinary files, other tools and relative paths resolved from a subdirectory', (t) => {
  const root = repo(SATELLITE);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(decide({ toolName: 'Edit', filePath: join(root, 'src/app/main.ts'), cwd: root }), undefined);
  assert.equal(decide({ toolName: 'Edit', filePath: join(root, 'docs/guia.es.md'), cwd: root }), undefined);
  assert.equal(decide({ toolName: 'Edit', filePath: join(root, '.claude/rules/local.md'), cwd: root }), undefined);
  assert.equal(decide({ toolName: 'Read', filePath: join(root, 'rulesets/x.json'), cwd: root }), undefined);
  assert.ok(decide({ toolName: 'Edit', filePath: '../../rulesets/x.json', cwd: join(root, 'src', 'app') }));
});

test('allows *.en.md when the satellite declares en or no languages', (t) => {
  const bilingual = repo('kind: Satellite\nspec:\n  documentation:\n    languages: [en, es]\n');
  const undeclared = repo('kind: Satellite\n');
  t.after(() => { rmSync(bilingual, { recursive: true, force: true }); rmSync(undeclared, { recursive: true, force: true }); });
  assert.equal(decide({ toolName: 'Write', filePath: join(bilingual, 'README.en.md'), cwd: bilingual }), undefined);
  assert.equal(decide({ toolName: 'Write', filePath: join(undeclared, 'README.en.md'), cwd: undeclared }), undefined);
});

test('allows everything in the Core and without evolith.yaml', (t) => {
  const core = repo('kind: Core\n');
  const plain = repo(undefined);
  t.after(() => { rmSync(core, { recursive: true, force: true }); rmSync(plain, { recursive: true, force: true }); });
  assert.equal(decide({ toolName: 'Write', filePath: join(core, 'rulesets/x.json'), cwd: core }), undefined);
  assert.equal(decide({ toolName: 'Write', filePath: join(plain, 'rulesets/x.json'), cwd: plain }), undefined);
});

test('recognises the Core, which governs itself with a kind: Satellite contract', (t) => {
  const byAudience = repo('kind: Satellite\nmetadata:\n  audience: core\n');
  const bySchema = repo(SATELLITE);
  mkdirSync(join(bySchema, 'src', 'rulesets', 'schema'), { recursive: true });
  writeFileSync(join(bySchema, 'src', 'rulesets', 'schema', 'evolith-yaml.schema.json'), '{}');
  t.after(() => { rmSync(byAudience, { recursive: true, force: true }); rmSync(bySchema, { recursive: true, force: true }); });
  assert.equal(decide({ toolName: 'Write', filePath: join(byAudience, '.harness/x.mjs'), cwd: byAudience }), undefined);
  assert.equal(decide({ toolName: 'Write', filePath: join(bySchema, '.harness/x.mjs'), cwd: bySchema }), undefined);
});

test('allows files outside the satellite root', (t) => {
  const root = repo(SATELLITE);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(decide({ toolName: 'Write', filePath: join(tmpdir(), 'elsewhere', 'rulesets', 'x.json'), cwd: root }), undefined);
});

test('the hook process emits a deny decision on stdin events, and nothing when it allows', (t) => {
  const root = repo(SATELLITE);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = (file) => spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ tool_name: 'Write', tool_input: { file_path: join(root, file) }, cwd: root }),
    encoding: 'utf8',
  });
  const denied = run('rulesets/x.json');
  assert.equal(denied.status, 0);
  const out = JSON.parse(denied.stdout);
  assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /^\[evolith-governance\]/);
  const allowed = run('src/app/main.ts');
  assert.equal(allowed.status, 0);
  assert.equal(allowed.stdout, '');
  const garbage = spawnSync(process.execPath, [HOOK], { input: 'not json', encoding: 'utf8' });
  assert.equal(garbage.status, 0);
  assert.equal(garbage.stdout, '');
});
