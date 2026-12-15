jest.mock('chalk', () => {
  const id = (s: string) => s;
  const proxy: any = new Proxy(id, { get: () => id });
  return { __esModule: true, default: proxy, green: id, red: id, yellow: id, blue: id, bold: id, cyan: id, gray: id };
});

const mockInstall = jest.fn();
const mockWriteAgentFiles = jest.fn();
const mockDiscover = jest.fn();
const mockUnregister = jest.fn();
const mockGetAgent = jest.fn();
const mockUpdateAgent = jest.fn();
const mockUpdateLastValidated = jest.fn();
const mockPlanInstall = jest.fn().mockReturnValue(['rulesets/agents/my-agent/agent.config.json']);
jest.mock('../../infrastructure/adapters/agent-registry.service', () => ({
  AgentRegistryService: jest.fn().mockImplementation(() => ({
    installAgent: mockInstall,
    writeAgentFiles: mockWriteAgentFiles,
    planInstall: mockPlanInstall,
    discover: mockDiscover,
    unregister: mockUnregister,
    getAgent: mockGetAgent,
    updateAgent: mockUpdateAgent,
    updateLastValidated: mockUpdateLastValidated,
  })),
}));

const mockFsExists = jest.fn();
const mockFsReadJson = jest.fn();
jest.mock('@beyondnet/evolith-infra-providers', () => ({
  NodeFileSystemProvider: jest.fn().mockImplementation(() => ({
    createFileSystem: () => ({ exists: mockFsExists, readJson: mockFsReadJson }),
  })),
}));

// Keep the `--run` routing path offline: stub the runtime client so exercising
// the flag never opens a socket.
const mockAgentHandle = jest.fn().mockResolvedValue({ ok: true });
jest.mock('@beyondnet/evolith-sdk', () => ({
  EvolithRestClient: jest.fn().mockImplementation(() => ({
    agent: { handle: mockAgentHandle },
  })),
}));

const EMPTY_BRIDGE = { agents: [], instructionsCreated: [], written: [], unchanged: [], removed: [], skipped: [] };
const mockSyncBridge = jest.fn().mockResolvedValue(EMPTY_BRIDGE);
jest.mock('@beyondnet/evolith-core-domain/application/agents/assistant-bridge', () => ({
  syncAssistantBridge: (...args: unknown[]) => mockSyncBridge(...args),
}));

import { AgentsCommand } from './agents.command';
import type { PromptService } from '../../infrastructure/prompts/prompt.service';

function makePrompt(overrides: Partial<Record<keyof PromptService, jest.Mock>> = {}): PromptService {
  return {
    showIntro: jest.fn(),
    showOutro: jest.fn(),
    showInfo: jest.fn(),
    showSuccess: jest.fn(),
    showError: jest.fn(),
    showWarning: jest.fn(),
    text: jest.fn(),
    select: jest.fn(),
    multiselect: jest.fn(),
    confirm: jest.fn(),
    isInteractive: jest.fn().mockReturnValue(true),
    ...overrides,
  } as unknown as PromptService;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'clear').mockImplementation(() => undefined);
});

describe('AgentsCommand — dispatch', () => {
  it.each([
    ['install'],
    ['list'],
    ['validate'],
    ['upgrade'],
    ['remove'],
  ])('routes `%s` to discover/install path', async (action) => {
    mockDiscover.mockResolvedValue([]);
    const prompt = makePrompt();
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand([action]);
    // Each non-install branch hits discover() at least once; install hits text/select.
    if (action === 'install') {
      expect(prompt.text).toHaveBeenCalled();
    } else {
      expect(mockDiscover).toHaveBeenCalled();
    }
  });

  it('default action shows the menu and routes by selection', async () => {
    const prompt = makePrompt({ select: jest.fn().mockResolvedValueOnce('list') });
    mockDiscover.mockResolvedValue([]);
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand([]);
    expect(prompt.showIntro).toHaveBeenCalledWith('Evolith SDK - Agent Management');
    expect(mockDiscover).toHaveBeenCalled();
  });

  it('menu exit selection returns without dispatching', async () => {
    const prompt = makePrompt({ select: jest.fn().mockResolvedValueOnce('exit') });
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand([]);
    expect(prompt.showOutro).toHaveBeenCalled();
    expect(mockDiscover).not.toHaveBeenCalled();
  });

  it.each(['install', 'list', 'validate', 'upgrade', 'remove'])(
    'menu dispatches to %s when selected',
    async (selection) => {
      mockDiscover.mockResolvedValue([]);
      const prompt = makePrompt({ select: jest.fn().mockResolvedValueOnce(selection) });
      const cmd = new AgentsCommand(prompt);
      await cmd.executeCommand([]);
      if (selection === 'install') {
        expect(prompt.text).toHaveBeenCalled();
      } else {
        expect(mockDiscover).toHaveBeenCalled();
      }
    },
  );
});

// GT-458: `agents --list/--install/--remove/--run` advertised in --help must
// route to their action non-interactively. Before the fix the action derived
// only from passedParam[0], so every flag fell through to the interactive menu
// (dead flags that broke CI). The interactive menu is `showIntro('...Agent
// Management')` + a `select`; asserting neither fires proves flags are honored.
describe('AgentsCommand — GT-458 flag routing', () => {
  const MENU_INTRO = 'Evolith SDK - Agent Management';

  it('routes --list to the list action without the interactive menu', async () => {
    mockDiscover.mockResolvedValue([]);
    const prompt = makePrompt();
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand([], { list: true });
    expect(mockDiscover).toHaveBeenCalled();
    expect(prompt.showIntro).not.toHaveBeenCalledWith(MENU_INTRO);
    expect(prompt.select).not.toHaveBeenCalled();
  });

  it('routes --install to the install action without the interactive menu', async () => {
    const prompt = makePrompt({ confirm: jest.fn().mockResolvedValue(false) });
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand([], { install: 'my-agent' });
    expect(prompt.text).toHaveBeenCalled();
    expect(prompt.showIntro).not.toHaveBeenCalledWith(MENU_INTRO);
    expect(mockInstall).not.toHaveBeenCalled(); // confirm=false → cancelled, still non-interactive
  });

  it('routes --remove to the remove action without the interactive menu', async () => {
    mockDiscover.mockResolvedValue([]);
    const prompt = makePrompt();
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand([], { remove: 'a1' });
    expect(mockDiscover).toHaveBeenCalled();
    expect(prompt.showIntro).not.toHaveBeenCalledWith(MENU_INTRO);
  });

  it('routes --run to the runtime action using the supplied intent', async () => {
    const prompt = makePrompt();
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand([], { run: 'generate plan' });
    expect(mockAgentHandle).toHaveBeenCalledWith(
      expect.objectContaining({ intent: 'generate plan' }),
    );
    expect(prompt.showIntro).not.toHaveBeenCalledWith(MENU_INTRO);
    expect(prompt.select).not.toHaveBeenCalled();
  });

  it('lets a positional action win over a conflicting flag', async () => {
    mockDiscover.mockResolvedValue([]);
    const prompt = makePrompt();
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand(['list'], { install: 'x' });
    expect(mockDiscover).toHaveBeenCalled(); // list ran
    expect(prompt.text).not.toHaveBeenCalled(); // install did not
  });
});

describe('AgentsCommand — install', () => {
  it('installs an agent when the user confirms', async () => {
    const prompt = makePrompt({
      text: jest.fn().mockResolvedValueOnce('my-agent').mockResolvedValueOnce('desc'),
      select: jest.fn().mockResolvedValueOnce('__custom__').mockResolvedValueOnce('standard'),
      multiselect: jest.fn().mockResolvedValueOnce(['adr-0002']).mockResolvedValueOnce(['acl']),
      confirm: jest.fn().mockResolvedValueOnce(true),
    });
    mockInstall.mockResolvedValue(undefined);
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand(['install']);
    expect(mockInstall).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ name: 'my-agent', template: 'standard' }),
      expect.objectContaining({ principles: expect.any(Array) }),
    );
    expect(prompt.showSuccess).toHaveBeenCalledWith(expect.stringContaining('my-agent'));
  });

  // GT-643 — the flag was declared and never read, so install wrote anyway.
  // The assertion is that the WRITER is not reached: checking the message alone
  // would pass again the day someone reports a dry run while still writing.
  it('does not reach the writer with --dry-run, and says what it would have written', async () => {
    const prompt = makePrompt({
      text: jest.fn().mockResolvedValueOnce('my-agent').mockResolvedValueOnce('desc'),
      select: jest.fn().mockResolvedValueOnce('__custom__').mockResolvedValueOnce('standard'),
      multiselect: jest.fn().mockResolvedValue([]),
      confirm: jest.fn().mockResolvedValueOnce(true),
    });
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand(['install'], { dryRun: true } as never);
    expect(mockInstall).not.toHaveBeenCalled();
    expect(mockPlanInstall).toHaveBeenCalledWith(expect.any(String), 'my-agent');
    expect(prompt.showSuccess).toHaveBeenCalledWith(expect.stringContaining('NOT written'));
  });

  it('cancels install when confirm is false', async () => {
    const prompt = makePrompt({
      text: jest.fn().mockResolvedValueOnce('a').mockResolvedValueOnce('d'),
      select: jest.fn().mockResolvedValueOnce('__custom__').mockResolvedValueOnce('minimal'),
      multiselect: jest.fn().mockResolvedValue([]),
      confirm: jest.fn().mockResolvedValueOnce(false),
    });
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand(['install']);
    expect(mockInstall).not.toHaveBeenCalled();
    expect(prompt.showOutro).toHaveBeenCalledWith(expect.stringContaining('cancelled'));
  });

  it('agent-name validator rejects bad inputs', async () => {
    let validate: undefined | ((v: string) => string | undefined);
    const prompt = makePrompt({
      text: jest.fn().mockImplementation(async (opts: { validate?: (v: string) => string | undefined }) => {
        if (!validate) validate = opts.validate;
        return 'ok-name';
      }),
      select: jest.fn().mockResolvedValueOnce('__custom__').mockResolvedValueOnce('standard'),
      multiselect: jest.fn().mockResolvedValue([]),
      confirm: jest.fn().mockResolvedValueOnce(false),
    });
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand(['install']);
    expect(validate!('')).toMatch(/required/);
    expect(validate!('has space')).toMatch(/spaces/);
    expect(validate!('UPPER')).toMatch(/lowercase/);
    expect(validate!('ok')).toBeUndefined();
  });
});

describe('AgentsCommand — list', () => {
  it('warns when no agents are installed', async () => {
    mockDiscover.mockResolvedValue([]);
    const prompt = makePrompt();
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand(['list']);
    expect(prompt.showWarning).toHaveBeenCalledWith('No agents installed.');
  });

  it('prints each installed agent', async () => {
    mockDiscover.mockResolvedValue([{ name: 'a1', version: '1.0.0', template: 'standard' }]);
    const prompt = makePrompt();
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand(['list']);
    const messages = (prompt.showInfo as jest.Mock).mock.calls.map(c => String(c[0]));
    expect(messages.some(m => m.includes('a1'))).toBe(true);
  });
});

describe('AgentsCommand — validate', () => {
  it('skips validation when no agents are installed', async () => {
    mockDiscover.mockResolvedValue([]);
    const prompt = makePrompt();
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand(['validate']);
    expect(prompt.showWarning).toHaveBeenCalledWith('No agents installed to validate.');
  });

  it('reports missing ruleset file', async () => {
    mockDiscover.mockResolvedValue([{ name: 'a1', version: '1.0.0', template: 'standard' }]);
    const prompt = makePrompt({ select: jest.fn().mockResolvedValueOnce('a1') });
    mockFsExists.mockResolvedValue(false);
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand(['validate']);
    expect(prompt.showError).toHaveBeenCalledWith(expect.stringContaining('not found'));
  });

  it('passes validation when ruleset is well formed', async () => {
    mockDiscover.mockResolvedValue([{ name: 'a1', version: '1.0.0', template: 'standard' }]);
    mockFsExists.mockResolvedValue(true);
    mockFsReadJson.mockResolvedValue({
      agent: { name: 'a1', version: '1.0.0' },
      ruleset: { version: '1.0' },
      principles: [{ id: 'P1', principle: 'p', severity: 'MUST' }],
    });
    const prompt = makePrompt({ select: jest.fn().mockResolvedValueOnce('a1') });
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand(['validate']);
    expect(mockUpdateLastValidated).toHaveBeenCalled();
    expect(prompt.showSuccess).toHaveBeenCalledWith(expect.stringContaining('passed'));
  });

  it('reports each issue when ruleset is malformed', async () => {
    mockDiscover.mockResolvedValue([{ name: 'a1', version: '1.0.0', template: 'standard' }]);
    mockFsExists.mockResolvedValue(true);
    mockFsReadJson.mockResolvedValue({
      principles: [{ principle: 'orphan' }],
    });
    const prompt = makePrompt({ select: jest.fn().mockResolvedValueOnce('a1') });
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand(['validate']);
    const errors = (prompt.showError as jest.Mock).mock.calls.map(c => String(c[0]));
    expect(errors.some(e => e.includes('agent.name'))).toBe(true);
    expect(errors.some(e => e.includes('ruleset.version'))).toBe(true);
    expect(errors.some(e => e.includes('missing-id'))).toBe(true);
    expect(errors.some(e => e.includes('missing-severity'))).toBe(true);
  });
});

describe('AgentsCommand — remove', () => {
  it('warns when no agents are installed', async () => {
    mockDiscover.mockResolvedValue([]);
    const prompt = makePrompt();
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand(['remove']);
    expect(prompt.showWarning).toHaveBeenCalledWith('No agents installed to remove.');
  });

  it('cancels removal when confirm is false', async () => {
    mockDiscover.mockResolvedValue([{ name: 'a1', version: '1.0.0', template: 'standard' }]);
    const prompt = makePrompt({
      select: jest.fn().mockResolvedValueOnce('a1'),
      confirm: jest.fn().mockResolvedValueOnce(false),
    });
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand(['remove']);
    expect(mockUnregister).not.toHaveBeenCalled();
    expect(prompt.showOutro).toHaveBeenCalledWith(expect.stringContaining('cancelled'));
  });

  it('unregisters when confirm is true', async () => {
    mockDiscover.mockResolvedValue([{ name: 'a1', version: '1.0.0', template: 'standard' }]);
    const prompt = makePrompt({
      select: jest.fn().mockResolvedValueOnce('a1'),
      confirm: jest.fn().mockResolvedValueOnce(true),
    });
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand(['remove']);
    expect(mockUnregister).toHaveBeenCalled();
    expect(prompt.showSuccess).toHaveBeenCalledWith(expect.stringContaining('a1'));
  });
});

describe('AgentsCommand — upgrade', () => {
  it('warns when no agents are installed', async () => {
    mockDiscover.mockResolvedValue([]);
    const prompt = makePrompt();
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand(['upgrade']);
    expect(prompt.showWarning).toHaveBeenCalledWith('No agents installed to upgrade.');
  });

  it('bumps the patch version when ruleset is present', async () => {
    mockDiscover.mockResolvedValue([{ name: 'a1', version: '1.2.3', template: 'standard' }]);
    mockGetAgent.mockResolvedValue({ name: 'a1', version: '1.2.3', template: 'standard' });
    mockFsExists.mockResolvedValue(true);
    mockFsReadJson.mockResolvedValue({ agent: { name: 'a1', version: '1.2.3' }, ruleset: { version: '1.0' }, principles: [] });
    const prompt = makePrompt({ select: jest.fn().mockResolvedValueOnce('a1') });
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand(['upgrade']);
    expect(mockUpdateAgent).toHaveBeenCalledWith(
      expect.any(String), 'a1',
      expect.objectContaining({ version: '1.2.4' }),
      expect.objectContaining({ agent: expect.objectContaining({ version: '1.2.4' }) }),
    );
    expect(prompt.showSuccess).toHaveBeenCalledWith(expect.stringContaining('1.2.4'));
  });

  it('returns silently when getAgent yields nothing', async () => {
    mockDiscover.mockResolvedValue([{ name: 'a1', version: '1.0.0', template: 'standard' }]);
    mockGetAgent.mockResolvedValue(undefined);
    const prompt = makePrompt({ select: jest.fn().mockResolvedValueOnce('a1') });
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand(['upgrade']);
    expect(mockUpdateAgent).not.toHaveBeenCalled();
  });

  it('reports missing ruleset file', async () => {
    mockDiscover.mockResolvedValue([{ name: 'a1', version: '1.0.0', template: 'standard' }]);
    mockGetAgent.mockResolvedValue({ name: 'a1', version: '1.0.0', template: 'standard' });
    mockFsExists.mockResolvedValue(false);
    const prompt = makePrompt({ select: jest.fn().mockResolvedValueOnce('a1') });
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand(['upgrade']);
    expect(prompt.showError).toHaveBeenCalledWith('Agent ruleset not found');
  });
});

// #879 — `--remove <name>`, `--name` and `--yes` used to be parsed and then
// ignored: remove and upgrade always opened a picker (and remove a confirm),
// even under `--format json` on a non-TTY, where nobody can answer.
describe('AgentsCommand — #879 remove/upgrade by flag', () => {
  const INSTALLED = [
    { name: 'a1', version: '1.2.3', template: 'standard' },
    { name: 'a2', version: '1.0.0', template: 'standard' },
  ];
  let logSpy: jest.SpyInstance;
  const envelope = () => {
    const printed = logSpy.mock.calls.map((c: unknown[]) => String(c[0])).filter((s: string) => s.trim().startsWith('{'));
    expect(printed.length).toBeGreaterThan(0);
    return JSON.parse(printed[printed.length - 1]);
  };

  beforeEach(() => {
    mockDiscover.mockResolvedValue(INSTALLED);
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    process.exitCode = undefined;
  });

  afterEach(() => {
    logSpy.mockRestore();
    process.exitCode = undefined;
  });

  it('`--remove <name>` removes that agent without the picker, after confirming', async () => {
    const prompt = makePrompt({ confirm: jest.fn().mockResolvedValueOnce(true) });
    await new AgentsCommand(prompt).executeCommand([], { remove: 'a2' });
    expect(prompt.select).not.toHaveBeenCalled();
    expect(prompt.confirm).toHaveBeenCalledWith(expect.stringContaining('a2'), false);
    expect(mockUnregister).toHaveBeenCalledWith(expect.any(String), 'a2');
    expect(mockSyncBridge).toHaveBeenCalled();
  });

  it('`remove --name <agent>` targets that agent too', async () => {
    const prompt = makePrompt({ confirm: jest.fn().mockResolvedValueOnce(true) });
    await new AgentsCommand(prompt).executeCommand(['remove'], { name: 'a1' });
    expect(prompt.select).not.toHaveBeenCalled();
    expect(mockUnregister).toHaveBeenCalledWith(expect.any(String), 'a1');
  });

  it('a bare `--remove` with `--name` uses the name', async () => {
    const prompt = makePrompt({ confirm: jest.fn().mockResolvedValueOnce(true) });
    await new AgentsCommand(prompt).executeCommand([], { remove: true, name: 'a1' });
    expect(prompt.select).not.toHaveBeenCalled();
    expect(mockUnregister).toHaveBeenCalledWith(expect.any(String), 'a1');
  });

  it('`--yes` skips the confirmation', async () => {
    const prompt = makePrompt();
    await new AgentsCommand(prompt).executeCommand([], { remove: 'a1', yes: true });
    expect(prompt.select).not.toHaveBeenCalled();
    expect(prompt.confirm).not.toHaveBeenCalled();
    expect(mockUnregister).toHaveBeenCalledWith(expect.any(String), 'a1');
    expect(mockSyncBridge).toHaveBeenCalled();
  });

  it('`--format json` with name and `--yes` removes and reports success', async () => {
    const prompt = makePrompt();
    await new AgentsCommand(prompt).executeCommand([], { remove: 'a1', yes: true, format: 'json' });
    const e = envelope();
    expect(e.success).toBe(true);
    expect(e.data.agent).toBe('a1');
    expect(prompt.select).not.toHaveBeenCalled();
    expect(prompt.confirm).not.toHaveBeenCalled();
  });

  it('`--format json` without a name fails naming the flag, never prompting', async () => {
    const prompt = makePrompt();
    await new AgentsCommand(prompt).executeCommand(['remove'], { format: 'json', yes: true });
    const e = envelope();
    expect(e.success).toBe(false);
    expect(e.error.code).toBe('VALIDATION_FAILED');
    expect(e.error.message).toMatch(/--remove <name>/);
    expect(process.exitCode).toBe(3);
    expect(prompt.select).not.toHaveBeenCalled();
    expect(mockUnregister).not.toHaveBeenCalled();
  });

  it('`--format json` with a name but no `--yes` refuses instead of confirming', async () => {
    const prompt = makePrompt();
    await new AgentsCommand(prompt).executeCommand([], { remove: 'a1', format: 'json' });
    const e = envelope();
    expect(e.success).toBe(false);
    expect(e.error.code).toBe('VALIDATION_FAILED');
    expect(e.error.message).toMatch(/--yes/);
    expect(prompt.confirm).not.toHaveBeenCalled();
    expect(mockUnregister).not.toHaveBeenCalled();
  });

  it('an unknown agent is RULESET_NOT_FOUND with a non-zero exit code', async () => {
    const prompt = makePrompt();
    await new AgentsCommand(prompt).executeCommand([], { remove: 'ghost', yes: true, format: 'json' });
    const e = envelope();
    expect(e.error.code).toBe('RULESET_NOT_FOUND');
    expect(e.error.message).toMatch(/ghost/);
    expect(process.exitCode).not.toBe(0);
    expect(process.exitCode).toBeDefined();
    expect(mockUnregister).not.toHaveBeenCalled();
  });

  it('an unknown agent in human mode reports the error and exits non-zero', async () => {
    const prompt = makePrompt();
    await new AgentsCommand(prompt).executeCommand([], { remove: 'ghost' });
    expect(prompt.showError).toHaveBeenCalledWith(expect.stringContaining('ghost'));
    expect(process.exitCode).toBe(1);
    expect(prompt.select).not.toHaveBeenCalled();
  });

  it('a named agent with none installed is RULESET_NOT_FOUND, not "nothing to remove"', async () => {
    mockDiscover.mockResolvedValue([]);
    await new AgentsCommand(makePrompt()).executeCommand([], { remove: 'a1', format: 'json' });
    expect(envelope().error.code).toBe('RULESET_NOT_FOUND');
  });

  it('without a TTY, a missing name or --yes is an error, not a prompt', async () => {
    const noTty = () => makePrompt({ isInteractive: jest.fn().mockReturnValue(false) });
    const p1 = noTty();
    await new AgentsCommand(p1).executeCommand(['remove'], {});
    expect(p1.select).not.toHaveBeenCalled();
    expect(p1.showError).toHaveBeenCalledWith(expect.stringMatching(/--remove <name>.*interactive terminal/));

    const p2 = noTty();
    await new AgentsCommand(p2).executeCommand([], { remove: 'a1' });
    expect(p2.confirm).not.toHaveBeenCalled();
    expect(p2.showError).toHaveBeenCalledWith(expect.stringContaining('--yes'));
    expect(mockUnregister).not.toHaveBeenCalled();
  });

  it('interactive fallback: no name in a TTY still opens the picker and the confirm', async () => {
    const prompt = makePrompt({
      select: jest.fn().mockResolvedValueOnce('a2'),
      confirm: jest.fn().mockResolvedValueOnce(true),
    });
    await new AgentsCommand(prompt).executeCommand(['remove'], {});
    expect(prompt.select).toHaveBeenCalled();
    expect(prompt.confirm).toHaveBeenCalled();
    expect(mockUnregister).toHaveBeenCalledWith(expect.any(String), 'a2');
  });

  it('`upgrade --name <agent>` upgrades that agent without the picker', async () => {
    mockGetAgent.mockResolvedValue({ name: 'a1', version: '1.2.3', template: 'standard' });
    mockFsExists.mockResolvedValue(true);
    mockFsReadJson.mockResolvedValue({ agent: { name: 'a1', version: '1.2.3' } });
    const prompt = makePrompt();
    await new AgentsCommand(prompt).executeCommand(['upgrade'], { name: 'a1', format: 'json' });
    expect(prompt.select).not.toHaveBeenCalled();
    expect(mockGetAgent).toHaveBeenCalledWith(expect.any(String), 'a1');
    const e = envelope();
    expect(e.success).toBe(true);
    expect(e.data.newVersion).toBe('1.2.4');
    expect(mockSyncBridge).toHaveBeenCalled();
  });

  it('`upgrade --format json` without --name fails naming the flag', async () => {
    const prompt = makePrompt();
    await new AgentsCommand(prompt).executeCommand(['upgrade'], { format: 'json' });
    const e = envelope();
    expect(e.error.code).toBe('VALIDATION_FAILED');
    expect(e.error.message).toMatch(/--name <agent>/);
    expect(prompt.select).not.toHaveBeenCalled();
    expect(mockUpdateAgent).not.toHaveBeenCalled();
  });

  it('`upgrade --name <unknown>` is RULESET_NOT_FOUND', async () => {
    const prompt = makePrompt();
    await new AgentsCommand(prompt).executeCommand(['upgrade'], { name: 'ghost', format: 'json' });
    expect(envelope().error.code).toBe('RULESET_NOT_FOUND');
    expect(process.exitCode).toBe(1);
    expect(mockUpdateAgent).not.toHaveBeenCalled();
  });

  it('`upgrade` without a TTY and without --name does not prompt', async () => {
    const prompt = makePrompt({ isInteractive: jest.fn().mockReturnValue(false) });
    await new AgentsCommand(prompt).executeCommand(['upgrade'], {});
    expect(prompt.select).not.toHaveBeenCalled();
    expect(prompt.showError).toHaveBeenCalledWith(expect.stringContaining('--name <agent>'));
  });

  it('parses --yes', () => {
    expect(new AgentsCommand(makePrompt()).parseYes()).toBe(true);
  });
});

describe('AgentsCommand — option parsers', () => {
  it('returns inputs verbatim', () => {
    mockDiscover.mockResolvedValue([]);
    const cmd = new AgentsCommand(makePrompt());
    expect(cmd.parseInstall('x')).toBe('x');
    expect(cmd.parseRemove('x')).toBe('x');
    expect(cmd.parseList()).toBe(true);
  });
});

// El modo `--format json` era el grueso de las ramas sin cubrir de este
// comando: cada accion (list, validate, install, remove, upgrade) tiene su par
// json/humano y solo se ejercitaba el humano. Es el modo por el que un agente
// invoca la CLI, y donde el envelope ADR-0073 es lo unico legible por maquina.
describe('AgentsCommand — --format json', () => {
  let logSpy: jest.SpyInstance;
  const J = { format: 'json' } as never;

  const env = () => {
    const printed = logSpy.mock.calls
      .map((c: unknown[]) => String(c[0]))
      .filter((s: string) => s.trim().startsWith('{'));
    expect(printed.length).toBeGreaterThan(0);
    return JSON.parse(printed[printed.length - 1]);
  };

  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    process.exitCode = undefined;
  });

  afterEach(() => {
    logSpy.mockRestore();
    process.exitCode = undefined;
  });

  it('list emite envelope de exito con los agentes instalados', async () => {
    mockDiscover.mockResolvedValue([
      { name: 'gap-analyzer', version: '1.0.0', template: 'standard' },
    ]);
    await new AgentsCommand(makePrompt()).executeCommand(['list'], J);
    const e = env();
    expect(e.success).toBe(true);
    expect(JSON.stringify(e.data)).toMatch(/gap-analyzer/);
  });

  it('list con cero agentes sigue siendo exito, no error', async () => {
    mockDiscover.mockResolvedValue([]);
    await new AgentsCommand(makePrompt()).executeCommand(['list'], J);
    expect(env().success).toBe(true);
  });

  it('validate sin agentes instalados falla como RULESET_NOT_FOUND al pedir uno por nombre', async () => {
    mockDiscover.mockResolvedValue([]);
    await new AgentsCommand(makePrompt()).executeCommand(
      ['validate'],
      { format: 'json', name: 'gap-analyzer' } as never,
    );
    const e = env();
    expect(e.success).toBe(false);
    expect(e.error.code).toBe('RULESET_NOT_FOUND');
  });

  it('validate exige --name en json en vez de colgarse esperando un prompt', async () => {
    mockDiscover.mockResolvedValue([{ name: 'gap-analyzer', version: '1.0.0' }]);
    await new AgentsCommand(makePrompt()).executeCommand(['validate'], J);
    const e = env();
    expect(e.success).toBe(false);
    expect(e.error.message).toMatch(/--name/);
  });

  it('validate reporta el ruleset ausente nombrando la ruta', async () => {
    mockDiscover.mockResolvedValue([{ name: 'gap-analyzer', version: '1.0.0' }]);
    mockFsExists.mockResolvedValue(false);
    await new AgentsCommand(makePrompt()).executeCommand(
      ['validate'],
      { format: 'json', name: 'gap-analyzer' } as never,
    );
    const e = env();
    expect(e.success).toBe(false);
    expect(e.error.code).toBe('RULESET_NOT_FOUND');
  });

  it('validate devuelve el veredicto NEGATIVO como exito, con sus issues', async () => {
    mockDiscover.mockResolvedValue([{ name: 'gap-analyzer', version: '1.0.0' }]);
    mockFsExists.mockResolvedValue(true);
    mockFsReadJson.mockResolvedValue({
      agent: { name: 'gap-analyzer' },
      ruleset: { version: '1.0.0' },
      principles: [{ principle: 'sin id ni severity' }],
    });
    await new AgentsCommand(makePrompt()).executeCommand(
      ['validate'],
      { format: 'json', name: 'gap-analyzer' } as never,
    );
    const e = env();
    // ADR-0073: el comando corrio (success) y el veredicto viaja dentro.
    expect(e.success).toBe(true);
    expect(e.data.passed).toBe(false);
    expect(e.data.issuesCount).toBeGreaterThan(0);
  });

  it('validate marca passed cuando el ruleset esta completo', async () => {
    mockDiscover.mockResolvedValue([{ name: 'gap-analyzer', version: '1.0.0' }]);
    mockFsExists.mockResolvedValue(true);
    mockFsReadJson.mockResolvedValue({
      agent: { name: 'gap-analyzer' },
      ruleset: { version: '1.0.0' },
      principles: [{ id: 'ACL-01', principle: 'ok', severity: 'MUST' }],
    });
    await new AgentsCommand(makePrompt()).executeCommand(
      ['validate'],
      { format: 'json', name: 'gap-analyzer' } as never,
    );
    const e = env();
    expect(e.success).toBe(true);
    expect(e.data.passed).toBe(true);
  });

  it('remove sin agentes instalados no revienta y responde en json', async () => {
    mockDiscover.mockResolvedValue([]);
    await new AgentsCommand(makePrompt()).executeCommand(['remove'], J);
    expect(env()).toHaveProperty('meta');
  });
});

describe('AgentsCommand — Kratos, the built-in Evolith expert', () => {
  it('offers Kratos first, marked recommended, in the interactive install', async () => {
    const prompt = makePrompt({ select: jest.fn().mockResolvedValueOnce('kratos') });
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand(['install']);

    const firstSelect = (prompt.select as jest.Mock).mock.calls[0][0];
    expect(firstSelect.options[0]).toEqual(expect.objectContaining({ value: 'kratos' }));
    expect(firstSelect.options[0].label).toMatch(/Kratos.*recommended/);
    expect(firstSelect.options.map((o: { value: string }) => o.value)).toContain('__custom__');
  });

  it('`--install kratos` installs it with no prompt, with its instructions file', async () => {
    const prompt = makePrompt();
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand([], { install: 'kratos' });

    expect(prompt.select).not.toHaveBeenCalled();
    expect(prompt.text).not.toHaveBeenCalled();
    expect(mockInstall).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ name: 'kratos', template: 'kratos' }),
      expect.objectContaining({
        principles: expect.arrayContaining([expect.objectContaining({ id: 'KRA-01' }), expect.objectContaining({ id: 'KRA-03' })]),
      }),
    );
    expect(mockWriteAgentFiles).toHaveBeenCalledWith(
      expect.any(String),
      'kratos',
      expect.objectContaining({ 'AGENT.md': expect.stringContaining('evolith api --list') }),
    );
  });

  it('`agents list --format json` always suggests Kratos while it is not installed', async () => {
    const prompt = makePrompt();
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const cmd = new AgentsCommand(prompt);
      await cmd.executeCommand(['list'], { format: 'json' });
      const envelope = JSON.parse(String(log.mock.calls[log.mock.calls.length - 1][0]));
      expect(envelope.data.suggested[0]).toEqual(
        expect.objectContaining({ name: 'kratos', recommended: true, install: 'evolith agents --install kratos' }),
      );
    } finally {
      log.mockRestore();
    }
  });
});

describe('AgentsCommand — SDLC personas and the agent suite', () => {
  const PERSONAS = ['winston', 'po', 'analyst', 'pm', 'architect', 'sm', 'dev', 'qa', 'docs', 'devops'];

  it('offers every persona and the suite in the interactive install', async () => {
    const prompt = makePrompt({ select: jest.fn().mockResolvedValueOnce('architect') });
    const cmd = new AgentsCommand(prompt);
    await cmd.executeCommand(['install']);
    const values = (prompt.select as jest.Mock).mock.calls[0][0].options.map((o: { value: string }) => o.value);
    expect(values).toEqual(expect.arrayContaining([...PERSONAS, 'sdlc', '__custom__']));
    expect(mockInstall).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ name: 'architect' }), expect.anything());
  });

  it('`--install @qa` installs one persona with no prompt, with an AGENT.md carrying the seven sections', async () => {
    const prompt = makePrompt();
    await new AgentsCommand(prompt).executeCommand([], { install: '@qa' });
    expect(prompt.select).not.toHaveBeenCalled();
    expect(mockInstall).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ name: 'qa', template: 'sdlc-persona' }),
      expect.objectContaining({ principles: expect.arrayContaining([expect.objectContaining({ id: 'SDLC-03' })]) }),
    );
    const md = mockWriteAgentFiles.mock.calls[0][2]['AGENT.md'] as string;
    for (const h of ['Scope', 'Inputs', 'Outputs', 'Constraints', 'Handoff', 'Validation checklist', 'Audit output format']) {
      expect(md).toContain(`## ${h}\n`);
    }
  });

  it('`--install sdlc` installs Kratos and every persona in one run', async () => {
    const prompt = makePrompt();
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await new AgentsCommand(prompt).executeCommand([], { install: 'sdlc', format: 'json' });
      const installed = mockInstall.mock.calls.map(c => c[1].name);
      expect(installed).toEqual(expect.arrayContaining(['kratos', ...PERSONAS, 'orchestrator', 'discovery']));
      expect(mockWriteAgentFiles).toHaveBeenCalledTimes(installed.length);
      const envelope = JSON.parse(String(log.mock.calls[log.mock.calls.length - 1][0]));
      expect(envelope.data).toEqual(expect.objectContaining({ suite: 'sdlc', count: installed.length, dryRun: false }));
    } finally {
      log.mockRestore();
    }
  });

  it('`--install all --dry-run` writes nothing and lists what it would write', async () => {
    const prompt = makePrompt();
    await new AgentsCommand(prompt).executeCommand([], { install: 'all', dryRun: true });
    expect(mockInstall).not.toHaveBeenCalled();
    expect(mockWriteAgentFiles).not.toHaveBeenCalled();
    expect(mockPlanInstall).toHaveBeenCalledWith(expect.any(String), 'devops', ['AGENT.md']);
  });

  it('`agents list --format json` suggests the personas and the suite', async () => {
    mockDiscover.mockResolvedValueOnce([]);
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await new AgentsCommand(makePrompt()).executeCommand(['list'], { format: 'json' });
      const envelope = JSON.parse(String(log.mock.calls[log.mock.calls.length - 1][0]));
      const handles = envelope.data.suggested.map((s: { handle: string | null }) => s.handle);
      expect(handles).toEqual(expect.arrayContaining(PERSONAS.map(p => `@${p}`)));
      expect(envelope.data.suites).toEqual([expect.objectContaining({ name: 'sdlc', install: 'evolith agents --install sdlc' })]);
    } finally {
      log.mockRestore();
    }
  });

  it('`--install sdlc` regenerates the assistant bridge once, after every agent is written', async () => {
    mockSyncBridge.mockResolvedValueOnce({ ...EMPTY_BRIDGE, agents: ['orchestrator', 'kratos'], written: ['AGENTS.md', 'CLAUDE.md'] });
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await new AgentsCommand(makePrompt()).executeCommand([], { install: 'sdlc', format: 'json' });
      expect(mockSyncBridge).toHaveBeenCalledTimes(1);
      expect(mockSyncBridge).toHaveBeenCalledWith(expect.anything(), process.cwd(), expect.objectContaining({ dryRun: false }));
      expect(mockSyncBridge.mock.invocationCallOrder[0]).toBeGreaterThan(Math.max(...mockWriteAgentFiles.mock.invocationCallOrder));
      const envelope = JSON.parse(String(log.mock.calls[log.mock.calls.length - 1][0]));
      expect(envelope.data.bridge.written).toEqual(['AGENTS.md', 'CLAUDE.md']);
    } finally {
      log.mockRestore();
    }
  });

  it('`--install all --dry-run` plans the bridge without writing it', async () => {
    mockSyncBridge.mockResolvedValueOnce({ ...EMPTY_BRIDGE, written: ['AGENTS.md'] });
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await new AgentsCommand(makePrompt()).executeCommand([], { install: 'all', dryRun: true, format: 'json' });
      expect(mockSyncBridge).toHaveBeenCalledWith(expect.anything(), process.cwd(), expect.objectContaining({ dryRun: true }));
      const envelope = JSON.parse(String(log.mock.calls[log.mock.calls.length - 1][0]));
      expect(envelope.data.wouldWrite).toEqual(expect.arrayContaining([expect.stringMatching(/AGENTS\.md$/)]));
    } finally {
      log.mockRestore();
    }
  });

  it('`agents sync --format json` regenerates and reports the bridge', async () => {
    mockSyncBridge.mockResolvedValueOnce({ ...EMPTY_BRIDGE, agents: ['bruce'], instructionsCreated: ['rulesets/agents/bruce/AGENT.md'], written: ['.claude/agents/bruce.md'] });
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await new AgentsCommand(makePrompt()).executeCommand(['sync'], { format: 'json' });
      const envelope = JSON.parse(String(log.mock.calls[log.mock.calls.length - 1][0]));
      expect(envelope.success ?? true).toBeTruthy();
      expect(envelope.data).toEqual(expect.objectContaining({ agents: ['bruce'], instructionsCreated: ['rulesets/agents/bruce/AGENT.md'], written: ['.claude/agents/bruce.md'] }));
    } finally {
      log.mockRestore();
    }
  });

  it('removing an agent regenerates the bridge', async () => {
    mockDiscover.mockResolvedValueOnce([{ name: 'qa', version: '1.0.0', template: 'sdlc-persona' }]);
    const prompt = makePrompt({ select: jest.fn().mockResolvedValueOnce('qa'), confirm: jest.fn().mockResolvedValueOnce(true) });
    await new AgentsCommand(prompt).executeCommand(['remove']);
    expect(mockUnregister).toHaveBeenCalledWith(process.cwd(), 'qa');
    expect(mockSyncBridge).toHaveBeenCalledWith(expect.anything(), process.cwd(), expect.objectContaining({ dryRun: false }));
  });
});
