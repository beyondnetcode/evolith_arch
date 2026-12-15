import {
  applyPhaseToManifest,
  persistManifestPhase,
  readManifestPhase,
  parsePhaseNumber,
} from './phase-manifest-writer';
import { parse } from 'yaml';

const LEGACY_JSON = JSON.stringify(
  {
    coreRef: { version: '1.7.0' },
    governance: { version: '1.0.0' },
    product: { name: 'demo', phase: 'phase-0' },
    tools: ['eslint'],
  },
  null,
  2,
) + '\n';

const LEGACY_YAML = `# satellite manifest
coreRef:
  version: 1.7.0 # pinned
product:
  name: demo
  phase: phase-1 # lifecycle
`;

const V1_YAML = `apiVersion: evolith.io/v1
kind: Satellite
metadata:
  name: demo
  # Progressive-axis phase: F1=modular-monolith, F2=distributed-modules, F3=microservices.
  phase: F1
spec:
  sdlc:
    # lifecycle phase
    currentPhase: 1
    gates: []
  artifacts:
    paths: {}
`;

describe('phase-manifest-writer (#877)', () => {
  describe('parsePhaseNumber', () => {
    it.each([
      ['phase-3', 3],
      ['PHASE-2', 2],
      ['4', 4],
      [5, 5],
      ['F1', undefined],
      [undefined, undefined],
    ])('parses %p as %p', (raw, expected) => {
      expect(parsePhaseNumber(raw)).toBe(expected);
    });
  });

  describe('readManifestPhase', () => {
    it('reads the legacy shape', () => {
      expect(readManifestPhase({ product: { phase: 'phase-2' } })).toBe('phase-2');
    });
    it('reads the v1 shape and prefers spec.sdlc.currentPhase', () => {
      expect(readManifestPhase({ metadata: { phase: 'F1' }, spec: { sdlc: { currentPhase: 3 } } })).toBe('phase-3');
    });
    it('returns undefined when no lifecycle phase is declared', () => {
      expect(readManifestPhase({ metadata: { phase: 'F2' } })).toBeUndefined();
    });
  });

  describe('applyPhaseToManifest — legacy shape', () => {
    it('updates product.phase in JSON content, keeping JSON and every other key', () => {
      const { content, result } = applyPhaseToManifest(LEGACY_JSON, 'phase-1');
      expect(result).toMatchObject({ status: 'written', shape: 'legacy', format: 'json', field: 'product.phase', previousPhase: 'phase-0', targetPhase: 'phase-1' });
      const parsed = JSON.parse(content);
      expect(parsed).toEqual({
        coreRef: { version: '1.7.0' },
        governance: { version: '1.0.0' },
        product: { name: 'demo', phase: 'phase-1' },
        tools: ['eslint'],
      });
      expect(content.startsWith('{\n  "coreRef"')).toBe(true);
      expect(content.endsWith('}\n')).toBe(true);
    });

    it('updates product.phase in YAML content, keeping YAML and comments', () => {
      const { content, result } = applyPhaseToManifest(LEGACY_YAML, 'phase-2');
      expect(result).toMatchObject({ status: 'written', shape: 'legacy', format: 'yaml', previousPhase: 'phase-1' });
      expect(content).toContain('# satellite manifest');
      expect(content).toContain('# pinned');
      expect(content).toContain('phase: phase-2');
      expect(parse(content)).toEqual({ coreRef: { version: '1.7.0' }, product: { name: 'demo', phase: 'phase-2' } });
    });

    it('creates product.phase when the manifest has none', () => {
      const { content, result } = applyPhaseToManifest('{"coreRef":{"version":"1.7.0"}}', 'phase-1');
      expect(result).toMatchObject({ status: 'written', previousPhase: undefined });
      expect(JSON.parse(content)).toEqual({ coreRef: { version: '1.7.0' }, product: { phase: 'phase-1' } });
    });
  });

  describe('applyPhaseToManifest — v1 shape', () => {
    it('updates spec.sdlc.currentPhase as a number and leaves metadata.phase alone', () => {
      const { content, result } = applyPhaseToManifest(V1_YAML, 'phase-2');
      expect(result).toMatchObject({ status: 'written', shape: 'v1', format: 'yaml', field: 'spec.sdlc.currentPhase', previousPhase: 'phase-1' });
      const parsed = parse(content);
      expect(parsed.spec.sdlc.currentPhase).toBe(2);
      expect(parsed.metadata.phase).toBe('F1');
      expect(parsed.spec.sdlc.gates).toEqual([]);
      expect(parsed.spec.artifacts).toEqual({ paths: {} });
      expect(content).toContain('# Progressive-axis phase');
      expect(content).toContain('# lifecycle phase');
      expect(parsed.product).toBeUndefined();
    });

    it('keeps the phase-N string form when the manifest uses it', () => {
      const yamlDoc = 'apiVersion: evolith.io/v1\nkind: Satellite\nspec:\n  sdlc:\n    currentPhase: phase-1\n';
      const { content } = applyPhaseToManifest(yamlDoc, 'phase-2');
      expect(parse(content).spec.sdlc.currentPhase).toBe('phase-2');
    });

    it('creates spec.sdlc.currentPhase when it is missing', () => {
      const { content, result } = applyPhaseToManifest('apiVersion: evolith.io/v1\nkind: Satellite\nspec: {}\n', 'phase-1');
      expect(result.status).toBe('written');
      expect(parse(content).spec.sdlc.currentPhase).toBe(1);
    });
  });

  describe('applyPhaseToManifest — guards', () => {
    it('never moves the phase backwards', () => {
      const { content, result } = applyPhaseToManifest(V1_YAML, 'phase-0');
      expect(result).toMatchObject({ status: 'would-regress', previousPhase: 'phase-1', targetPhase: 'phase-0' });
      expect(content).toBe(V1_YAML);
    });

    it('is a no-op when the phase is already current', () => {
      const { content, result } = applyPhaseToManifest(LEGACY_YAML, 'phase-1');
      expect(result.status).toBe('unchanged');
      expect(content).toBe(LEGACY_YAML);
    });

    it('ignores a target that is not a phase-N id', () => {
      const { content, result } = applyPhaseToManifest(LEGACY_YAML, 'discovery');
      expect(result.status).toBe('unrecognized-phase');
      expect(content).toBe(LEGACY_YAML);
    });

    it('rejects a manifest that is not a mapping', () => {
      expect(() => applyPhaseToManifest('- a\n- b\n', 'phase-1')).toThrow(/not a valid mapping/);
    });
  });

  describe('persistManifestPhase', () => {
    function memoryFs(files: Record<string, string>) {
      return {
        files,
        exists: jest.fn(async (p: string) => p in files),
        readFile: jest.fn(async (p: string) => files[p]),
        writeFile: jest.fn(async (p: string, c: string) => {
          files[p] = c;
        }),
      };
    }

    it('writes the updated manifest', async () => {
      const fs = memoryFs({ '/sat/evolith.yaml': LEGACY_JSON });
      const result = await persistManifestPhase(fs, '/sat', 'phase-1');
      expect(result).toMatchObject({ status: 'written', manifestPath: '/sat/evolith.yaml' });
      expect(JSON.parse(fs.files['/sat/evolith.yaml']).product.phase).toBe('phase-1');
    });

    it('writes nothing on a dry run', async () => {
      const fs = memoryFs({ '/sat/evolith.yaml': LEGACY_JSON });
      const result = await persistManifestPhase(fs, '/sat', 'phase-1', { dryRun: true });
      expect(result).toMatchObject({ status: 'dry-run', previousPhase: 'phase-0', targetPhase: 'phase-1' });
      expect(fs.writeFile).not.toHaveBeenCalled();
      expect(fs.files['/sat/evolith.yaml']).toBe(LEGACY_JSON);
    });

    it('writes nothing when the phase would regress', async () => {
      const fs = memoryFs({ '/sat/evolith.yaml': V1_YAML });
      const result = await persistManifestPhase(fs, '/sat', 'phase-0');
      expect(result.status).toBe('would-regress');
      expect(fs.writeFile).not.toHaveBeenCalled();
    });

    it('reports a missing manifest', async () => {
      const fs = memoryFs({});
      const result = await persistManifestPhase(fs, '/sat', 'phase-1');
      expect(result.status).toBe('missing-manifest');
      expect(fs.writeFile).not.toHaveBeenCalled();
    });
  });
});
