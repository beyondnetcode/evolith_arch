/**
 * The standard directory taxonomy of an Evolith satellite.
 *
 * These are the directories the Core reads documents from in a satellite:
 * `validate` (TAX-06), the phase gates (`artifact-path-resolver.ts` and
 * `reference/governance/sdlc/gates/gate-f*.json`), `sdlc`, `adr` (CLI + MCP)
 * and `docs`. `evolith init` creates each one with a bilingual README stating
 * what belongs there, so a fresh satellite never fails a check merely because
 * the folder the Core looks in does not exist yet.
 *
 * Deliberately NOT created: directories whose mere existence IS the gate
 * evidence — `.github/workflows/` (gate F3, DORA-01), `coverage/`,
 * `observability/` (gate F5) and `docs/documentation-delta/` (gate F3). An
 * empty scaffold there would make a gate pass on evidence nobody produced.
 *
 * Keep this list in step with what the Core actually reads: each entry names
 * its readers.
 */
export interface SatelliteTaxonomyEntry {
  /** Path relative to the satellite root, `/`-separated, no trailing slash. */
  readonly path: string;
  /** Who in the Core reads it (documentation; surfaced in the README). */
  readonly readBy: readonly string[];
  readonly en: { readonly title: string; readonly purpose: string; readonly documents: readonly string[] };
  readonly es: { readonly title: string; readonly purpose: string; readonly documents: readonly string[] };
}

export const SATELLITE_TAXONOMY: readonly SatelliteTaxonomyEntry[] = Object.freeze([
  {
    path: 'docs',
    readBy: ['TAX-06 (validate, from phase 1)', 'gate F1 Discovery (`docs/prd.md`, `docs/discovery-canvas.md`, …)', 'gate F3 (`docs/definition-of-done.md`)', 'QT-06'],
    en: {
      title: 'Documentation',
      purpose: 'Project documentation and the Discovery deliverables the phase gates read.',
      documents: [
        '`prd.md`, `discovery-canvas.md`, `technical-feasibility.md`, `ballpark-estimation.md` (gate F1)',
        '`definition-of-done.md` (gate F3)',
        'Guides, runbooks and diagrams',
      ],
    },
    es: {
      title: 'Documentación',
      purpose: 'Documentación del proyecto y los entregables de Discovery que leen los gates de fase.',
      documents: [
        '`prd.md`, `discovery-canvas.md`, `technical-feasibility.md`, `ballpark-estimation.md` (gate F1)',
        '`definition-of-done.md` (gate F3)',
        'Guías, runbooks y diagramas',
      ],
    },
  },
  {
    path: 'docs/architecture',
    readBy: ['gate F2 Design'],
    en: {
      title: 'Architecture (Design phase)',
      purpose: 'Design-phase deliverables the F2 gate reads.',
      documents: [
        '`reference-blueprint.md`',
        '`bounded-context-map.md`',
        '`simplicity-checklist-phase-01.md`',
        'the ADR registry lives in `reference/architecture/adrs/adr-matrix.json` (non-empty `adrs[]`)',
      ],
    },
    es: {
      title: 'Arquitectura (fase de Diseño)',
      purpose: 'Entregables de la fase de Diseño que lee el gate F2.',
      documents: [
        '`reference-blueprint.md`',
        '`bounded-context-map.md`',
        '`simplicity-checklist-phase-01.md`',
        'el registro de ADRs vive en `reference/architecture/adrs/adr-matrix.json` (con `adrs[]` no vacío)',
      ],
    },
  },
  {
    path: 'docs/quality',
    readBy: ['gate F4 QA'],
    en: {
      title: 'Quality (QA phase)',
      purpose: 'QA-phase deliverables the F4 gate reads.',
      documents: [
        '`test-summary-report.md`',
      ],
    },
    es: {
      title: 'Calidad (fase de QA)',
      purpose: 'Entregables de la fase de QA que lee el gate F4.',
      documents: [
        '`test-summary-report.md`',
      ],
    },
  },
  {
    path: 'docs/releases',
    readBy: ['gate F5 Release'],
    en: {
      title: 'Releases (Release phase)',
      purpose: 'Release-phase deliverables the F5 gate reads.',
      documents: [
        '`release-notes.md`',
        '`rollback-procedure.md`',
        '`on-call-handoff.md`',
      ],
    },
    es: {
      title: 'Releases (fase de Release)',
      purpose: 'Entregables de la fase de Release que lee el gate F5.',
      documents: [
        '`release-notes.md`',
        '`rollback-procedure.md`',
        '`on-call-handoff.md`',
      ],
    },
  },
  {
    path: 'tests',
    readBy: ['TAX-06 (validate, from phase 1)'],
    en: {
      title: 'Tests',
      purpose: 'Automated tests that live outside the source tree.',
      documents: [
        'Integration tests',
        'End-to-end tests',
        'Contract tests and fixtures',
      ],
    },
    es: {
      title: 'Pruebas',
      purpose: 'Pruebas automatizadas fuera del árbol de fuentes.',
      documents: [
        'Pruebas de integración',
        'Pruebas end-to-end',
        'Pruebas de contrato y fixtures',
      ],
    },
  },
  {
    path: 'reference',
    readBy: ['agents', '`evolith docs` (MASTER_INDEX links)'],
    en: {
      title: 'Reference',
      purpose: 'Normative reference for this satellite: architecture, local governance and specifications.',
      documents: [
        'Architecture overview (`architecture/`)',
        'Specifications and knowledge base',
      ],
    },
    es: {
      title: 'Referencia',
      purpose: 'Referencia normativa del satélite: arquitectura, gobernanza local y especificaciones.',
      documents: [
        'Visión de arquitectura (`architecture/`)',
        'Especificaciones y base de conocimiento',
      ],
    },
  },
  {
    path: 'reference/architecture',
    readBy: ['`evolith docs` (MASTER_INDEX links)'],
    en: {
      title: 'Architecture reference',
      purpose: 'The satellite\'s architecture overview and its ADRs.',
      documents: [
        'Architecture overview',
        '`adrs/` — Architecture Decision Records',
      ],
    },
    es: {
      title: 'Referencia de arquitectura',
      purpose: 'Visión de arquitectura del satélite y sus ADRs.',
      documents: [
        'Visión general de arquitectura',
        '`adrs/` — Registros de Decisiones de Arquitectura',
      ],
    },
  },
  {
    path: 'reference/architecture/adrs',
    readBy: ['`evolith adr` (CLI and MCP)', '`init --features adr`'],
    en: {
      title: 'Architecture Decision Records',
      purpose: 'Local ADRs managed by `evolith adr`; they extend, never contradict, the Core\'s decisions.',
      documents: [
        '`ADR-NNNN.json` + `.md` written by `evolith adr create`',
        '`adr-matrix.json` index',
      ],
    },
    es: {
      title: 'Registros de Decisiones de Arquitectura',
      purpose: 'ADRs locales gestionados por `evolith adr`; extienden, nunca contradicen, las decisiones del Core.',
      documents: [
        '`ADR-NNNN.json` + `.md` escritos por `evolith adr create`',
        'Índice `adr-matrix.json`',
      ],
    },
  },
  {
    path: 'contracts',
    readBy: ['QT-08 (native engine)', 'drift detection'],
    en: {
      title: 'Contracts',
      purpose: 'Versioned interface contracts the satellite exposes or consumes.',
      documents: [
        'OpenAPI specifications',
        'AsyncAPI / event schemas',
        'Protobuf definitions',
      ],
    },
    es: {
      title: 'Contratos',
      purpose: 'Contratos de interfaz versionados que el satélite expone o consume.',
      documents: [
        'Especificaciones OpenAPI',
        'AsyncAPI / esquemas de eventos',
        'Definiciones Protobuf',
      ],
    },
  },
  {
    path: '.evolith',
    readBy: ['`evolith moscow`, `sdlc handoff`, gates F1/F4/F5', '`evolith upgrade`'],
    en: {
      title: 'Evolith state',
      purpose: 'Machine-written state and evidence. Commit it; edit it only through the CLI.',
      documents: [
        '`moscow/phase-0.json` (gate F1)',
        '`build-vs-compose.json`, `acceptance-validation.json`, `integration-evidence.json`, `deployment-evidence.json`',
        '`scaffold-manifest.json`, `handoff-manifest.json`, `waivers.json`',
      ],
    },
    es: {
      title: 'Estado de Evolith',
      purpose: 'Estado y evidencias que escribe la máquina. Versiónalo; modifícalo solo mediante el CLI.',
      documents: [
        '`moscow/phase-0.json` (gate F1)',
        '`build-vs-compose.json`, `acceptance-validation.json`, `integration-evidence.json`, `deployment-evidence.json`',
        '`scaffold-manifest.json`, `handoff-manifest.json`, `waivers.json`',
      ],
    },
  },
]);

/**
 * Root documents the Core requires by name. `DECISIONS.md` is read by INH-04
 * and INH-06 (governance.rego, governance-rule.handler.ts): a satellite
 * without it fails INH-06 from phase 0.
 */
export const SATELLITE_ROOT_DOCUMENTS: readonly { readonly path: string; readonly content: string }[] = Object.freeze([
  {
    path: 'DECISIONS.md',
    content: [
      '# Decisions',
      '',
      '> Bilingual navigation: [Español](./DECISIONS.es.md)',
      '',
      'Log of this satellite\'s local decisions — the extensions it makes to the Evolith Core',
      '(INH-04, INH-06). Record significant architecture decisions as ADRs with `evolith adr create`',
      '(they live in `reference/architecture/adrs/`) and list them here.',
      '',
      '| Date | Decision | ADR | Status |',
      '|------|----------|-----|--------|',
      '',
    ].join('\n'),
  },
  {
    path: 'DECISIONS.es.md',
    content: [
      '# Decisiones',
      '',
      '> Navegación bilingüe: [English](./DECISIONS.md)',
      '',
      'Registro de las decisiones locales de este satélite — las extensiones que hace al Core de',
      'Evolith (INH-04, INH-06). Registra las decisiones de arquitectura relevantes como ADRs con',
      '`evolith adr create` (viven en `reference/architecture/adrs/`) y enuméralas aquí.',
      '',
      '| Fecha | Decisión | ADR | Estado |',
      '|-------|----------|-----|--------|',
      '',
    ].join('\n'),
  },
]);

function renderReadme(entry: SatelliteTaxonomyEntry, lang: 'en' | 'es', bilingual = true): string {
  const t = entry[lang];
  const other = lang === 'en' ? '[Español](./README.es.md)' : '[English](./README.md)';
  const nav = lang === 'en' ? 'Bilingual navigation' : 'Navegación bilingüe';
  const whatGoes = lang === 'en' ? 'What goes here' : 'Qué va aquí';
  const readers = lang === 'en' ? 'Read by' : 'Lo lee';
  const note = lang === 'en'
    ? 'Created by `evolith init` as part of the standard satellite taxonomy. Keep the directory even while it is empty: the Core looks for documents here.'
    : 'Creado por `evolith init` como parte de la taxonomía estándar del satélite. Conserva el directorio aunque esté vacío: el Core busca documentos aquí.';
  return [
    `# ${t.title}`,
    '',
    ...(bilingual ? [`> ${nav}: ${other}`, ''] : []),
    t.purpose,
    '',
    `## ${whatGoes}`,
    '',
    ...t.documents.map(d => `- ${d}`),
    '',
    `## ${readers}`,
    '',
    ...entry.readBy.map(r => `- ${r}`),
    '',
    `_${note}_`,
    '',
  ].join('\n');
}

/** README.md and README.es.md bodies for one taxonomy directory. */
export function renderTaxonomyReadmes(entry: SatelliteTaxonomyEntry): { en: string; es: string } {
  return { en: renderReadme(entry, 'en'), es: renderReadme(entry, 'es') };
}

/** C-03 — the single README of a taxonomy directory in a monolingual satellite. */
export function renderMonolingualTaxonomyReadme(entry: SatelliteTaxonomyEntry, lang: 'en' | 'es'): string {
  return renderReadme(entry, lang, false);
}

/**
 * C-03 — root documents for a monolingual satellite: each document once, as
 * `X.md`, in the declared language and without the bilingual navigation line.
 */
export function monolingualRootDocuments(lang: 'en' | 'es'): Array<{ path: string; content: string }> {
  const out: Array<{ path: string; content: string }> = [];
  for (const doc of SATELLITE_ROOT_DOCUMENTS) {
    const isEs = doc.path.endsWith('.es.md');
    if ((lang === 'es') !== isEs) continue;
    out.push({
      path: isEs ? doc.path.replace(/\.es\.md$/, '.md') : doc.path,
      content: doc.content.replace(/^> (Bilingual navigation|Navegación bilingüe): .*\n\n/m, ''),
    });
  }
  return out;
}
