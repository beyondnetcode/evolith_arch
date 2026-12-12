> **Navegación Bilingüe:** [See English Version](./0130-maturity-evidence-renewed-from-green-runs.md)

# ADR-0130: La evidencia de madurez en ejecución se renueva desde corridas verdes, y su antigüedad bloquea promociones, no cada PR

## Estado

Accepted — 2026-12-12. En vigor.

<!-- implementation-status: .harness/scripts/ci/09-reconcile-maturity.mjs, .github/workflows/docs.yml, .github/workflows/maturity-evidence-reobserve.yml, .github/scripts/reobserve-maturity-evidence.mjs -->
> **Estado de implementación en este repositorio: completa** (2026-12-12). `09-reconcile-maturity.mjs`
> acepta `--stale-evidence=warn` / `EVOLITH_STALE_EVIDENCE=warn`; `docs.yml` lo activa solo en pull
> requests hacia `develop` y en push o dispatch sobre `develop`; `.github/workflows/maturity-evidence-reobserve.yml`
> con `.github/scripts/reobserve-maturity-evidence.mjs` renueva la evidencia desde corridas exitosas.

## Fecha

2026-12-12

## Contexto y problema

`reference/core/control-center/maturity-reports/maturity-evidence.json` registra cuatro chequeos en
ejecución (`cli-baseline`, `coverage`, `documentation`, `release`). Cada uno vale 30 días
(`EVIDENCE_MAX_AGE_DAYS`); pasado ese plazo, `09-reconcile-maturity.mjs --check` lo rechaza y
**`Validate documentation`, check obligatorio en `develop` y `main` con `enforce_admins` activo, queda
en rojo en todos los pull requests**, toquen lo que toquen.

La ventana es deliberada y se mantiene: la evidencia que caduca se vuelve a tomar, nunca se estira
(GT-711). Lo que falló fue todo lo demás:

- La renovación era manual. GT-711 anunció el vencimiento con una semana de margen en un issue
  (#808), y aun así nadie la re-observó: las entradas del 2026-09-19 vencieron el 2026-10-20 y todos
  los PRs quedaron bloqueados hasta el 2026-12-12 (siete semanas), incluidos PRs de dependencias que
  corregían vulnerabilidades críticas.
- El bloqueo caía sobre quien no correspondía. Un PR a `develop` que nunca tocó la evidencia no podía
  mergearse, cuando la evidencia importa para lo que se promueve a `main` y se publica.
- El bloqueo era circular: la evidencia `documentation` se observa desde una corrida verde de
  `Documentation Validation`, que no puede estar verde mientras la evidencia que revisa esté vencida.

## Objetivo y alcance

Conservar intactas la ventana de 30 días y la regla de "re-tomar, nunca estirar", y además:

1. que el calendario por sí solo no bloquee el trabajo de integración en `develop`;
2. que la regla de antigüedad siga siendo plenamente vinculante donde protege algo: `main` y las
   promociones a `main`;
3. que la renovación sea rutinaria y mecánica, desde corridas que cualquiera puede abrir.

Fuera de alcance: el contenido de los cuatro chequeos, la duración de la ventana y lo que cada uno
observa.

## Opciones consideradas

1. **Dejarlo como está (renovación manual, estricto en todas partes).** Ya falló dos veces y el costo
   lo paga cada PR del repositorio.
2. **Alargar la ventana (por ejemplo, 90 días).** Mueve la fecha en vez de re-tomar la evidencia; es
   justo lo que GT-711 descarta.
3. **Quitar la regla de antigüedad del check obligatorio.** La evidencia se pudriría en silencio y las
   promociones a `main` saldrían con observaciones que nadie volvió a tomar.
4. **Elegida: la antigüedad es advertencia en `develop` y error en `main`; la renovación se
   automatiza desde corridas verdes.**

## Decisión y justificación

- `09-reconcile-maturity.mjs` acepta `--stale-evidence=warn` (o `EVOLITH_STALE_EVIDENCE=warn`). En
  ese modo **solo** la regla de antigüedad pasa a advertencia, impresa en el log con el día en que
  venció. Una entrada mal formada, con fecha futura, sin fuente, con commit desconocido o con un
  BLOCKED sin gap sigue siendo error. Sin la bandera el script es estricto, como antes.
- `docs.yml` usa `warn` en `pull_request` hacia `develop` y en `push` o `workflow_dispatch` sobre `develop` (el dispatch de re-observación debe poder salir verde con la evidencia vencida), y `error` en todo
  lo demás, en particular en los PRs de promoción a `main` y en los push a `main`. La evidencia vencida
  nunca puede llegar a `main`.
- `maturity-evidence-reobserve.yml` corre a diario. Cuando algún chequeo está dentro de la banda de
  aviso de 7 días (o ya la pasó), `reobserve-maturity-evidence.mjs` busca una corrida **exitosa** de
  cada workflow observador en `develop`, de 7 días como máximo. Si falta alguna, lanza ese workflow en
  `develop` (el pipeline de release sin `release_tag`, que no publica nada) y se detiene. Con las
  cuatro en verde reescribe cada entrada desde la corrida: `observedAt` = fecha de la corrida,
  `commit` = su SHA, `source` = su URL, `summary` = sus jobs y, para cobertura, las cifras que imprime
  el job Unit Tests. Luego regenera la reconciliación, comprueba que `--check` pasa en modo estricto y
  abre un PR a `develop`. Lo mergea una persona.
- Como `Documentation Validation` en `develop` corre ahora en modo `warn`, puede estar verde aunque la
  evidencia esté vencida, y eso rompe la circularidad del chequeo `documentation`.

Una corrida en rojo nunca se elige, así que nunca se registra como PASS; el issue de GT-711 sigue
abierto hasta que se arregle lo que está en rojo.

## Evidencia y criterios de evaluación

- `node --test .harness/scripts/reconcile-maturity.test.mjs`: incluye el caso de ADR-0130; solo un
  `warn` explícito relaja la regla de antigüedad, y sin bandera, con `error` o con cualquier otro valor
  el modo es estricto.
- `node --test .github/scripts/reobserve-maturity-evidence.test.mjs`: nunca se elige una corrida en
  rojo, en curso o de más de 7 días; las cifras de cobertura se leen del log o la corrida se rechaza;
  el pipeline de release solo se lanza sin tag de release. Ambas suites corren en `docs.yml`.
- `node .harness/scripts/ci/09-reconcile-maturity.mjs --check` falla con evidencia vencida;
  `--check --stale-evidence=warn` pasa con una advertencia por chequeo vencido.

## Consecuencias, riesgos y compromisos

- **`develop` puede llevar evidencia vencida durante un tiempo.** Se acepta: se anuncia en cada log de
  docs y en el issue de GT-711, se renueva sola y no puede promoverse a `main`.
- **Un PR abierto con `GITHUB_TOKEN` no dispara sus propios workflows.** El workflow usa el secreto
  `MATURITY_BOT_TOKEN` si existe (token fine-grained con contents, pull-requests y actions sobre este
  repositorio); sin él el PR se abre igual y un mantenedor vuelve a correr sus checks.
- **Los resúmenes automáticos son más escuetos que los escritos a mano.** Solo dicen lo que muestra la
  corrida; cualquiera puede abrir el `source` para verificarlo.
- El paso de `dispatch` gasta minutos de CI cuando `develop` lleva una semana sin movimiento. Acotado:
  como mucho tres corridas por renovación.

## Referencias

- GT-711: la ventana de evidencia de madurez se anuncia, no se descubre (`maturity-evidence-freshness.yml`).
- Issue #808: el aviso de vencimiento que nadie atendió durante siete semanas.
- Commits `3e5aac80` y `2ee3f9a0`: el procedimiento manual de re-observación que este ADR automatiza.

## Decisiones y estándares relacionados

- `.harness/scripts/ci/09-reconcile-maturity.mjs`: `EVIDENCE_MAX_AGE_DAYS` (30) y
  `EVIDENCE_WARN_DAYS` (7) no cambian.

---
[Volver al índice](./README.es.md)

> **Firma del agente:** Architect Agent
