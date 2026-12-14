> **Navegación bilingüe:** [View English version](./0131-native-runs-delegate-supplied-fact-rules-to-opa.md)

# ADR-0131: Una ejecución native delega en el motor OPA las reglas que no puede decidir sin hechos aportados

## Estado

Accepted — 2026-12-14, ratificado por el propietario del repositorio. En vigor. Modifica la cláusula «un motor por ejecución» del [ADR-0041](./0041-dual-engine-policy-evaluation.es.md).

<!-- implementation-status: src/packages/core-domain/src/application/validators/evaluators/supplied-facts-fallback.evaluator.ts, src/packages/core-domain/src/application/validators/ruleset-validator.service.ts, src/packages/core-domain/src/application/validators/evaluators/opa-evaluator.ts -->
> **Estado de implementación en este repositorio: completa** (2026-12-14). `SuppliedFactsFallbackEvaluator`
> envuelve la estrategia native en `RulesetValidatorService`; `OpaEvaluator` marca los resultados que
> no son veredictos (`notAVerdict`); el informe lista `opaDecidedRuleIds`.

## Fecha

2026-12-14

## Contexto y problema

El [ADR-0041](./0041-dual-engine-policy-evaluation.es.md) entrega dos motores y deja que quien llama elija uno por ejecución con `--engine <native|opa>`. Los dos no cubren el mismo terreno. Medido en un satélite (unimar-xms) con la CLI 1.6.1, el motor native decide 87 reglas y el motor OPA 23.

Una familia de reglas lee hechos que ningún listado de directorios puede producir: protección de ramas, configuración de las puertas de CI, multitenencia, cobertura publicada por otro sistema. Desde [GT-694](../../../control-center/gaps/gap-reference-catalog.es.md#gt-694) quien llama puede aportarlos como `facts.satellite`, y desde [#870](https://github.com/beyondnetcode/evolith_arch/pull/870) los transportan `validate --facts` y la entrada `facts-path` de la Action. Pero solo el motor OPA lee ese canal: el motor native clasifica estas reglas como `needs-supplied-facts` o `needs-external-system` y las salta, aporte lo que aporte quien llama.

Así que un satélite que aporta hechos tiene que elegir:

- seguir en `native`, conservar 87 reglas decididas y que se ignoren sus hechos; o
- pasar a `--engine opa`, que se lean los hechos, y perder la mayor parte de lo decidido.

Aportar más información encoge el veredicto. En unimar-xms, con `opa`, un archivo de hechos que declara `satellite.ci` hace que CICD-01..04 pasen de saltadas a decididas (de 23 a 27 evaluadas), mientras que el mismo archivo con `native` no cambia nada.

## Objetivo y alcance

- Una ejecución que aporta hechos nunca debe decidir menos reglas que la misma ejecución sin ellos.
- Una ejecución que **no** aporta hechos debe producir exactamente el veredicto que produce hoy.
- `--engine opa` conserva su significado.
- Fuera de alcance: adaptadores que obtengan los hechos de un host Git o de un servicio de cobertura (los hechos los sigue aportando quien llama), y trasladar la lógica Rego a manejadores native.

## Opciones consideradas

1. **Statu quo: decir a los satélites que usen `--engine opa`.** Sin cambios. Rechazada: cambia unas 60 reglas decididas por cuatro, que es justo el encogimiento que este ADR quiere eliminar.
2. **Los manejadores native leen `facts.satellite`.** Cada regla recibe un gemelo en TypeScript de su política Rego. Es coherente con la regla de paridad del ADR-0041, pero son unos 27 manejadores de código nuevo que duplican lógica ya publicada en Rego, y las lecturas native y OPA de los mismos hechos podrían divergir. Se mantiene como dirección a largo plazo para las reglas que lo justifiquen, no como respuesta ahora.
3. **Un `--engine hybrid` explícito.** La combinación de abajo, tras un tercer valor de motor. Rechazada como opción por omisión: aportar hechos ya es la decisión explícita de quien llama, y un tercer valor se propaga por cada superficie que informa o interpreta `engine` (CLI, MCP, REST, la Action, los controles de paridad).
4. **Ejecución native con respaldo OPA para las reglas de hechos aportados (elegida).** Se describe abajo.

## Decisión y justificación

Con el motor native, cuando el contexto de evaluación trae `facts.satellite`:

1. El motor native evalúa todas las reglas aplicables, como hoy.
2. Cada regla que el motor native saltó con evaluabilidad `needs-supplied-facts` o `needs-external-system` se vuelve a evaluar con el motor OPA sobre el mismo contexto.
3. Si OPA **decide** la regla (`pass` o `fail`), ese resultado sustituye al salto native y queda marcado como decidido por OPA. Si OPA no la decide (sin política en el bundle, faceta ausente, error del motor, o un `passed` que el bundle no pudo confirmar porque no se le preguntó qué reglas declara), se mantiene el resultado native.
4. Ninguna otra regla se toca: una regla que el motor native decidió nunca la vuelve a juzgar OPA.

Cuando el contexto no trae `facts.satellite`, el paso 2 no se ejecuta y el veredicto no cambia ni un byte. `--engine opa` no cambia.

El informe mantiene `engine: native`, porque la ejecución la produjo el motor native, y añade la lista de ids de reglas que decidió OPA, para que quien lo lea sepa qué veredicto vino de qué motor (la transparencia que exige [#628](https://github.com/beyondnetcode/evolith_arch/issues/628)).

Gana porque es la única opción que cumple los tres objetivos con código que ya existe: las políticas OPA de estas reglas se publican hoy, y la combinación es una estrategia compuesta por las dos existentes detrás de `IRuleEvaluatorStrategy`, el punto de extensión que creó el ADR-0041.

## Evidencia y criterios de evaluación

Criterios: lo decidido nunca encoge al añadir hechos; ningún cambio sin hechos; ningún valor de motor nuevo en ninguna superficie; ninguna lógica de política duplicada.

| Opción | Nunca encoge | Igual sin hechos | Sin valor nuevo en superficies | Sin lógica duplicada |
|---|---|---|---|---|
| 1. Statu quo | No | Sí | Sí | Sí |
| 2. Manejadores native | Sí | Sí | Sí | No |
| 3. `--engine hybrid` | Sí | Sí | No | Sí |
| 4. Native + respaldo OPA | Sí | Sí | Sí | Sí |

Evidencia: las mediciones de unimar-xms de arriba (CLI 1.6.1 y la compilación con `--facts` de #870), y #860, que registra el dilema.

## Consecuencias, riesgos y compromisos

**Positivas.** Aportar hechos solo añade reglas decididas. Los satélites conservan el motor native y su cobertura. Las familias CICD, GIT, MTN y de cobertura pasan a poder decidirse en CI en cuanto un satélite aporta los hechos.

**Negativas.** Una ejecución usa ahora dos motores, así que un mismo veredicto mezcla dos implementaciones; la marca por regla y la lista de ids son la mitigación. Una ejecución con hechos carga el bundle OPA, lo que cuesta un tiempo que una ejecución solo native no gasta.

**Riesgo.** Una política OPA y un manejador native podrían discrepar en una regla que ambos deciden. Esta decisión no crea ese riesgo (el resultado native siempre gana donde existe) y los controles de paridad entre motores lo siguen midiendo.

## Referencias

- [#860 — C-22: `validate` no tiene canal de hechos](https://github.com/beyondnetcode/evolith_arch/issues/860)
- [#870 — `validate --facts` y la entrada `facts-path` de la Action](https://github.com/beyondnetcode/evolith_arch/pull/870)
- [#871 — `validate --manifest` lee su archivo](https://github.com/beyondnetcode/evolith_arch/pull/871)

## Decisiones y estándares relacionados

- [ADR-0041: Evaluación de políticas con motor dual](./0041-dual-engine-policy-evaluation.es.md) — modificado: una ejecución puede usar los dos motores en el caso de arriba; la regla de paridad no cambia.
- [ADR-0101: Motor de evaluación del Core sin estado](./0101-core-stateless-evaluation-engine.es.md) — los hechos se siguen recibiendo de quien llama, nunca se obtienen.
