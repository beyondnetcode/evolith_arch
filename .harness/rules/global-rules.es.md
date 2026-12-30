# Reglas Globales (Optimizadas por Contexto)

> **Navegación bilingüe:** [English Version](./global-rules.md)

Directivas vinculantes. Sin relleno.

| ID | Regla | Restricción |
|---|---|---|
| **R-01** | Sincronización Bilingüe | Los documentos y diagramas en español e inglés deben mantenerse 100% sincronizados; ningún documento terminado puede mantener navegación bilingüe como marcador. Las referencias a frameworks externos (BMAD-METHOD) están exentas de requisitos bilingües. |
| **R-19** | Nomenclatura Bilingüe | Use sufijo `.es.md` para archivos individuales; use subdirectorio `-es/` para contenido agrupado. Nunca mezcle patrones dentro de la misma área. Todos los pares deben mantener paridad estructural. |
| **R-02** | Context7 | Siempre consulte `context7` para límites arquitectónicos en vivo antes de tareas técnicas. |
| **R-03** | Limpieza UTF-8 | Las salidas de documentos deben ser UTF-8 puro; sin BOM, CRLF, caracteres de reemplazo, mojibake, o artefactos de codificación. |
| **R-04** | Idioma de Etiquetas | Las etiquetas de diagramas deben coincidir estrictamente con el idioma del documento; los identificadores de código están exentos. |
| **R-05** | Pila Tecnológica | Valide todas las menciones técnicas contra la pila tecnológica aprobada únicamente. |
| **R-06** | Historias Separadas | Separe FUNCTIONAL, TECHNICAL y ENABLER. Nunca mezcle negocio con detalles de implementación. |
| **R-07** | Trazabilidad | Cuando un UC cambia, actualice todos los diagramas relevantes y registre: [Doc, Type, Change, UC ID]. |
| **R-08** | Ruta de Autenticación | Los diseños de autenticación deben mostrar explícitamente ambos flujos: IDP e Interno. |
| **R-09** | Legibilidad | Los documentos funcionales usan lenguaje sencillo; sin jerga técnica. |
| **R-10** | Formato de Auditoría | Las auditorías输出的格式: [Documento, Ubicación, Tipo de Problema, Severidad, Corrección Recomendada]. |
| **R-11** | Orden | Las tareas duales ejecutan: 1. PO (funcional) -> 2. Arquitecto (técnico). Sin ejecución en paralelo. |
| **R-12** | Convenciones | Aplique estrictamente prefijos de nomenclatura, taxonomías, enlaces relativos y anclas Markdown antes de merges; las dot-folders aprobadas de tooling incluyen `.claude/`, `.mimocode/`, `.obsidian/` y `.vscode/`; los directorios de contenido en raíz requieren autoridad de ADR aceptado y `/topologies/` está prohibido salvo que un ADR reemplazante cambie la taxonomía de raíz. |
| **R-13** | Estructura Funcional | Las historias funcionales y artefactos equivalentes deben mantener la narrativa de negocio legible y aislar los detalles técnicos en una sección dedicada `Technical Requirements`. |
| **R-14** | Autoridad de Runtime | Las referencias técnicas deben citar el perfil de runtime autoritativo y mantenerse alineadas con la pila objetivo real. |
| **R-15** | Capas de Multi-Tenancy | Los estándares de multi-tenancy deben definir aislamiento en capa de aplicación como primario y ejecución en base de datos nativa como failafe secundario. |
| **R-16** | Contrato de Catálogo | Las entidades paramétricas y de configuración deben definir `code`, `value` y `description` con expectativas de trazabilidad, unicidad, auditabilidad y extensibilidad. |
| **R-17** | Extracción Modular | La lógica compartida y los límites de módulo deben preservar la preparación para extracción para evolución de monolito modular a distribuido. |
| **R-18** | Gobernanza de API Híbrida | Si REST y GraphQL coexisten, los comandos permanecen REST-first y el comportamiento de query debe permanecer consistente en ambas superficies. |
| **R-20** | Promoción Upstream de Satélites | Todos los proyectos satélite deben empujar patrones arquitectónicos descubiertos upstream a EVOLITH. El CLI de EVOLITH debe asistir en el andamiaje y aplicación de estos comportamientos comunes en todos los hijos. |
| **R-21** | Shells Transversales | La lógica de infraestructura (workflows, config, integración) debe estar encapsulada en Shells compartidos. No contamine Bounded Contexts. |
| **R-22** | Agregados Pequeños | Use listas de UUID (`List<UUID>`) para relaciones 1:N masivas para preservar rendimiento O(1) y prevenir deadlocks de concurrencia optimista. |
| **R-23** | Puertas de Dominio Dinámico | Los workflows de tenant dinámicos deben estar asegurados a nivel de dominio via un `RequirementChecklist` interno evaluado antes de transiciones de estado. |
| **R-24** | Ergonomía de Diagramas | Los modelos complejos de Domain-Driven Design (DDD) no deben ser renderizados como un único diagrama monolítico. Deben dividirse en al menos tres vistas (Business Core, Workflow/Audit, y Cross-Cutting Shells) con una leyenda visual. |
| **R-25** | Paridad de Dos Motores | Toda adición o modificación de una regla arquitectónica debe implementarse tanto en el Evaluador TypeScript Nativo como en su archivo OPA `.rego` correspondiente. El CLI debe garantizar el cambio transparente entre ambos motores. |
| **R-26** | Cierre Semántico de Gaps | Un gap `GT-*` solo puede estar `COMPLETADO` cuando todos sus criterios de cierre estén satisfechos y el registro canónico de cierres contenga un commit real, artefactos de evidencia fechados, comandos de validación reproducibles y disposición explícita de dependencias. Los gaps históricos `MT-*` están exentos salvo que se registren explícitamente. |
| **R-27** | Paridad de Madurez de Topología | Una topología `accepted` DEBE proporcionar guía bilingüe de adopción/operaciones/evolución, ADRs aceptados, artefactos de conjunto de reglas Native y OPA existentes, exposición de plano de control compartido, y pruebas reproducibles equivalentes en madurez a la línea base del Monolito Modular. |
| **R-28** | Integridad de Bundles OPA | Los sidecars OPA DEBEN obtener bundles mediante TLS o endpoints privados autenticados dentro del clúster, verificar bundles firmados con claves respaldadas por secretos, fijar metadata del digest SHA-256 esperado y fallar cerrado hasta que la activación del bundle tenga éxito. |
| **R-29** | Registro de Gaps de Auditoría | Todo script de auditoría DEBE registrar sus hallazgos (gaps, oportunidades, mejoras) como entradas GT-* en el gap-tracking.md canónico. Cada hallazgo incluye: ID, descripción, componente, fase, criticidad, complejidad y estado. Los scripts DEBEN emitir sus resultados en un formato compatible con ese registro. |
| **R-30** | Completitud del Código de Gates SDLC | La herramienta MCP `sdlc.tools.ts` DEBE declarar todas las fases SDLC activas (phase-0 a phase-5) en su arreglo `PHASES` y en el mapa `PHASE_REQUIREMENTS`. `evidence-validator.ts` DEBE tener una ruta de archivo para cada nombre de artefacto que citan las definiciones de los gates. Si falta alguna, el gate falla siempre, exista o no la evidencia. |
| **R-31** | Uso directo de las Shell | Los servicios .NET DEBEN usar directamente los paquetes `BeyondNetCode.Shell.*` (Ddd, Ddd.ValueObjects, Aop, Factory, Bootstrapper) siempre que cubran la necesidad: sin clase base, interfaz o fachada local sobre un tipo de la Shell y sin copiar lo que una Shell ofrece. Los objetos de valor cuya regla es la misma para cualquier aplicación van en `Shell.Ddd.ValueObjects`. Una excepción necesita un gap registrado con su motivo y su condición de retirada. Ver [ADR-0137](../../reference/core/architecture/adrs/core/0137-shell-libraries-direct-use-in-dotnet-services.es.md). |
| **R-32** | Validación del dominio en objetos de valor | En los servicios .NET, un dato con regla DEBE ser un objeto de valor con su propio validador de `Shell.Ddd`, y una regla que cruza los datos de un agregado DEBE ser un validador registrado en su `AddValidators`. Los agregados leen `IsValid()` y `BrokenRules`; ningún método comprueba los datos uno a uno ni reúne errores. Los validadores de peticiones reutilizan el objeto de valor en lugar de repetir su regla. Ver [ADR-0137](../../reference/core/architecture/adrs/core/0137-shell-libraries-direct-use-in-dotnet-services.es.md), D7. |

## Compuertas de Validación Obligatorias

Antes de que cualquier cambio de documentación o regla de agente se considere completo:

1. Ejecute `node .harness/scripts/ci/01-validate-docs.mjs`.
2. Ejecute `node .harness/scripts/ci/01-validate-docs.mjs --render-mermaid` cuando los diagramas Mermaid hayan cambiado.
3. Corrija enlaces relativos rotos, anclas Markdown faltantes, bloques Mermaid mal formados, navegación bilingüe inválida, contrapartes de idioma faltantes, y violaciones de UTF-8 o terminaciones de línea antes del merge.
4. Ejecute `node .harness/scripts/ci/26-validate-topology-rule-coverage.mjs` siempre que cambien manifiestos de topología, reglas de topología o referencias de reglas de satélites.
5. Ejecute `node .harness/scripts/ci/29-validate-opa-sidecar-bundles.mjs` siempre que cambien settings de bundle OPA sidecar en Helm, templates de sidecar o reglas de infraestructura para bundles OPA.
6. Reporte cualquier anomalía restante explícitamente si no puede ser corregida en el mismo cambio.

(End of file - total 40 lines)
