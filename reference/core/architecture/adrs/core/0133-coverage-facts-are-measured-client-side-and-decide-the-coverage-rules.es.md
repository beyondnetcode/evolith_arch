> **Navegación bilingüe:** [View English version](./0133-coverage-facts-are-measured-client-side-and-decide-the-coverage-rules.md)

# ADR-0133: Los hechos de cobertura se miden del lado del cliente y deciden las reglas de cobertura

## Estado

Accepted — 2026-12-14, ratificado por el propietario del repositorio. En vigor. Modifica el punto 2 del [ADR-0131](./0131-native-runs-delegate-supplied-fact-rules-to-opa.es.md) (qué saltos de native puede decidir OPA).

<!-- implementation-status: src/sdk/cli/src/commands/facts/coverage-facts.ts, src/sdk/cli/src/commands/facts/facts.command.ts, src/packages/core-domain/src/application/validators/evaluators/supplied-facts-fallback.evaluator.ts, src/packages/core-domain/src/application/validators/evaluators/opa-evaluator.ts, src/rulesets/opa/sdlc/coverage.rego -->

> **Estado de implementación en este repositorio: completa** (2026-12-14). `evolith facts --coverage` (`FactsCommand`) lee el informe con `parseCoverageReport` y mide las capas declaradas con `collectCoverageFacts`; `OpaEvaluator` marca un veredicto que descansa solo en facetas aportadas (`premisesSupplied`); `SuppliedFactsFallbackEvaluator` delega un salto `needs-runtime` solo en un veredicto así; `coverage.rego` lee `satellite.testing.businessLogicCoverage` para QT-01.

## Fecha

2026-12-14

## Contexto y problema

Tres reglas bloqueantes juzgan la cobertura de pruebas, y ningún satélite puede hacer que se decidan:

- **TPY-05** ([ADR-0018](./0018-testing-pyramid-quality-gates.es.md)): cobertura de la lógica de negocio de al menos el 80%.
- **TPY-06** (ADR-0018): cobertura por capa de al menos el 95% en dominio, el 85% en aplicación, el 60% en infraestructura y el 70% en código de API/BFF.
- **QT-01** (umbrales de calidad, puerta F3): «una cobertura inferior al 80% en la lógica de negocio bloquea la fusión».

Cada una se salta por uno de dos motivos.

1. **El motor nunca pregunta.** El motor native clasifica las tres como `needs-runtime`, porque la cobertura es una propiedad de una ejecución de pruebas, no del árbol de fuentes. El [ADR-0131](./0131-native-runs-delegate-supplied-fact-rules-to-opa.es.md) permite que OPA decida lo que native salta cuando el llamante aporta `facts.satellite`, pero solo para `needs-supplied-facts` y `needs-external-system`. Si el llamante envía `satellite.testing`, se ignora.
2. **Nada produce el hecho.** Ningún cliente escribe `satellite.testing`. Además, la política de QT-01 lee un `coverage_percentage` de primer nivel que tampoco envía ningún cliente: es un segundo número para la misma medición que TPY-05 ya nombra.

El [ADR-0132](./0132-forge-facts-are-collected-client-side-and-supplied-as-evaluation-facts.es.md) resolvió el mismo problema para los hechos del forge: recogerlos en el cliente, donde están la evidencia y cualquier credencial, y aportarlos como un documento `EvaluationFacts`. Un informe de cobertura está en el mismo sitio. La ejecución de pruebas que lo escribe pertenece al CI del satélite, y el Core nunca la ejecuta ([ADR-0101](./0101-core-stateless-evaluation-engine.es.md)).

## Objetivo y alcance

Decidir:

- dónde se miden los hechos de cobertura y a partir de qué;
- cómo se identifican las capas de un satélite;
- qué reglas saltadas pueden decidir los hechos aportados.

Dentro del alcance están las facetas de cobertura de `satellite.testing` (dominio, aplicación, infraestructura, API y lógica de negocio), TPY-05, TPY-06 y QT-01.

Fuera del alcance:

- Las facetas de mezcla de pruebas de TPY-01..04 y TPY-07 (porcentajes unitarias/integración/E2E, E/S en pruebas unitarias). Cada una necesita su propio colector.
- DOD-02. Juzga la cobertura de un cambio como hecho de Definition of Done (`context.dod`), no la cobertura del satélite. Su manejador native da por buena la regla si existe un directorio de cobertura, sea cual sea la cifra; es un defecto aparte.
- Cambiar cualquier umbral.

## Opciones consideradas

1. **Hechos escritos a mano.** Ya es posible con `validate --facts`, pero hoy no sirve de nada: native salta las reglas antes de que OPA vea los hechos, y las cifras serían afirmaciones, no evidencia.
2. **El Core ejecuta las pruebas.** Viola el ADR-0101, y un motor de gobernanza tendría que construir el stack de cada satélite.
3. **Un colector en el cliente lee el propio informe de cobertura del satélite** (`evolith facts --coverage <informe> --layer <capa>=<glob>`) y escribe `satellite.testing`. Entonces OPA puede decidir un salto `needs-runtime`, pero solo a partir de premisas que aportó el llamante.
4. **Inferir las capas por el nombre de las carpetas** (`domain/`, `Application/`, `infra/`). No exige configuración, pero adivina: una carpeta llamada `core` o `shared` no tiene una capa acordada, y una suposición errónea es un veredicto que nadie emitió.

## Decisión y justificación

**La opción 3, con las capas declaradas y nunca inferidas (se rechaza la opción 4).**

### Medición

- **Fuente.** El informe que ya escribe la ejecución de pruebas del satélite. Se aceptan tres formatos, reconocidos por su contenido y no por el nombre del archivo: lcov, el `coverage-summary.json` de Istanbul y Cobertura XML (coverlet, coverage.py, JaCoCo mediante su conversor). Solo se usa la **cobertura de líneas**, porque es la única métrica que traen los tres.
- **Capas.** El satélite las declara con `--layer <capa>=<glob>`. La capa es `domain`, `application`, `infrastructure` o `api`; la opción es repetible, y los globs se comparan con rutas relativas a la raíz del satélite. La lógica de negocio es la unión de los archivos de dominio y aplicación, que es como la llaman tanto TPY-05 como QT-01. Un archivo cuenta una sola vez aunque lo cubran dos globs.
- **Lo desconocido está ausente.** El colector omite una capa, con su motivo, cuando ningún glob la declara o cuando sus globs no casan con ningún archivo con líneas ejecutables. La lógica de negocio se omite si no se establece ni dominio ni aplicación. Nada se escribe como suposición; es la misma regla que aplica el ADR-0132.
- **Salida.** El mismo documento `EvaluationFacts` que `--forge`, comprobado por el mismo analizador. `--coverage` funciona solo o junto con `--forge`, y no necesita token.

### Delegación (modifica el punto 2 del ADR-0131)

Cuando la ejecución aporta `facts.satellite`, OPA evalúa también las reglas que native saltó como `needs-runtime`. Su veredicto sustituye al salto solo si lleva `premisesSupplied`, que el motor OPA marca cuando **todas** las rutas de entrada que lee la política que decide pertenecen a una faceta que aportó el llamante.

Por tanto, una política que lea también algo que observa el constructor de la entrada conserva su salto native. «El llamante lo midió» es la única premisa nueva que admite este ADR. El resto del ADR-0131 no cambia:

- una regla que native decidió nunca se vuelve a juzgar;
- sin hechos, el segundo motor nunca se consulta;
- un resultado que no es veredicto deja el salto native en su sitio;
- una faceta aportada se juzga campo a campo (ADR-0132), así que TPY-06 sigue saltada hasta que se establezcan todas las capas que lee.

### Una sola medición

QT-01 lee `satellite.testing.businessLogicCoverage`, el mismo hecho que lee TPY-05, y deja de leer `coverage_percentage`. Los hechos declarados de la regla cambian en consecuencia, y el manejador native deja de reclamar QT-01: daba la regla por buena siempre que existiera una carpeta `coverage/` o un `lcov.info`, fuera cual fuera la cifra, y ese aprobado impedía además que la medición llegara a la política, porque solo se delega un salto. QT-01 se salta ahora como `needs-runtime` hasta que se aporte una medición, como ya hacía QT-05 (GT-716 AC4). El esquema de entrada de `testing-pyramid` no exige ninguno de los campos de `testing`, de modo que un campo omitido no invalida la categoría.

## Evidencia y criterios de evaluación

- El colector se prueba en cada formato. Sus pruebas cubren:
  - la aritmética de capas, incluido un archivo que casa dos veces;
  - cada omisión;
  - el rechazo de un informe no reconocido (salida 3) y de uno ilegible (salida 1).
- El motor se prueba en los dos sentidos:
  - un veredicto que descansa solo en facetas aportadas lleva `premisesSupplied`, y uno que lee una faceta observada no;
  - la ejecución native acepta un veredicto de runtime solo con esa marca, y sigue aceptando sin ella los veredictos de hechos aportados y de sistema externo.
- La política de QT-01 se prueba con el nuevo hecho, incluida una cifra fraccionaria por debajo del umbral.

## Consecuencias, riesgos y compromisos

- **Positivo.** TPY-05, TPY-06 y QT-01 se pueden decidir en cualquier satélite cuyo CI escriba un informe de cobertura, a partir de la cifra que midió esa ejecución.
- **El satélite declara sus propias capas.** Un satélite puede declarar un glob estrecho y dejar fuera de una capa el código débil. Los globs se ven en la línea de órdenes y en el workflow de CI que la ejecuta, así que los revisores pueden verlos; nada queda escondido dentro del motor.
- **Solo cobertura de líneas.** La cobertura de ramas, cuando el informe la trae, no se usa. Una decisión posterior puede añadirla sin cambiar estas facetas.
- **Los satélites sin un CI que produzca cobertura** mantienen las tres reglas saltadas, y eso es veraz: nadie las midió.
- **La entrada de QT-01 cambia de sitio.** Un llamante que enviaba `coverage_percentage` a mano debe enviar `satellite.testing.businessLogicCoverage`. Ningún cliente publicado enviaba la clave antigua.

## Referencias

- [#860 — C-22: `validate` no tiene canal de hechos](https://github.com/beyondnetcode/evolith_arch/issues/860)
- [#882 — `evolith facts --forge github` (ADR-0132)](https://github.com/beyondnetcode/evolith_arch/pull/882)

## Decisiones y estándares relacionados

- [ADR-0018: Pirámide de Pruebas y Puertas de Calidad Automatizadas](./0018-testing-pyramid-quality-gates.es.md): el origen de TPY-05 y TPY-06.
- [ADR-0131: Una ejecución native delega en OPA las reglas de hechos aportados](./0131-native-runs-delegate-supplied-fact-rules-to-opa.es.md): se modifica aquí para los saltos `needs-runtime`.
- [ADR-0132: Los hechos del forge se recogen del lado del cliente](./0132-forge-facts-are-collected-client-side-and-supplied-as-evaluation-facts.es.md): el mismo colector, la misma regla de omisión.
- [ADR-0101: Evolith Core como Stateless Evaluation Engine](./0101-core-stateless-evaluation-engine.es.md): el Core recibe la medición; nunca ejecuta las pruebas.
