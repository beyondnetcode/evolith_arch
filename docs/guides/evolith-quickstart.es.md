# Inicio Rápido

> **Navegación Bilingüe:** [English](./evolith-quickstart.md)

Tres comandos. Sin servidor que arrancar, sin base de datos, sin clúster.

## 1. Instalar

```bash
npm install -g @beyondnet/evolith-cli
```

El paquete instala dos binarios equivalentes: `evolith` (el nombre documentado) y
`evolith-cli`. Requiere Node 20.

## 2. Inicializar un satélite

Un *satélite* es cualquier repositorio gobernado por un Core de Evolith. Inicializarlo escribe
`evolith.yaml`, los archivos de runtime y de convención de commits, y la **taxonomía estándar
del satélite**: los directorios de los que el Core lee documentos, cada uno con un
`README.md`/`README.es.md` bilingüe que explica qué va ahí.

```bash
evolith init --name my-sat --yes
```

| Ruta | Qué va ahí | Lo lee |
|---|---|---|
| `docs/` | `prd.md`, `discovery-canvas.md`, `technical-feasibility.md`, `ballpark-estimation.md`, `definition-of-done.md` | TAX-06, gates F1/F3 |
| `docs/architecture/` | `reference-blueprint.md`, `bounded-context-map.md`, `simplicity-checklist-phase-01.md`, `adr-matrix.json` | gate F2 |
| `docs/quality/` | `test-summary-report.md` | gate F4 |
| `docs/releases/` | `release-notes.md`, `rollback-procedure.md`, `on-call-handoff.md` | gate F5 |
| `tests/` | suites de integración, e2e y contrato | TAX-06 |
| `reference/architecture/adrs/` | ADRs locales escritos por `evolith adr create` | `evolith adr` (CLI y MCP) |
| `contracts/` | OpenAPI, AsyncAPI, Protobuf | QT-08, drift |
| `.evolith/` | estado y evidencias que escribe la máquina (`moscow/`, `*-evidence.json`) | moscow, sdlc, gates |
| `DECISIONS.md` (+ `.es.md`) | registro de decisiones locales del satélite | INH-04, INH-06 |

`init` nunca fabrica evidencia de gates: `.github/workflows/`, `coverage/`, `observability/` y
`docs/documentation-delta/` los creas tú, porque su mera existencia es lo que comprueban los
gates F3 y F5.

**Seguro sobre un repositorio existente.** `init` nunca sobrescribe un archivo. Un `README.md`
existente conserva su texto y recibe una sección *Gobernanza Evolith* marcada; un
`package.json` existente conserva todos sus campos y solo recibe el script `validate` y las
devDependencies de commitlint que exige GIT-08; todo lo demás que ya existe queda intacto y se
lista en las advertencias. Ejecutar `init` dos veces no cambia nada.

`--yes` ejecuta sin prompts, algo que también implican un stdin no interactivo o `--format
json`. El asistente interactivo andamia la misma taxonomía. Para andamiar en un directorio
nuevo, pásalo como posicional: `evolith init my-sat --yes`. `--dry-run` no escribe nada, y su
informe ya indica qué archivos existentes se fusionarían o conservarían.

## 3. Validar

```bash
evolith validate --engine opa
```

Salida real de `@beyondnet/evolith-cli@1.3.0` contra un satélite recién inicializado, en un
contenedor con nada más que Node:

```
Rules: 133 checked / 26 skipped / 0 errored / 159 total
37 blocking issue(s)
exit code 2
```

Esas cifras son de la 1.3.0 publicada. Qué decide cada motor, y por qué el motor OPA reporta como `skipped` una regla cuyos hechos no suministraste en vez de decidirla (GT-716), está en la página de [estado real](../known-limitations.es.md#los-dos-motores-no-cubren-lo-mismo).

## Qué significan los números

**Espera hallazgos en la primera ejecución.** Un satélite recién inicializado es una línea
base, no un aprobado: muchas reglas asumen un repositorio más completo del que tiene un
proyecto en fase 0.

El número que importa es **skipped**. Esas 26 reglas no se evaluaron, así que su resultado es
*desconocido*, no *aprobado*. Nueve de los 37 issues bloqueantes son exactamente eso: reglas
que el motor no pudo decidir, reportadas como fallo en vez de redondearse hacia el verde. La
mayoría de linters no hace esta distinción, y por eso su cobertura y su cumplimiento se ven
idénticos.

Los códigos de salida son una taxonomía, no un booleano:

| Código | Significado |
|:---:|---|
| `0` | pasó |
| `1` | la herramienta falló -- no se produjo veredicto |
| `2` | la puerta bloqueó -- hay veredicto real, y dice que no |
| `3` | invocación inválida -- no se evaluó nada |

`1` y `3` **no** son formas más débiles de `2`. Significan que tu repositorio nunca fue
examinado.

## Siguientes pasos

- Acota lo que corre: `evolith rulesets` lista los packs, y `--select <ref>` evalúa solo los
  que nombres. No nombrar nada evalúa el corpus completo que carga este Core, reportado como
  `selection.source: core-default`.
- Ponlo en CI: ver [En CI](../../README.es.md#en-ci).
- Sírvelo a un agente de IA: `npx -y @beyondnet/evolith-mcp` sobre stdio.
- Levanta tú el Core API -- solo hace falta para la superficie REST y escenarios
  multi-repositorio, nunca para el CLI:
  [Auto-hospedar el Core API](./self-hosting-core-api.es.md).
