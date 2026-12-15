export type SatelliteStatus = 'provisioning' | 'active' | 'linked' | 'error' | 'archived';
export type SatelliteMode = 'create' | 'adopt';
export type SatelliteTopology = 'monolith' | 'modular' | 'micro' | 'distributed' | 'custom';

export interface SatelliteRecord {
  id: string;
  name: string;
  owner: string;
  repoUrl: string;
  /**
   * Workspace-relative path to this satellite project's root within the repo
   * (the directory holding its evolith.yaml). Absent = repo-root satellite,
   * preserving pre-ADR-0109 single-project records. Satellite identity is
   * (repoUrl, subpath): a workspace (monorepo) is N records sharing a repoUrl.
   */
  subpath?: string;
  cloneUrl: string;
  sshUrl: string;
  topology: SatelliteTopology | string;
  phase: string;
  status: SatelliteStatus;
  mode: SatelliteMode;
  coreVersion?: string;
  parentCorePath?: string;
  description?: string;
  linkedAt?: string;
  createdAt: string;
  updatedAt: string;
  metadata?: Record<string, unknown>;
}

export interface SatelliteRegistryEntry {
  satellite: SatelliteRecord;
  registeredBy: string;
  registeredAt: string;
  lastSyncAt?: string;
}

export interface InitializeSatelliteInput {
  mode: SatelliteMode;
  name: string;
  owner: string;
  topology: string;
  phase: string;
  description?: string;
  private?: boolean;
  coreVersion?: string;
  existingRepoUrl?: string;
  /** ADR-0109: project subpath within a workspace repo. Absent = repo-root satellite. */
  subpath?: string;
  /**
   * Install the built-in agents and the assistant bridge (AGENTS.md, CLAUDE.md,
   * .claude/agents, Cursor/Copilot rules, MCP config) in the repository, as
   * `evolith init --agents` does on disk. Absent: nothing is written.
   */
  assistant?: {
    /** `sdlc`, `kratos`, persona names; empty installs the bridge skeleton only. */
    agents?: string[];
    /** Pin for the MCP server package the bridge configures. */
    mcpVersion?: string;
  };
}

/** What the assistant setup wrote in the repository (see `InitializeSatelliteInput.assistant`). */
export interface SatelliteAssistantSummary {
  agents: string[];
  unknown: string[];
  written: string[];
  unchanged: string[];
  skipped: { path: string; reason: string }[];
  /** Set when the setup failed; the satellite itself was still created or linked. */
  error?: string;
}

export interface InitializeSatelliteOutput {
  satellite: SatelliteRecord;
  assistant?: SatelliteAssistantSummary;
  outputEnvelope: {
    success: boolean;
    data: { satellite: SatelliteRecord };
    meta: {
      requestId: string;
      timestamp: string;
      version: string;
    };
  };
}
