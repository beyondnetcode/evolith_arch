import { PhaseTransitionUseCase } from './phase-transition.use-case';
import type { IFileSystem } from '../../domain/interfaces';

const validateGate = jest.fn();

jest.mock('../validators/phase-gate-validator.service', () => ({
  PhaseGateValidatorService: jest.fn().mockImplementation(() => ({
    validateGate: (...args: unknown[]) => validateGate(...args),
    getGateStatus: jest.fn(),
  })),
}));

function gate(passed: boolean) {
  return {
    gateId: 'PG1',
    evidenceResults: [{ artifact: 'PRD', passed, validationMessage: passed ? 'PRD present' : 'PRD missing', required: true }],
    blockingChecks: [],
  };
}

function memoryFs(files: Record<string, string>): IFileSystem & { files: Record<string, string> } {
  return {
    files,
    exists: jest.fn(async (p: string) => p in files),
    readFile: jest.fn(async (p: string) => files[p]),
    writeFile: jest.fn(async (p: string, c: string) => {
      files[p] = c;
    }),
  } as unknown as IFileSystem & { files: Record<string, string> };
}

const MANIFEST = '{\n  "coreRef": { "version": "1.7.0" },\n  "product": { "phase": "phase-0" }\n}\n';

describe('PhaseTransitionUseCase — phase persistence (#877)', () => {
  beforeEach(() => validateGate.mockReset());

  it('records the target phase in evolith.yaml when the gates pass and persist is on', async () => {
    validateGate.mockResolvedValue(gate(true));
    const fs = memoryFs({ '/sat/evolith.yaml': MANIFEST });

    const result = await new PhaseTransitionUseCase(fs).execute('phase-0', 'phase-1', [], '/sat', { persist: true });

    expect(result.success).toBe(true);
    expect(result.phasePersistence).toMatchObject({ status: 'written', previousPhase: 'phase-0', targetPhase: 'phase-1' });
    expect(JSON.parse(fs.files['/sat/evolith.yaml']).product.phase).toBe('phase-1');
    expect(JSON.parse(fs.files['/sat/evolith.yaml']).coreRef).toEqual({ version: '1.7.0' });
  });

  it('writes nothing on a dry run but reports the change', async () => {
    validateGate.mockResolvedValue(gate(true));
    const fs = memoryFs({ '/sat/evolith.yaml': MANIFEST });

    const result = await new PhaseTransitionUseCase(fs).execute('phase-0', 'phase-1', [], '/sat', { persist: true, dryRun: true });

    expect(result.success).toBe(true);
    expect(result.phasePersistence?.status).toBe('dry-run');
    expect(fs.writeFile).not.toHaveBeenCalled();
    expect(fs.files['/sat/evolith.yaml']).toBe(MANIFEST);
  });

  it('writes nothing when a required gate fails', async () => {
    validateGate.mockResolvedValue(gate(false));
    const fs = memoryFs({ '/sat/evolith.yaml': MANIFEST });

    const result = await new PhaseTransitionUseCase(fs).execute('phase-0', 'phase-1', [], '/sat', { persist: true });

    expect(result.success).toBe(false);
    expect(result.phasePersistence).toBeUndefined();
    expect(fs.writeFile).not.toHaveBeenCalled();
  });

  it('writes nothing for an invalid transition', async () => {
    const fs = memoryFs({ '/sat/evolith.yaml': MANIFEST });

    const result = await new PhaseTransitionUseCase(fs).execute('phase-0', 'phase-3', [], '/sat', { persist: true });

    expect(result.success).toBe(false);
    expect(validateGate).not.toHaveBeenCalled();
    expect(fs.writeFile).not.toHaveBeenCalled();
  });

  it('keeps read-only callers read-only (persist defaults to off)', async () => {
    validateGate.mockResolvedValue(gate(true));
    const fs = memoryFs({ '/sat/evolith.yaml': MANIFEST });

    const result = await new PhaseTransitionUseCase(fs).execute('phase-0', 'phase-1', [], '/sat');

    expect(result.success).toBe(true);
    expect(result.phasePersistence).toBeUndefined();
    expect(fs.writeFile).not.toHaveBeenCalled();
  });

  it('warns instead of moving the phase backwards', async () => {
    validateGate.mockResolvedValue(gate(true));
    const ahead = '{"product":{"phase":"phase-3"}}';
    const fs = memoryFs({ '/sat/evolith.yaml': ahead });

    const result = await new PhaseTransitionUseCase(fs).execute('phase-0', 'phase-1', [], '/sat', { persist: true });

    expect(result.success).toBe(true);
    expect(result.phasePersistence?.status).toBe('would-regress');
    expect(result.warnings.join(' ')).toMatch(/refusing to move product\.phase back/);
    expect(fs.files['/sat/evolith.yaml']).toBe(ahead);
  });

  // Codex P2 on #887 — an empty gate set is "unvalidated", never a pass.
  it('fails and writes nothing when the validator throws and the legacy fallback has no gates', async () => {
    validateGate.mockRejectedValue(new Error('gate registry unavailable'));
    const fs = memoryFs({ '/sat/evolith.yaml': '{"product":{"phase":"phase-2"}}' });

    const result = await new PhaseTransitionUseCase(fs).execute('phase-2', 'phase-3', [], '/sat', { persist: true });

    expect(result.success).toBe(false);
    expect(result.gateResults).toEqual([]);
    expect(result.errors.join(' ')).toMatch(/unvalidated: no gate was evaluated for phase-3/);
    expect(result.phasePersistence).toBeUndefined();
    expect(fs.writeFile).not.toHaveBeenCalled();
  });

  it('fails when the validator returns no evidence at all', async () => {
    validateGate.mockResolvedValue({ gateId: 'PG1', evidenceResults: [], blockingChecks: [] });
    const fs = memoryFs({ '/sat/evolith.yaml': MANIFEST });

    const result = await new PhaseTransitionUseCase(fs).execute('phase-0', 'phase-1', [], '/sat', { persist: true });

    expect(result.success).toBe(false);
    expect(fs.writeFile).not.toHaveBeenCalled();
  });
});

