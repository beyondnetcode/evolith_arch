> **Navegación Bilingüe:** [View English version](./0135-postgresql-standard-relational-engine-for-dotnet.md)

# ADR-0135: PostgreSQL es el motor relacional estándar también para los servicios .NET

## Estado

Proposed — 2026-12-17. No es vinculante hasta su ratificación. El propietario del repositorio fijó la
dirección el 2026-12-17 (el motor relacional estándar de la suite BeyondNetCode es PostgreSQL); este
texto aún no ha sido ratificado. Propone una enmienda al §3.1 del
[ADR-0051](./0051-enterprise-database-engine-strategy.es.md), registrada allí como una sección fechada
y no normativa. Hasta la ratificación, el ADR-0051 rige exactamente como está escrito.

## Fecha

2026-12-17

## Contexto y Problema

El §3.1 del [ADR-0051](./0051-enterprise-database-engine-strategy.es.md) hace de Microsoft SQL Server
el motor relacional obligatorio para todo servicio .NET nuevo, "salvo que se otorgue una exención
técnica específica". El §3.2 fija PostgreSQL v16+ como motor relacional para Node.js, y el §3.3 fija
MongoDB como motor documental para Node.js. La justificación del §3.1 es la afinidad con el runtime:
integración con EF Core, soporte del fabricante y herramientas de SQL Server.

La suite ha dejado de seguir el §3.1. Todos los satélites .NET que han tenido que elegir motor para una
carga SaaS multitenant desde que se aceptó el ADR-0051 han elegido PostgreSQL, cada uno mediante una
exención local:

| Satélite | Motor | Registro local | Motivo registrado |
|---|---|---|---|
| `satelite_nfs` | PostgreSQL 17 | ADR-0003, *PostgreSQL 17 para NFS: exención local del ADR-0051 del Core*, Accepted 2026-12-12 | Row-Level Security y `FOR UPDATE SKIP LOCKED` |
| `satelite_ums` | PostgreSQL (EF Core, Npgsql 10.0.2) | decisión local del satélite | proveedor de identidad y maestro de tenants ([ADR-0129](./0129-ums-is-the-tenant-master.es.md)) |
| `satelite_ssm` | PostgreSQL 17 (EF Core, Npgsql 10.0.2) | ADR-SSM-001, Accepted 2026-12-17: `ssm-api` migrado desde SQL Server | concurrencia optimista con `xmin`, `timestamptz`, colación `"C"`, violaciones de unicidad por SQLSTATE `23505` |
| `satelite_mdm` | SQL Server (`mdm-api`) | no la necesita: cumple el §3.1 del ADR-0051 | — |

Tres de los cuatro satélites .NET corren ya sobre el motor que el §3.1 excluye, y el cuarto es la
excepción. Una exención que es la regla no es una exención: es un estándar que nadie escribió. Las
consecuencias ya se ven:

- **Dos motores relacionales para una sola suite.** El propio ADR-0051 lista el coste como consecuencia
  negativa: DevOps soporta tres motores y la organización necesita T-SQL y PL/pgSQL. Una suite SaaS
  cuyos servicios comparten tenants, copias de seguridad, observabilidad y guardias no gana nada con
  esa diversidad.
- **Licencias.** Las ediciones de pago de SQL Server se licencian por núcleo (o por servidor más
  licencias de acceso de cliente), y la edición gratuita Express limita el tamaño de la base de datos.
  PostgreSQL no tiene coste de licencia a ningún tamaño, lo que importa en una suite que planea
  escalar por tenant.
- **Aislamiento de tenants.** El [ADR-0010](./0010-multi-tenancy-architecture-strategy.es.md) hace de
  una salvaguarda a nivel de motor (Capa 2) un SHOULD. La Row-Level Security de PostgreSQL es
  declarativa por tabla y política; es el motivo que `satelite_nfs` registró para su exención.
- **Cada exención repite el mismo análisis** en un satélite distinto, con un conjunto distinto de
  convenciones, porque el Core no da guía para .NET sobre PostgreSQL.

El propietario decidió el 2026-12-17 que el motor estándar de la suite es PostgreSQL. Este ADR
convierte esa dirección en una enmienda revisable del ADR-0051.

## Objetivo y Alcance

Decidir:

- a qué motor relacional apuntan los servicios .NET nuevos;
- qué ocurre con los servicios .NET existentes sobre SQL Server;
- qué ocurre con las exenciones locales ya otorgadas;
- qué convenciones del Core deben decir algo sobre .NET en PostgreSQL.

Dentro del alcance: el §3.1 del ADR-0051 y el seguimiento que obliga en los artefactos específicos de
.NET de este corpus.

Fuera del alcance:

- El §3.2 (PostgreSQL para Node.js) y el §3.3 (MongoDB para Node.js), que no cambian.
- Almacenes analíticos, cachés y almacenes vectoriales (el
  [ADR-0112](./0112-rag-embedding-and-vector-store-platform.es.md) ya corre sobre PostgreSQL con
  pgvector).
- El patrón de acceso a datos dentro de los servicios .NET: EF Core primero y Dapper por excepción,
  según decide el [dotnet/ADR-0071](../dotnet/0071-dotnet-data-access-orm-strategy.es.md).
- El plan de migración de cada satélite. Cada satélite es dueño de su plan.

## Opciones Consideradas

1. **Mantener el §3.1 del ADR-0051 y seguir otorgando exenciones.** Ningún cambio en el corpus.
   Rechazada: la exención es ya el caso común, cada satélite vuelve a derivar las mismas convenciones
   y la suite paga dos motores relacionales.
2. **PostgreSQL como motor relacional estándar para todo runtime, SQL Server permitido por exención**
   (invierte el §3.1). Un solo motor para la suite; la vía de exención sigue existiendo para un
   servicio con una dependencia real de SQL Server (un producto de fabricante, una integración que lo
   exige).
3. **Libre elección de motor por servicio.** Rechazada: multiplica el coste operativo que el ADR-0051
   ya cuenta como negativo y elimina las plantillas, convenciones y habilidades de DBA compartidas que
   un estándar aporta.
4. **Solo PostgreSQL, SQL Server prohibido sin más.** Rechazada: dejaría servicios existentes como
   `mdm-api` en incumplimiento de un día para otro, sin transición, y cerraría la puerta a una
   restricción legítima de un fabricante.

## Decisión y Justificación

**Opción 2.** Con la ratificación, el §3.1 del ADR-0051 queda como sigue; el §3.2 y el §3.3 no
cambian.

### §3.1 enmendado — Runtime .NET / C# (relacional)

- **Motor estándar: PostgreSQL**, versión 16 o posterior; **PostgreSQL 17 es la versión recomendada**
  para servicios nuevos. El mínimo se mueve con la ventana de soporte de la comunidad: una versión
  mayor fuera de soporte no es un objetivo válido.
- **Acceso:** EF Core mediante el proveedor Npgsql, bajo los patrones del dotnet/ADR-0071.
- **Restricción:** todo servicio .NET nuevo MUST apuntar a PostgreSQL. Apuntar a SQL Server requiere
  una exención registrada como ADR en el satélite, que indique la dependencia concreta que lo exige.
- **Justificación:** un solo motor relacional para toda la suite, sea cual sea el runtime; sin
  licencias por núcleo; Row-Level Security declarativa para la salvaguarda del ADR-0010; y la
  evidencia de que tres de cuatro satélites .NET ya lo eligieron.

### Servicios existentes sobre SQL Server (cláusula de transición)

Un servicio .NET que corra sobre SQL Server cuando se ratifique este ADR no queda en incumplimiento por
él:

- MAY seguir en SQL Server hasta su migración;
- su satélite MUST registrar la migración como gap en su propio registro de gaps, con criticidad y
  objetivo, dentro de una release desde la ratificación;
- MUST NOT añadir nuevas funcionalidades específicas de SQL Server (procedimientos almacenados T-SQL,
  seguridad basada en `SESSION_CONTEXT`, tablas temporales, semántica de `rowversion` más allá de lo
  que EF Core abstrae) que ensanchen la migración;
- la migración SHOULD ocurrir antes de que el servicio reciba tenants de producción, o en su siguiente
  refactorización mayor, lo que llegue primero.

`mdm-api`, en `satelite_mdm`, es el servicio conocido en esta situación.

### Exenciones locales

Las exenciones locales ya otorgadas — ADR-0003 de `satelite_nfs`, ADR-SSM-001 de `satelite_ssm` y la
decisión equivalente de `satelite_ums` — quedan redundantes con la ratificación. Cada satélite SHOULD
marcar su exención como reemplazada por este ADR. Su contenido técnico (versiones, concurrencia,
decisiones de tiempo y colación) sigue siendo válido como detalle de implementación del satélite.

### Convenciones de portabilidad para .NET sobre PostgreSQL

Un servicio que migra desde SQL Server se encuentra siempre con los mismos conceptos no portables. Los
dos satélites migrados los resolvieron igual, y este ADR lo registra como valor por defecto:

| Concepto | SQL Server | Valor por defecto en PostgreSQL |
|---|---|---|
| Instante con desfase | `datetimeoffset` | `timestamptz`; los valores se guardan en UTC y el desfase no se conserva |
| Token de concurrencia optimista | `rowversion` | la columna de sistema `xmin`, mapeada como token de concurrencia de EF Core |
| Sensibilidad a mayúsculas y acentos en comparaciones | colación por defecto insensible a mayúsculas | colación determinista (`"C"` para claves y códigos); la búsqueda insensible a mayúsculas es explícita (colación ICU no determinista o `citext`), nunca implícita |
| Detección de violación de unicidad | números de error 2601 / 2627 | SQLSTATE `23505`, leído mediante el tipo de excepción del proveedor |
| Salvaguarda de tenant (Capa 2 del ADR-0010) | RLS con `SESSION_CONTEXT` | políticas RLS sobre una variable de sesión que el interceptor de conexión fija por petición |

### Nomenclatura (pregunta abierta para el ADR-0054)

El §3.3 del [ADR-0054](./0054-database-design-normalization-standards.es.md) da PascalCase para
".NET / SQL Server" y snake_case para "Node.js / Postgres / Mongo". El caso .NET sobre PostgreSQL no
está cubierto, y el §5.5 del [ADR-0056](./0056-enterprise-naming-design-conventions.es.md) ya pide
snake_case para todo SQL.

**Regla provisional propuesta:** los servicios .NET sobre PostgreSQL mantienen el valor por defecto de
EF Core — identificadores PascalCase entre comillas —, como ya hacen `satelite_ums` y `satelite_ssm`,
para que migrar un servicio no obligue además a renombrar su esquema. **Abierto:** si los servicios
.NET deben converger a snake_case (mediante un plugin de convención de nombres) para alinearse con el
§5.5 del ADR-0056 y con la pista Node.js. El Board debe resolverlo al ratificar; en cualquier caso, el
§3.3 del ADR-0054 se enmienda entonces para nombrar explícitamente el caso .NET sobre PostgreSQL.

### Seguimiento tras la ratificación

Estos artefactos describen la persistencia .NET en términos de SQL Server y deben revisarse en el
cambio que ratifique este ADR, o en un seguimiento registrado:

- [dotnet/ADR-0060](../dotnet/0060-dotnet-multi-tenancy-dual-layer-strategy.es.md) — su Capa 2 está
  escrita para `SESSION_CONTEXT` de SQL Server; necesita la variante RLS de PostgreSQL como valor por
  defecto.
- [dotnet/ADR-0062](../dotnet/0062-dotnet-immutable-audit-trail.es.md) — sus triggers de inmutabilidad
  están escritos para SQL Server.
- `reference/core/architecture/blueprints/authoritative-tech-stack-dotnet.md` — lista "EF Core (via SQL
  Server)" como ORM relacional y Npgsql como alternativa.
- `reference/core/foundations/common-rules/api-dotnet/api-dotnet-standard.md` — nombra SQL Server como
  proveedor relacional empresarial por defecto.
- §5.2 del ADR-0051 — las plantillas corporativas de `docker-compose` y los manifiestos de Kubernetes
  mantienen una imagen de SQL Server solo para los servicios en transición.

## Evidencia y Criterios de Evaluación

Criterios: (1) un solo motor relacional para la suite salvo que una dependencia obligue a otra cosa;
(2) ningún servicio queda en incumplimiento sin transición; (3) la decisión coincide con lo que los
satélites ya hacen; (4) el aislamiento de tenants conserva una salvaguarda a nivel de motor; (5) el
coste no crece con el número de tenants por licencias.

| Criterio | Opción 1 (mantener) | Opción 2 (elegida) | Opción 3 (libre) | Opción 4 (prohibir) |
|---|---|---|---|---|
| Un solo motor | No | Sí, con exenciones | No | Sí |
| Transición para servicios existentes | n/a | Sí (cláusula de transición) | n/a | No |
| Coincide con la práctica | No (3 de 4 exentos) | Sí | En parte | Sí |
| Salvaguarda de tenant a nivel de motor | Sí | Sí | Varía | Sí |
| Sin licencias por núcleo | No | Sí | Varía | Sí |

Evidencia:

- ADR-0003 de `satelite_nfs` (Accepted 2026-12-12) — PostgreSQL 17 elegido por RLS y
  `FOR UPDATE SKIP LOCKED`.
- ADR-SSM-001 de `satelite_ssm` (Accepted 2026-12-17) — `ssm-api` migrado de SQL Server a
  PostgreSQL 17 con EF Core y Npgsql 10.0.2; las convenciones de portabilidad anteriores son las que
  aplicó.
- `satelite_ums` — corre sobre PostgreSQL mediante Npgsql 10.0.2.
- `satelite_mdm` — `mdm-api` sobre SQL Server, el único servicio .NET de la suite en ese motor.

## Consecuencias, Riesgos y Compromisos

**Positivas.**

- Un solo motor relacional para la suite SaaS: un conjunto de plantillas, copias de seguridad,
  monitorización, runbooks y habilidades de DBA. Las consecuencias negativas que lista el ADR-0051
  (tres motores, DBA políglota) se reducen a dos motores (PostgreSQL y MongoDB) y un dialecto SQL.
- Sin coste de licencia por núcleo ni límites de edición a medida que la suite escala por tenant.
- Row-Level Security declarativa como salvaguarda de Capa 2 del ADR-0010, igual en .NET y en Node.js.
- Desaparecen las exenciones locales y, con ellas, el análisis duplicado.

**Negativas y aceptadas.**

- `mdm-api` y cualquier otro servicio en transición cargan con una migración: esquema, datos, tokens
  de concurrencia, tipos de tiempo, consultas sensibles a la colación y toda funcionalidad específica
  de SQL Server que use.
- Los desarrolladores .NET pierden las herramientas de SQL Server (SSMS, Profiler, Extended Events) y
  trabajan con los equivalentes de PostgreSQL (`pg_stat_statements`, `EXPLAIN (ANALYZE, BUFFERS)`,
  `auto_explain`).
- Se deja de lado la justificación del §3.1 del ADR-0051 — el emparejamiento de "ecosistema natural"
  entre .NET y SQL Server —. El proveedor Npgsql de EF Core se mantiene fuera de Microsoft, por lo que
  una release del proveedor puede ir por detrás de una release de EF Core.
- Las plantillas corporativas de `docker-compose` y los manifiestos de Kubernetes deben hacer de
  PostgreSQL la base de datos .NET por defecto y mantener SQL Server solo mientras un servicio en
  transición lo necesite.

**Riesgos.**

1. **Cambios silenciosos de comportamiento en la migración.** Comparaciones insensibles a mayúsculas
   que pasan a ser sensibles y valores `datetimeoffset` que pierden su desfase cambian resultados sin
   fallar. Mitigación: la tabla de portabilidad anterior y las pruebas de integración contra una
   instancia real de PostgreSQL que ya exige el [ADR-0053](./0053-integration-e2e-testing-strategy.es.md).
2. **La cláusula de transición se vuelve permanente.** Mitigación: el gap que cada satélite debe
   registrar y la prohibición de nuevas funcionalidades específicas de SQL Server.
3. **La nomenclatura diverge** si la pregunta abierta queda sin resolver. Mitigación: es condición de
   ratificación.

**Disparador de revisión.** Fin del soporte de la comunidad para la versión mínima de PostgreSQL; un
cambio incompatible en la política de soporte del proveedor Npgsql de EF Core; o una solicitud de
exención a SQL Server en un segundo satélite, lo que indicaría que la decisión es errónea para una
clase de servicios.

## Referencias

- Política de versiones y ventana de soporte de PostgreSQL — https://www.postgresql.org/support/versioning/
- Políticas de seguridad de filas de PostgreSQL — https://www.postgresql.org/docs/current/ddl-rowsecurity.html
- Códigos de error de PostgreSQL (SQLSTATE `23505`) — https://www.postgresql.org/docs/current/errcodes-appendix.html
- Soporte de colaciones de PostgreSQL — https://www.postgresql.org/docs/current/collation.html
- Proveedor Npgsql de Entity Framework Core — https://www.npgsql.org/efcore/
- Proveedor Npgsql de EF Core, tokens de concurrencia — https://www.npgsql.org/efcore/modeling/concurrency.html
- Ediciones y licencias de SQL Server — https://www.microsoft.com/sql-server/sql-server-2022-pricing

## Decisiones y Estándares Relacionados

- [ADR-0051](./0051-enterprise-database-engine-strategy.es.md) — enmendado (§3.1); el §3.2 y el §3.3 no cambian.
- [ADR-0010](./0010-multi-tenancy-architecture-strategy.es.md) — multitenancy; la RLS de PostgreSQL sirve a su Capa 2.
- [ADR-0053](./0053-integration-e2e-testing-strategy.es.md) — pruebas de integración contra motores reales; la red de seguridad de la migración.
- [ADR-0054](./0054-database-design-normalization-standards.es.md) — tabla de nomenclatura; pregunta abierta anterior.
- [ADR-0056](./0056-enterprise-naming-design-conventions.es.md) — nomenclatura SQL (§5.5); insumo para la pregunta abierta.
- [ADR-0112](./0112-rag-embedding-and-vector-store-platform.es.md) — ya sobre PostgreSQL (pgvector).
- [ADR-0129](./0129-ums-is-the-tenant-master.es.md) — el maestro de tenants, ya sobre PostgreSQL.
- [ADR-0134](./0134-multitenant-saas-security-baseline.es.md) — línea base de seguridad de la suite; su invariante de aislamiento I-2 se beneficia de la RLS a nivel de motor.
- [dotnet/ADR-0060](../dotnet/0060-dotnet-multi-tenancy-dual-layer-strategy.es.md) — a revisar con la ratificación.
- [dotnet/ADR-0062](../dotnet/0062-dotnet-immutable-audit-trail.es.md) — a revisar con la ratificación.
- [dotnet/ADR-0071](../dotnet/0071-dotnet-data-access-orm-strategy.es.md) — patrones de acceso a datos; sin cambios.

---
[Volver al Índice](./README.es.md)

> **Agent Signature:** Winston (Principal Architect)
