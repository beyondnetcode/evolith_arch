# Registro de Cambios

## [Sin publicar]

### Correcciones de Errores

* **init:** andamia la taxonomía estándar del satélite — `docs/`, `docs/architecture/`, `docs/quality/`, `docs/releases/`, `tests/`, `reference/`, `reference/architecture/adrs/`, `contracts/`, `.evolith/`, cada uno con un README bilingüe, más el par `DECISIONS.md` en la raíz — para que un satélite nuevo deje de fallar comprobaciones solo porque no existe la carpeta que lee el Core (TAX-06, INH-04/06, gates F1–F5, `evolith adr`). Las carpetas cuya mera existencia es evidencia de gate (`.github/workflows/`, `coverage/`, `observability/`, `docs/documentation-delta/`) no se crean a propósito.
* **init:** nunca sobrescribe un archivo existente. Un `README.md`/`README.es.md` existente conserva su texto y recibe una sección Evolith marcada; un `package.json` existente conserva todos sus campos y solo recibe el script `validate` y las devDependencies de commitlint; `evolith.yaml`, configuraciones y READMEs de la taxonomía que ya existen se conservan y se listan como advertencias. Volver a ejecutar `init` no cambia nada. Solo los archivos que `init` creó se registran en el manifiesto de andamiaje, así `evolith upgrade` nunca confunde un archivo del tenant con salida prístina.
* **init:** `--dry-run` lee el directorio real, así su informe lista lo que se fusionaría o conservaría; `--features hooks` escribe `evolith validate` en `.husky/pre-commit` (decía `evolution`).

### Nuevas Funcionalidades

* **agents:** Kratos, el experto en Evolith integrado, se ofrece siempre. Aparece primero y marcado como recomendado en la instalación interactiva. `agents --list` y MCP `evolith-agent-list` (`suggested`) lo ofrecen hasta que se instala. `evolith agents --install kratos` lo instala sin preguntas, tanto en el CLI como en el MCP. Instala su ruleset (principios enterprise más `KRA-01..05`) y un `AGENT.md` con su especialidad, fuentes de conocimiento y principios de operación. Una sola definición compartida vive en `core-domain/application/agents/builtin-agents.ts`. El siguiente paso de `init` ahora es `evolith agents --install kratos`.
* **cli:** aplicar restricciones de capas de arquitectura hexagonal con eslint-plugin-boundaries; agrega script `npm run lint` y gate de lint en CI

## [1.1.0](https://github.com/beyondnetcode/evolith_arch32/compare/cli-v1.0.3...cli-v1.1.0) (2026-06-04)

### Nuevas Funcionalidades

* **cli:** adición de suite de comandos sdlc con mocks para handoff y scaffolding DDD ([e40260f](https://github.com/beyondnetcode/evolith_arch32/commit/e40260f46c040df7cb034b29860fc498debd2698))

## [1.0.3](https://github.com/beyondnetcode/evolith_arch32/compare/cli-v1.0.2...cli-v1.0.3) (2026-06-03)

### Correcciones de Errores

* resolver metadatos npm y resolución de enlaces ([2d51119](https://github.com/beyondnetcode/evolith_arch32/commit/2d51119f6e8d145a23f14ddce590db995cac5846))

## [1.0.2](https://github.com/beyondnetcode/evolith_arch32/compare/cli-v1.0.1...cli-v1.0.2) (2026-06-03)

### Correcciones de Errores

* resolver errores de compilación TypeScript en la build de CLI para release ([c147aa4](https://github.com/beyondnetcode/evolith_arch32/commit/c147aa41d1b936ae15ea7617ece608e85b35a9ba))

## [1.0.1](https://github.com/beyondnetcode/evolith_arch32/compare/cli-v1.0.0...cli-v1.0.1) (2026-06-03)

### Correcciones de Errores

* eliminar emojis, corregir mojibake y resolver discrepancias estructurales ([ce2b2fa](https://github.com/beyondnetcode/evolith_arch32/commit/ce2b2fa828024bd7789cc8cb6ebc67e1bd31b5b5))

## 1.0.0 (2026-06-03)

### Nuevas Funcionalidades

* **cli:** agregar comandos boilerplate (agents, validate, docs, upgrade) ([3a787e7](https://github.com/beyondnetcode/evolith_arch32/commit/3a787e764f7320b9989a4ff07209807533adfd72))
* **cli:** agregar daemon, watcher y servidor MCP para integración con IDE ([ef5e228](https://github.com/beyondnetcode/evolith_arch32/commit/ef5e228c5ebeeb3eafe5304b9df9c3d10aefddac))
* **cli:** agregar gestión de configuración YAML y actualizar módulo de aplicación ([bbb4390](https://github.com/beyondnetcode/evolith_arch32/commit/bbb4390701f68cefe4164ffe41fefcab4be97a5f))
* **cli:** implementar gestor de archivos y servicios de sincronización de plantillas ([1292be3](https://github.com/beyondnetcode/evolith_arch32/commit/1292be3f3daa82c5402c273b7baa5bf80645a8af))

### Correcciones de Errores

* inicializar documentación y configuración de CLI para release ([6c9635d](https://github.com/beyondnetcode/evolith_arch32/commit/6c9635df7b54e8e13475543808f7a3993d2b027a))
* activar GitHub Action release para sdk cli ([88c197a](https://github.com/beyondnetcode/evolith_arch32/commit/88c197a2514d5b991f3ff6686cbc9b77386b4aaf))
