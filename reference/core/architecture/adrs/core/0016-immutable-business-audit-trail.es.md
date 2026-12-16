# ADR-0016: Pista de Auditoría de Negocio Inmutable y Rastreo de Cambios

## Estado
Accepted

<!-- implementation-status: none -->
> **Estado de implementación en este repositorio: ninguno.** Es un estándar publicado para los
> satélites; Evolith Core no mantiene un libro mayor de negocio propio.

## Fecha
2026-05-09

## Contexto
Las operaciones reguladas requieren una trazabilidad absoluta. Simplemente capturar el estado final de las entidades no es suficiente para propósitos forenses o de auditoría; debemos detectar con precisión *quién* cambió los datos, *cuándo*, desde *qué* vector de red, y registrando diferenciales exactos de los valores de *antes* y *después*.

## Decisión
Desplegar una **Estrategia de Auditoría Híbrida** equilibrando la lectura directa performante con el archivado histórico profundo:

1. **Capa de Metadatos (Nivel de Fila)**: Las entidades físicas heredan columnas de auditoría persistentes estándar: `created_at`, `created_by`, `updated_at`, `updated_by`, y un entero `version` para el rastreo de concurrencia.
2. **Capa de Libro Mayor (Deltas de Aplicación)**: Los manejadores de comandos de la aplicación generan eventos a nivel de aplicación que reenvían paquetes JSON estructurados con los valores antiguos/nuevos directamente hacia el conector de infraestructura de auditoría.
3. **Persistencia Permanente**: Escribir los registros finales resueltos del libro mayor hacia un objetivo de "solo adición" (append-only). Aplicar triggers de base de datos que sobrescriban directamente el motor físico de la BD para lanzar excepciones de bloqueo sobre cualquier usuario genérico SQL que intente acciones de `DELETE` o `UPDATE` contra los archivos de auditoría actuales.

## Consecuencias

### Positivas
- Beneficio dual: visibilidad local superrápida del último modificador, más capacidad absoluta de repetición legal desde el libro mayor de solo adición.
- Elimina el acoplamiento de triggers del proveedor al manejar la agregación de intenciones dentro del flujo de la aplicación.

### Negativas
- Se requiere rigor del desarrollador para asegurar que todas las operaciones de escritura se enganchen fielmente a los disparadores de despacho de auditoría.
- La huella de almacenamiento físico se expande linealmente indefinidamente a través de continuas adiciones; los archivados eventualmente requerirán políticas de rotación de ciclo de vida.

## Referencias
- [ADR-0031: Catálogo de Eventos de Dominio](../../adrs/core/0031-schema-per-context-domain-event-catalog.es.md)
- [ADR-0015: Arquitectura Dirigida por Eventos](../../adrs/core/0015-event-driven-architecture-intra-domain.es.md)





## Objetivo y Alcance

Backfill histórico: Abordar la tensión arquitectónica donde las operaciones reguladas requieren una trazabilidad absoluta, estableciendo un límite estándar.

## Opciones Consideradas

- **Seleccionada:** Pista de Auditoría de Negocio Inmutable y Rastreo de Cambios
- **Otras:** Desconocido (el registro histórico no enumera explícitamente alternativas rechazadas).

## Evidencias y Criterios de Evaluación

Desconocido (registro histórico; evaluado contra principios generales de arquitectura como mantenibilidad y confiabilidad).

## Enmienda Propuesta por ADR-0134 (2026-12-16)

> **Aún no es normativa.** [ADR-0134](./0134-multitenant-saas-security-baseline.es.md) está en
> Proposed. Hasta su ratificación, la decisión de arriba sigue vigente tal como está escrita; al
> ratificarse, las cláusulas siguientes la amplían. No se borra ni se reformula nada de lo anterior.

Las revisiones de seguridad del 2026-12-16 de tres satélites multitenant encontraron comandos de
administración (suspensión y cancelación de tenants, cambios de plan, registro de sistemas) que no
registran al actor; columnas de auditoría sobrescritas en cada cambio mientras se descarta el `reason`
de las acciones de ciclo de vida; el solo anexado impuesto solo por un interceptor del ORM, sin trigger
de base de datos; un endpoint que deja a cualquier usuario autenticado escribir eventos de auditoría
arbitrarios; y una consulta de auditoría que devuelve registros de otro tenant por id de actor. Esta
decisión se escribió para el dato de negocio y no nombra esos casos. La enmienda:

- **E-1 — Alcance.** Las acciones de administración y de seguridad entran en el alcance en los mismos
  términos que el dato de negocio: ciclo de vida del tenant, roles y permisos, configuración, ajustes
  del proveedor de identidad, registro de sistemas, cambio de tenant, restablecimiento de credenciales
  y denegaciones de autorización. (ASVS 5.0 V16; A09:2025; SOC 2 CC7.2; ISO/IEC 27001:2022 A.8.15)
- **E-2 — Contenido mínimo.** Cada evento DEBE registrar el sujeto que actúa, el cliente que actúa
  (`azp` o `client_id`), el tenant del actor, el tenant objetivo, la acción, el motivo cuando la
  acción lo admite, los valores antes y después, el id de correlación, la dirección del cliente y el
  instante. NO DEBE contener credenciales ni tokens
  ([ADR-0124](./0124-credential-secret-management-standard.es.md) §3).
- **E-3 — Inmutabilidad impuesta por la base de datos.** El punto 3 de arriba (triggers que bloquean
  `UPDATE` y `DELETE`) es obligatorio y no se satisface solo con guardas de aplicación, y la cuenta de
  ejecución de la aplicación NO DEBE tener permisos para alterar ni borrar registros de auditoría.
- **E-4 — Quién lee y quién escribe.** La lectura de registros de auditoría DEBE acotarse al tenant del
  llamador como cualquier dato de tenant (ADR-0134 I-2); la lectura entre tenants es un permiso de
  operador y se audita a su vez. La escritura de registros de auditoría está reservada al sistema: una
  API que acepte eventos de auditoría de clientes DEBE restringirlos a clientes de sistema autenticados
  y a una lista blanca de tipos de evento.

## Decisiones y Estándares Relacionados

- [ADR-0031: Catálogo de Eventos de Dominio](../../adrs/core/0031-schema-per-context-domain-event-catalog.es.md)
- [ADR-0015: Arquitectura Dirigida por Eventos](../../adrs/core/0015-event-driven-architecture-intra-domain.es.md)
- [ADR-0134: Línea base de seguridad para productos SaaS multitenant](./0134-multitenant-saas-security-baseline.es.md) — enmienda propuesta arriba

---
[Volver al Índice](./README.es.md)

> **Agent Signature:** Architect Agent
