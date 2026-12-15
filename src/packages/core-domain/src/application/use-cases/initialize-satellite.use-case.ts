import { randomUUID } from 'node:crypto';
import type { IGitHubApiClient } from '../../domain/github-api-client.interface';
import type {
  InitializeSatelliteInput,
  InitializeSatelliteOutput,
  SatelliteAssistantSummary,
  SatelliteRecord,
} from '../../domain/satellite-record';
import { installSatelliteAssistant } from '../agents/satellite-assistant';
import { enumerateWorkspaceProjects, type WorkspaceProject } from '../../domain/workspace-descriptor';

/**
 * Use case: Initialize or adopt a satellite repository under Evolith governance.
 *
 * In 'create' mode a new GitHub repository is provisioned.
 * In 'adopt' mode an existing repository is linked to Evolith governance
 * without creating a new remote repository.
 */
export class InitializeSatelliteUseCase {
  constructor(private readonly github: IGitHubApiClient) {}

  async execute(input: InitializeSatelliteInput): Promise<InitializeSatelliteOutput> {
    const now = new Date().toISOString();

    if (input.mode === 'adopt') {
      return this.adopt(input, now);
    }

    return this.create(input, now);
  }

  // --------------------------------------------------------------------------
  // Private helpers
  // --------------------------------------------------------------------------

  private async adopt(
    input: InitializeSatelliteInput,
    now: string,
  ): Promise<InitializeSatelliteOutput> {
    if (!input.existingRepoUrl) {
      throw new Error('existingRepoUrl is required when mode is "adopt"');
    }

    const { owner, name } = this.parseRepoUrl(input.existingRepoUrl);

    const repo = await this.github.getRepository(owner, name);
    if (!repo) {
      throw new Error(`Repository ${owner}/${name} not found on GitHub`);
    }

    const satellite: SatelliteRecord = {
      id: randomUUID(),
      name: input.name || name,
      owner: input.owner || owner,
      repoUrl: repo.htmlUrl,
      ...(input.subpath ? { subpath: input.subpath } : {}),
      cloneUrl: repo.cloneUrl,
      sshUrl: repo.sshUrl,
      topology: input.topology,
      phase: input.phase,
      status: 'linked',
      mode: 'adopt',
      coreVersion: input.coreVersion,
      description: input.description,
      linkedAt: now,
      createdAt: now,
      updatedAt: now,
    };

    const assistant = await this.setUpAssistant(input, 'adopt', owner, name, repo.defaultBranch);
    return this.buildOutput(satellite, assistant);
  }

  /**
   * ADR-0109: enumerate the satellite projects of a workspace (monorepo) into
   * one `SatelliteRecord` per declared project, all sharing the workspace's
   * `repoUrl` and each pinned to its `subpath`. `workspaceDoc` is a parsed
   * `evolith.workspace.yaml`. A non-workspace document yields [] (the caller
   * falls back to the single repo-root record). GitHub is not contacted here —
   * this is a pure expansion of an already-adopted repo.
   */
  enumerateWorkspaceRecords(
    workspaceDoc: unknown,
    repo: { name: string; owner: string; repoUrl: string; cloneUrl: string; sshUrl: string },
    defaults: { topology: string; phase: string; coreVersion?: string },
  ): SatelliteRecord[] {
    const now = new Date().toISOString();
    const projects: WorkspaceProject[] = enumerateWorkspaceProjects(workspaceDoc);
    return projects.map((project) => ({
      id: randomUUID(),
      name: project.name,
      owner: repo.owner,
      repoUrl: repo.repoUrl,
      subpath: project.path,
      cloneUrl: repo.cloneUrl,
      sshUrl: repo.sshUrl,
      topology: defaults.topology,
      phase: defaults.phase,
      status: 'linked' as const,
      mode: 'adopt' as const,
      coreVersion: defaults.coreVersion,
      linkedAt: now,
      createdAt: now,
      updatedAt: now,
    }));
  }

  private async create(
    input: InitializeSatelliteInput,
    now: string,
  ): Promise<InitializeSatelliteOutput> {
    const repo = await this.github.createRepository({
      owner: input.owner,
      name: input.name,
      description: input.description,
      private: input.private ?? false,
      autoInit: true,
    });

    await this.github.addTopics(input.owner, input.name, [
      'evolith-satellite',
      `topology-${input.topology}`,
      `phase-${input.phase}`,
    ]);

    const satellite: SatelliteRecord = {
      id: randomUUID(),
      name: repo.name,
      owner: input.owner,
      repoUrl: repo.htmlUrl,
      ...(input.subpath ? { subpath: input.subpath } : {}),
      cloneUrl: repo.cloneUrl,
      sshUrl: repo.sshUrl,
      topology: input.topology,
      phase: input.phase,
      status: 'provisioning',
      mode: 'create',
      coreVersion: input.coreVersion,
      description: input.description,
      createdAt: now,
      updatedAt: now,
    };

    const assistant = await this.setUpAssistant(input, 'create', input.owner, repo.name, repo.defaultBranch);
    return this.buildOutput(satellite, assistant);
  }

  /**
   * Installs the requested agents and the assistant bridge when the input asks
   * for it. A failure here does not undo the satellite: it is reported in the
   * summary, to be completed with `evolith agents sync` in a clone.
   */
  private async setUpAssistant(
    input: InitializeSatelliteInput,
    mode: 'create' | 'adopt',
    owner: string,
    repo: string,
    branch: string | undefined,
  ): Promise<SatelliteAssistantSummary | undefined> {
    if (!input.assistant) return undefined;
    try {
      return await installSatelliteAssistant(this.github, {
        owner,
        repo,
        mode,
        repoName: input.name || repo,
        branch: branch || undefined,
        subpath: input.subpath,
        agents: input.assistant.agents ?? [],
        mcpVersion: input.assistant.mcpVersion,
      });
    } catch (error) {
      return {
        agents: [],
        unknown: [],
        written: [],
        unchanged: [],
        skipped: [],
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private buildOutput(satellite: SatelliteRecord, assistant?: SatelliteAssistantSummary): InitializeSatelliteOutput {
    const now = new Date().toISOString();
    return {
      satellite,
      ...(assistant ? { assistant } : {}),
      outputEnvelope: {
        success: true,
        data: { satellite },
        meta: {
          requestId: randomUUID(),
          timestamp: now,
          version: '1.0.0',
        },
      },
    };
  }

  /**
   * Parse owner and repo name from a GitHub URL such as https://github.com/owner/repo
   * (also `git@github.com:owner/repo.git` and `ssh://git@github.com/owner/repo`).
   * Anchored at the start so `github.com` has to BE the host, not merely appear
   * in the string, and every quantifier is possessive-shaped (no overlap → linear).
   */
  private parseRepoUrl(url: string): { owner: string; name: string } {
    const match = url.trim().match(/^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^@/\s]+@)?github\.com[/:]([^/\s]+)\/([^/.\s]+)(?:\.git)?\/?$/i);
    if (!match) {
      throw new Error(`Cannot parse GitHub URL: ${url}`);
    }
    return { owner: match[1], name: match[2] };
  }
}
