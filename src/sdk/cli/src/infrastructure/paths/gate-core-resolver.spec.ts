import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { findBundledGatesRoot, resolveGateCorePath } from './core-resolver';

/**
 * GT-714 — `gate evaluate`, `phase advance` and `sdlc gate-status` find the gate
 * definitions without a Core checkout: override → ancestor of the satellite with
 * the gate tree → the gates bundled with this package. Never the satellite by
 * default, which is what made 1.3.2 fail with ENOENT on every fresh project.
 */
describe('resolveGateCorePath (GT-714)', () => {
  const GATES = ['reference', 'governance', 'sdlc', 'gates'];
  let tmp: string;
  const saved = process.env.EVOLITH_CORE_PATH;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gt714-'));
    delete process.env.EVOLITH_CORE_PATH;
  });
  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
    if (saved === undefined) delete process.env.EVOLITH_CORE_PATH;
    else process.env.EVOLITH_CORE_PATH = saved;
  });

  /** A fake installed package: package.json beside a gate tree, and a dist/ to start from. */
  function makePackage(root: string): string {
    fs.mkdirSync(path.join(root, ...GATES), { recursive: true });
    fs.writeFileSync(path.join(root, ...GATES, 'gate-f1.json'), '{}');
    fs.writeFileSync(path.join(root, 'package.json'), '{}');
    const dist = path.join(root, 'dist', 'infrastructure', 'paths');
    fs.mkdirSync(dist, { recursive: true });
    return dist;
  }

  it('an explicit --core wins over everything', () => {
    const fromDir = makePackage(path.join(tmp, 'pkg'));
    expect(resolveGateCorePath({ explicit: '/some/core', satellitePath: tmp }, fromDir)).toBe('/some/core');
  });

  it('EVOLITH_CORE_PATH wins over the bundled gates', () => {
    const fromDir = makePackage(path.join(tmp, 'pkg'));
    process.env.EVOLITH_CORE_PATH = '/env/core';
    expect(resolveGateCorePath({ satellitePath: tmp }, fromDir)).toBe('/env/core');
  });

  it('an ancestor of the satellite holding the gate tree is the Core (monorepo case)', () => {
    const repo = path.join(tmp, 'repo');
    fs.mkdirSync(path.join(repo, ...GATES), { recursive: true });
    const satellite = path.join(repo, 'examples', 'sat');
    fs.mkdirSync(satellite, { recursive: true });
    const fromDir = makePackage(path.join(tmp, 'pkg'));
    expect(resolveGateCorePath({ satellitePath: satellite }, fromDir)).toBe(repo);
  });

  it('a fresh satellite with no Core anywhere above it gets the gates bundled with the package', () => {
    const satellite = path.join(tmp, 'my-project');
    fs.mkdirSync(satellite);
    const pkg = path.join(tmp, 'node_modules', 'cli');
    const fromDir = makePackage(pkg);
    expect(resolveGateCorePath({ satellitePath: satellite }, fromDir)).toBe(pkg);
  });

  it('returns undefined when nothing ships the gates, leaving the validator its own walk', () => {
    const satellite = path.join(tmp, 'my-project');
    fs.mkdirSync(satellite);
    expect(resolveGateCorePath({ satellitePath: satellite }, satellite)).toBeUndefined();
  });

  it('findBundledGatesRoot needs package.json BESIDE the gate tree, not just a gate tree', () => {
    const root = path.join(tmp, 'nopkg');
    fs.mkdirSync(path.join(root, ...GATES), { recursive: true });
    expect(findBundledGatesRoot(root)).toBeUndefined();
  });

  it('this CLI, run from its source tree, resolves its own bundled gates when they were copied', () => {
    const cliRoot = path.resolve(__dirname, '..', '..', '..');
    const bundled = fs.existsSync(path.join(cliRoot, ...GATES));
    const found = findBundledGatesRoot(__dirname);
    if (bundled) expect(found).toBe(cliRoot);
    else expect(found === undefined || fs.existsSync(path.join(found, ...GATES))).toBe(true);
  });
});
