import * as path from 'path';
import { IConfigParser, IFileSystem } from '../../../../domain/interfaces';
import { NormalizedRule } from '../../../../domain/models/normalized-rule';
import { WorkspaceEvaluationContext, RuleEvaluationResult } from '../evaluator.interface';
import { INativeRuleHandler } from './rule-handler.interface';
import { resolveEvidenceDir } from '../../satellite-contract';

/**
 * EVD-01..04 — evidence manifests of the repository under evaluation.
 *
 * C-19: a satellite that declares `spec.evidence.path` in its `evolith.yaml`
 * is judged on its own manifests there. Without the declaration the Core's
 * `.harness/evidence` is read, as before, so a satellite without `.harness/`
 * could never satisfy the rules with evidence of its own.
 */
export class EvidenceRuleHandler implements INativeRuleHandler {
  constructor(
    private readonly fs: IFileSystem,
    private readonly configParser?: IConfigParser,
  ) {}

  canHandle(rule: NormalizedRule): boolean {
    return rule.id.startsWith('EVD-');
  }

  async evaluate(rule: NormalizedRule, ctx: WorkspaceEvaluationContext): Promise<RuleEvaluationResult> {
    const { dir: evidenceDir, label: rel } = await resolveEvidenceDir(this.fs, this.configParser, ctx);
    if (!await this.fs.exists(evidenceDir)) {
      return { rule, result: 'failed', message: `${rel} directory not found` };
    }

    const files = await this.fs.readdirNames(evidenceDir);
    const jsonFiles = files.filter(f => f.endsWith('.json'));

    if (jsonFiles.length === 0) {
      return { rule, result: 'failed', message: `No evidence manifests found in ${rel}/` };
    }

    for (const file of jsonFiles) {
      const content = await this.fs.readFile(path.join(evidenceDir, file));
      let manifest: Record<string, unknown>;
      try {
        manifest = JSON.parse(content) as Record<string, unknown>;
      } catch {
        return { rule, result: 'failed', message: `Invalid JSON in evidence file: ${file}` };
      }

      switch (rule.id) {
        case 'EVD-01': {
          const required = ['id', 'source', 'generatedAt', 'producer'];
          const missing = required.filter(k => !manifest[k]);
          if (missing.length > 0) {
            return { rule, result: 'failed', message: `${file} missing fields: ${missing.join(', ')}` };
          }
          if (!manifest['evaluatedRules'] && !manifest['relatedRuleIds'] && !manifest['relatedGateId']) {
            return { rule, result: 'failed', message: `${file} missing evaluatedRules or relatedGateId` };
          }
          break;
        }
        case 'EVD-02': {
          if (!manifest['sourceRef']) {
            return { rule, result: 'failed', message: `${file} missing sourceRef` };
          }
          break;
        }
        case 'EVD-03': {
          // `blockingFailures: 0` (or `[]`) is the outcome of a clean run, not a
          // missing field. `evidence.rego` builds `{k | manifest[k]}`, where only
          // an absent key or `false` drops out; the native check matches it, so
          // the engines agree on a clean run (GT-704).
          const required = ['status', 'evaluatedRules', 'blockingFailures'];
          const missing = required.filter(k => manifest[k] === undefined || manifest[k] === false);
          if (missing.length > 0) {
            return { rule, result: 'failed', message: `${file} missing fields: ${missing.join(', ')}` };
          }
          break;
        }
        case 'EVD-04': {
          if (!manifest['retentionPeriod'] || !manifest['owner']) {
            return { rule, result: 'failed', message: `${file} missing retentionPeriod or owner` };
          }
          break;
        }
      }
    }

    return { rule, result: 'passed' };
  }
}
