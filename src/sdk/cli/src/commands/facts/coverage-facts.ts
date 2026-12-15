import * as path from 'node:path';

/**
 * ADR-0133 — the `satellite.testing` coverage facets a satellite's own coverage
 * report can establish, measured on the client and supplied as evaluation facts.
 *
 * The report is read as the test run wrote it (lcov, an Istanbul
 * `coverage-summary.json` or Cobertura XML); only line coverage is used. Which
 * files are domain, application, infrastructure or API code is the satellite's
 * to declare with `--layer <layer>=<glob>`: nothing is inferred from folder
 * names. A layer no declared glob covers, or whose glob matches no file of the
 * report, is omitted with its reason, never written as a guess.
 */
export type CoverageFormat = 'lcov' | 'istanbul-summary' | 'cobertura';

/** Line totals of one source file, its path relative to the satellite root. */
export interface FileLines {
  readonly file: string;
  readonly total: number;
  readonly covered: number;
}

export const COVERAGE_LAYERS = ['domain', 'application', 'infrastructure', 'api'] as const;
export type CoverageLayer = (typeof COVERAGE_LAYERS)[number];

/** The `satellite.testing` key each layer's coverage is written to. */
const LAYER_FACET: Record<CoverageLayer, string> = {
  domain: 'domainCoverage',
  application: 'applicationCoverage',
  infrastructure: 'infrastructureCoverage',
  api: 'apiCoverage',
};

/** Domain and application code: what TPY-05 and QT-01 call business logic. */
const BUSINESS_LOGIC_LAYERS: readonly CoverageLayer[] = ['domain', 'application'];

export interface LayerSpec {
  readonly layer: CoverageLayer;
  readonly glob: string;
}

export interface LayerMeasure {
  readonly files: number;
  readonly lines: number;
  readonly covered: number;
  readonly percent: number;
}

export interface CollectedCoverageFacts {
  readonly testing: Record<string, number>;
  readonly omitted: Array<{ facet: string; reason: string }>;
  readonly summary: { readonly files: number; readonly percent: number | null; readonly layers: Record<string, LayerMeasure> };
}

export class CoverageReportError extends Error {}

/** Which of the three formats `text` is, from its content rather than its name. */
export function detectFormat(text: string): CoverageFormat | null {
  const head = text.trimStart();
  if (head.startsWith('<')) return /<coverage[\s>]/.test(text) ? 'cobertura' : null;
  if (head.startsWith('{')) return 'istanbul-summary';
  return /^SF:/m.test(text) ? 'lcov' : null;
}

/** lcov: one record per `SF:` … `end_of_record`; `LF`/`LH` when present, else the `DA` lines. */
export function parseLcov(text: string): FileLines[] {
  const files: FileLines[] = [];
  let file: string | null = null;
  let lf: number | null = null;
  let lh: number | null = null;
  let da = new Map<number, boolean>();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('SF:')) {
      file = line.slice(3);
      lf = lh = null;
      da = new Map();
    } else if (line.startsWith('DA:')) {
      const [n, hits] = line.slice(3).split(',');
      da.set(Number(n), da.get(Number(n)) === true || Number(hits) > 0);
    } else if (line.startsWith('LF:')) lf = Number(line.slice(3));
    else if (line.startsWith('LH:')) lh = Number(line.slice(3));
    else if (line === 'end_of_record' && file !== null) {
      const covered = [...da.values()].filter(Boolean).length;
      files.push({ file, total: lf ?? da.size, covered: lh ?? covered });
      file = null;
    }
  }
  return files;
}

/** Istanbul `coverage-summary.json`: one entry per file plus `total`, which is skipped. */
export function parseIstanbulSummary(text: string): FileLines[] {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new CoverageReportError('the coverage report is not valid JSON');
  }
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) {
    throw new CoverageReportError('an Istanbul summary must be an object of files');
  }
  return Object.entries(doc as Record<string, unknown>)
    .filter(([file]) => file !== 'total')
    .flatMap(([file, entry]) => {
      const lines = (entry as { lines?: { total?: unknown; covered?: unknown } } | null)?.lines;
      if (typeof lines?.total !== 'number' || typeof lines.covered !== 'number') return [];
      return [{ file, total: lines.total, covered: lines.covered }];
    });
}

function attribute(tag: string, name: string): string | undefined {
  return new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
}

/**
 * Cobertura: each `<class filename=…>` lists its `<line number hits>`. A file split
 * over several classes counts each line once, covered if any class hit it.
 */
export function parseCobertura(text: string): FileLines[] {
  const sources = [...text.matchAll(/<source>([^<]*)<\/source>/g)].map((m) => m[1].trim());
  const byFile = new Map<string, Map<number, boolean>>();
  for (const cls of text.matchAll(/<class\b([^>]*)>([\s\S]*?)<\/class>/g)) {
    const filename = attribute(cls[1], 'filename');
    if (!filename) continue;
    const file = sources.length && !path.isAbsolute(filename) ? path.join(sources[0], filename) : filename;
    const lines = byFile.get(file) ?? new Map<number, boolean>();
    for (const tag of cls[2].matchAll(/<line\b([^>]*)\/?>/g)) {
      const n = Number(attribute(tag[1], 'number'));
      if (!Number.isFinite(n)) continue;
      lines.set(n, lines.get(n) === true || Number(attribute(tag[1], 'hits')) > 0);
    }
    byFile.set(file, lines);
  }
  return [...byFile.entries()].map(([file, lines]) => ({
    file,
    total: lines.size,
    covered: [...lines.values()].filter(Boolean).length,
  }));
}

export function parseCoverageReport(text: string): { format: CoverageFormat; files: FileLines[] } {
  const format = detectFormat(text);
  if (!format) throw new CoverageReportError('unrecognised coverage report: expected lcov, an Istanbul coverage-summary.json or Cobertura XML');
  const files =
    format === 'lcov' ? parseLcov(text) : format === 'cobertura' ? parseCobertura(text) : parseIstanbulSummary(text);
  if (files.length === 0) throw new CoverageReportError(`the ${format} report lists no source file`);
  return { format, files };
}

/** `--layer domain=src/domain/**` → `{ layer: 'domain', glob: 'src/domain/**' }`. */
export function parseLayerSpec(spec: string): LayerSpec {
  const eq = spec.indexOf('=');
  const layer = spec.slice(0, eq).trim();
  const glob = spec.slice(eq + 1).trim();
  if (eq < 1 || !glob) throw new CoverageReportError(`--layer ${spec}: expected <layer>=<glob>`);
  if (!(COVERAGE_LAYERS as readonly string[]).includes(layer)) {
    throw new CoverageReportError(`--layer ${spec}: unknown layer '${layer}'; expected one of ${COVERAGE_LAYERS.join(', ')}`);
  }
  return { layer: layer as CoverageLayer, glob };
}

/** `**` crosses directories, `*` and `?` stay inside one; everything else is literal. */
export function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      const slash = glob[i + 2] === '/';
      re += slash ? '(?:.*/)?' : '.*';
      i += slash ? 2 : 1;
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/** A report path relative to the satellite root, with forward slashes. */
export function relativeToRoot(file: string, root: string): string {
  const unix = file.replace(/\\/g, '/');
  const rel = path.isAbsolute(file) ? path.relative(root, file).replace(/\\/g, '/') : unix;
  return rel.replace(/^\.\//, '');
}

function measure(files: readonly FileLines[]): LayerMeasure {
  const lines = files.reduce((n, f) => n + f.total, 0);
  const covered = files.reduce((n, f) => n + f.covered, 0);
  return { files: files.length, lines, covered, percent: lines ? Math.round((covered / lines) * 10000) / 100 : 0 };
}

/**
 * The emitted fact keeps full precision: a policy compares it with a threshold, and
 * 15 999 of 20 000 lines (79.995 %) rounded to 80 would pass QT-01 and TPY-05 below
 * the bar. Only the summary's `percent`, which a person reads, is rounded.
 */
function exactPercent(m: LayerMeasure): number {
  return (m.covered / m.lines) * 100;
}

function layerFiles(files: readonly FileLines[], specs: readonly LayerSpec[], layer: CoverageLayer): FileLines[] {
  const patterns = specs.filter((s) => s.layer === layer).map((s) => globToRegExp(s.glob));
  return files.filter((f) => patterns.some((p) => p.test(f.file)));
}

/**
 * The `satellite.testing` coverage facets the report establishes for the declared
 * layers, plus the omitted ones with their reason. Paths are made relative to
 * `root` before the globs are applied.
 */
export function collectCoverageFacts(report: readonly FileLines[], specs: readonly LayerSpec[], root: string): CollectedCoverageFacts {
  const files = report.map((f) => ({ ...f, file: relativeToRoot(f.file, root) }));
  const testing: Record<string, number> = {};
  const omitted: Array<{ facet: string; reason: string }> = [];
  const layers: Record<string, LayerMeasure> = {};
  const matched = new Map<CoverageLayer, FileLines[]>();

  for (const layer of COVERAGE_LAYERS) {
    const facet = `testing.${LAYER_FACET[layer]}`;
    if (!specs.some((s) => s.layer === layer)) {
      omitted.push({ facet, reason: `no --layer ${layer}=<glob> declares which files are ${layer} code` });
      continue;
    }
    const inLayer = layerFiles(files, specs, layer);
    const m = measure(inLayer);
    if (m.lines === 0) {
      omitted.push({ facet, reason: `no file of the report with executable lines matches --layer ${layer}` });
      continue;
    }
    matched.set(layer, inLayer);
    layers[layer] = m;
    testing[LAYER_FACET[layer]] = exactPercent(m);
  }

  const business = [...new Map(BUSINESS_LOGIC_LAYERS.flatMap((l) => matched.get(l) ?? []).map((f) => [f.file, f])).values()];
  if (business.length) {
    const m = measure(business);
    layers.businessLogic = m;
    testing.businessLogicCoverage = exactPercent(m);
  } else {
    omitted.push({ facet: 'testing.businessLogicCoverage', reason: 'neither the domain nor the application layer is established' });
  }

  const all = measure(files);
  return { testing, omitted, summary: { files: files.length, percent: all.lines ? all.percent : null, layers } };
}
