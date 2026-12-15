import * as nodeFs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { IFileSystem } from '../interfaces';
import { ADRService } from './adr.service';

const p = nodeFs.promises;
const realFs = {
  readFile: (f: string) => p.readFile(f, 'utf8'),
  writeFile: (f: string, c: string) => p.writeFile(f, c, 'utf8'),
  exists: async (f: string) => nodeFs.existsSync(f),
  readJson: async (f: string) => JSON.parse(await p.readFile(f, 'utf8')),
  writeJson: (f: string, c: unknown) => p.writeFile(f, JSON.stringify(c, null, 2)),
  readdirNames: (f: string) => p.readdir(f),
  ensureDir: async (f: string) => { await p.mkdir(f, { recursive: true }); },
} as unknown as IFileSystem;

describe('ADRService — adr-matrix.json is not an ADR', () => {
  let dir: string;
  const fs = realFs;
  const input = { title: 'Use PostgreSQL', context: 'c', decision: 'd', consequences: { positive: [], negative: [], neutral: [] } };

  beforeEach(() => {
    dir = nodeFs.mkdtempSync(path.join(os.tmpdir(), 'adr-'));
    // What `evolith init --features adr` scaffolds.
    nodeFs.mkdirSync(path.join(dir, 'reference/architecture/adrs'), { recursive: true });
    nodeFs.writeFileSync(path.join(dir, 'reference/architecture/adrs/adr-matrix.json'), JSON.stringify({ adrs: [] }));
  });
  afterEach(() => nodeFs.rmSync(dir, { recursive: true, force: true }));

  it('lists nothing in a freshly initialised satellite', async () => {
    expect(await new ADRService(fs, dir).list()).toEqual([]);
  });

  it('numbers the first ADR 0001 and keeps the matrix flat across creates', async () => {
    const svc = new ADRService(fs, dir);
    const first = await svc.create(input as never);
    const second = await svc.create({ ...input, title: 'Use Redis' } as never);
    expect(first.id).toBe('ADR-0001');
    expect(second.id).toBe('ADR-0002');
    expect((await svc.list()).map(a => a.id)).toEqual(['ADR-0002', 'ADR-0001']);
    const matrix = JSON.parse(nodeFs.readFileSync(path.join(dir, 'reference/architecture/adrs/adr-matrix.json'), 'utf8'));
    expect(matrix.adrs.map((a: { id: string }) => a.id)).toEqual(['ADR-0002', 'ADR-0001']);
    expect(matrix.summary.total).toBe(2);
  });
});
