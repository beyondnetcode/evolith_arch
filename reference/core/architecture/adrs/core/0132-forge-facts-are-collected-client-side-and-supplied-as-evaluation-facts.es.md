> **Navegación bilingüe:** [View English version](./0132-forge-facts-are-collected-client-side-and-supplied-as-evaluation-facts.md)

# ADR-0132: Los hechos del forge se recogen del lado del cliente y se aportan como hechos de evaluación

## Estado

Accepted — 2026-12-14, ratificado por el propietario del repositorio. En vigor.

<!-- implementation-status: src/sdk/cli/src/commands/facts/facts.command.ts, src/sdk/cli/src/commands/facts/forge-facts.ts, src/sdk/cli/src/commands/facts/forge-client.ts, src/sdk/cli/src/commands/facts/workflow-facts.ts, src/packages/core-domain/src/application/validators/evaluators/opa-evaluator.ts -->

> **Estado de implementación en este repositorio: completa** (2026-12-14). `evolith facts --forge github` (`FactsCommand`) recoge `satellite.git` y `satellite.ci` mediante `GitHubForgeClient`; `collectForgeFacts` deriva cada faceta y omite la que no puede establecer; `OpaEvaluator` juzga campo a campo una faceta aportada.

## Fecha

2026-12-14

## Contexto y problema

Siete reglas bloqueantes del [ADR-0050](./0050-gitflow-branching-strategy.es.md) —GIT-01, GIT-02, GIT-03, GIT-04, GIT-06, GIT-09 y GIT-10— y las cuatro reglas de puertas de CI CICD-01..04 juzgan el estado del host Git (el *forge*): la protección de ramas, cómo se revisaron y fusionaron los pull requests y qué etiquetas existen. Ningún listado de directorios las responde, así que ambos motores las clasifican `needs-external-system` y todo satélite las arrastra como saltos permanentes. En unimar-xms son 7 de sus 63 bloqueantes saltadas (Evolith 1.7.0, con hechos de CI aportados).

El [ADR-0131](./0131-native-runs-delegate-supplied-fact-rules-to-opa.es.md) dio a estas reglas una forma de decidirse: cuando la ejecución trae `facts.satellite`, OPA decide lo que native saltó. Falta una forma fiable de **producir** `satellite.git` y `satellite.ci`. Los hechos escritos a mano son afirmaciones, no evidencia: a un satélite que escribe `prHasMinimumReview: true` en un archivo se le cree.

El [ADR-0101](./0101-core-stateless-evaluation-engine.es.md) y el [ADR-0080](./0080-remote-repository-reference-contract.es.md) prohíben el atajo evidente: el Core nunca recibe una credencial del repositorio ni obtiene su propio contexto. Una consulta al forge necesita un token, así que no puede ejecutarse dentro del Core.

## Objetivo y alcance

Decidir dónde se recogen los hechos del forge, de qué fuente y cómo se representa un hecho que no se puede establecer. Dentro del alcance: GitHub como primer forge, las facetas de `satellite.git` que lee `gitflow-branching.rego` y las de `satellite.ci` que lee `cicd-quality-gates.rego`. Fuera: otros forges (el recolector es una interfaz; GitLab y Azure DevOps son adaptadores posteriores), los hechos de cobertura (otro adaptador) y cambiar la semántica de cualquier regla.

## Opciones consideradas

1. **Archivo de hechos escrito a mano.** Ya es posible con `validate --facts` (1.7.0). Sin código, pero los hechos son afirmaciones sin procedencia.
2. **El Core consulta el forge.** Viola el ADR-0101 y el ADR-0080: una credencial cruzaría al Core.
3. **Un recolector del lado del cliente en la CLI** (`evolith facts --forge github`) que consulta el forge con el token del llamante y escribe un documento `EvaluationFacts`, que después consume `validate --facts`. El Core sigue sin estado; los hechos son derivados, inspeccionables y reproducibles para la misma ventana.
4. **Un recolector dentro de `validate`** (`validate --collect-facts github`). La misma derivación que la opción 3, pero los hechos nunca se ven por separado y la evaluación gana una dependencia de red.

## Decisión y justificación

**Opción 3.** La CLI incluye un recolector de hechos del forge, fuera del Core, invocado como `evolith facts --forge github`:

- **Token.** Se lee de `GH_TOKEN` o `GITHUB_TOKEN` y solo se usa para la API de lectura del forge. Nunca se escribe en la salida ni se pasa al Core.
- **Ventana.** Los últimos *N* pull requests fusionados en las bases de larga vida y los últimos *N* commits de la rama por omisión (`--window`, 30 por omisión). La ventana se imprime, así que el mismo comando sobre la misma historia da los mismos hechos.
- **Derivación, no valor por omisión.** Cada faceta se deriva del ADR-0050 tal como está escrito: nombres de rama (§Branch Naming), aprobaciones (una para `develop`, dos para `qa`, `uat`, `main`, `release/*` y `hotfix/*`, sin contar nunca al autor), cambios solo por PR en ramas protegidas, etiquetas de release semver y caminos de hotfix y promoción. No se inventa ninguna excepción: un pull request de un bot se juzga como cualquier otro, porque el ADR-0050 no concede ninguna. Tres lecturas quedan fijadas: los tipos de rama son los cinco que lista GIT-01 (`feature`, `bugfix`, `hotfix`, `release`, `chore`); GIT-04 juzga los tags de las **releases publicadas**, no todo tag (un `nightly` o un `v1` móvil no es una release); y el camino de un hotfix solo se establece cuando la ventana muestra **ambas** fusiones, a `main` y a `develop`: un solo lado es desconocido, así que la faceta se omite.
- **Lo desconocido se omite.** Una faceta que el recolector no puede establecer (error de la API, falta de permiso, ausencia de evidencia en la ventana para una faceta que la necesita) se **omite**; nunca se escribe como `true` ni `false`. El ADR-0131 mantiene entonces la regla saltada como `supplied-facet-absent`. Un hecho recogido es evidencia; uno adivinado sería un veredicto que nadie emitió. Por la misma razón, una faceta que aporta quien llama se juzga **campo a campo**: el evaluador salta una regla cuyo propio campo (`satellite.git.releaseTagInvalid`) falta aunque su faceta (`satellite.git`) esté presente, y el esquema de entrada de `gitflow-branching` no exige ninguno de los campos, para que una omisión no invalide la categoría.
- **Facetas de CI**, de los propios workflows del satélite (CodeQL, auditoría de dependencias, detección de secretos) y de la protección de rama del forge (`gatesRequiredBeforeMerge`).
- **Salida.** Un documento `EvaluationFacts` válido (comprobado con el mismo parser que `validate --facts`), para que recogida y evaluación sigan siendo dos pasos inspeccionables.

Se descarta la opción 4 porque oculta los hechos y ata la evaluación a la red; la opción 1 sigue disponible para los forges sin adaptador.

## Evidencia y criterios de evaluación

- Ejecutado en unimar-xms con un token de lectura (medido el 2026-12-14, ventana 30), el recolector estableció diez facetas y omitió dos con su motivo (ningún pull request `hotfix/*`, ninguna release publicada). GIT-01/02/03/09/10 pasaron de saltadas a decididas, cada veredicto trazable a los pull requests o commits que lo producen; GIT-04 y GIT-06 siguieron saltadas como `supplied-facet-absent`, que es lo que pide la ausencia de evidencia.
- Ninguna credencial aparece en la salida, en los logs ni en la entrada del Core.
- Una faceta cuya llamada a la API falla no aparece en la salida y su regla sigue saltada.
- El recolector se prueba contra un forge falso para cada faceta, con ambos valores y el caso omitido.

## Consecuencias, riesgos y compromisos

- **Positivo.** Las reglas del forge se pueden decidir en cualquier satélite que pueda leer su propio forge, con hechos que llevan su derivación en lugar de una afirmación.
- **Límites de tasa y latencia.** Hasta unas 2·*N* llamadas a la API por ejecución; *N* está acotado y es configurable.
- **Sensibilidad a la ventana.** Un veredicto describe la ventana, no toda la historia. Un equipo que cambió su práctica se juzga por su práctica reciente, que es la intención de las reglas.
- **Repositorios privados en planes gratuitos** no pueden tener protección de rama, así que `gatesRequiredBeforeMerge` y `directPushToProtectedBranch` describen con verdad la falta de protección; el recolector no lo suaviza.
- **Un forge primero.** Los satélites en otros forges conservan la opción 1 hasta que exista su adaptador.

## Referencias

- [#860 — C-22: `validate` no tiene canal de hechos](https://github.com/beyondnetcode/evolith_arch/issues/860)
- [#874 — release 1.7.0: `validate --facts`, `--manifest` y ADR-0131](https://github.com/beyondnetcode/evolith_arch/pull/874)

## Decisiones y estándares relacionados

- [ADR-0050: Estandarización de la estrategia de ramas Gitflow](./0050-gitflow-branching-strategy.es.md) — la fuente de cada derivación.
- [ADR-0101: Core como motor de evaluación sin estado](./0101-core-stateless-evaluation-engine.es.md) — el Core sigue recibiendo sus hechos; nunca los obtiene.
- [ADR-0080: Contrato de referencia de repositorio remoto](./0080-remote-repository-reference-contract.es.md) — las credenciales nunca cruzan al Core.
- [ADR-0131: Una ejecución native delega en OPA las reglas de hechos aportados](./0131-native-runs-delegate-supplied-fact-rules-to-opa.es.md) — cómo los hechos recogidos se convierten en veredictos, y por qué una faceta ausente sigue saltada.
