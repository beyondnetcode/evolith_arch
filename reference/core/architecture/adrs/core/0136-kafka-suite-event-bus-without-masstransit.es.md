> **Navegación Bilingüe:** [View English version](./0136-kafka-suite-event-bus-without-masstransit.md)

# ADR-0136: Kafka es el bus de eventos de la suite; los productos .NET retiran MassTransit

## Estado

Proposed — 2026-12-17. No es vinculante hasta su ratificación. El dueño del repositorio fijó la
dirección el 2026-12-17 (la suite BeyondNetCode usará Kafka como bus de servicios, y mantener
MassTransit está en duda); este texto aún no ha sido ratificado. Al ratificarse reemplaza a los
[ADR-0077](./0077-masstransit-v9-commercial-pivot.es.md),
[ADR-0108](./0108-masstransit-owned-message-topology.es.md) y
[ADR-0110](./0110-masstransit-v8-apache-license-pin.es.md), y enmienda el §3 del
[ADR-0028](./0028-self-hosted-hybrid-infrastructure-on-premise.es.md) y la plataforma de broker del
[ADR-0107](./0107-single-cluster-kubernetes-deployment-topology.es.md). Hasta la ratificación, esos
ADR siguen vigentes tal como están escritos.

## Fecha

2026-12-17

## Contexto y problema

La mensajería entre productos de la suite descansa en tres decisiones tomadas para RabbitMQ y
MassTransit:

- El [ADR-0028](./0028-self-hosted-hybrid-infrastructure-on-premise.es.md) §3 nombra a RabbitMQ
  como bus, y el [ADR-0107](./0107-single-cluster-kubernetes-deployment-topology.es.md) lo opera
  como clúster HA compartido en `evolith-messaging`.
- El [ADR-0108](./0108-masstransit-owned-message-topology.es.md) hace a MassTransit dueño de la
  topología de mensajes (exchanges, colas, colas `_error`), y el
  [ADR-0129](./0129-ums-is-the-tenant-master.es.md) se apoya en su enrutamiento por URN: el nombre
  del tipo .NET de un contrato *es* el acuerdo entre productor y consumidor.
- Los [ADR-0077](./0077-masstransit-v9-commercial-pivot.es.md) y
  [ADR-0110](./0110-masstransit-v8-apache-license-pin.es.md) fijan la suite en MassTransit v8,
  porque la v9 es comercial y no puede sublicenciarse a quienes adoptan la suite. El ADR-0110
  programa su propia reevaluación **antes del 2026-12-31**, y su punto de control del 2026-10-01 ya
  pasó.

Tres fuerzas confluyen ahora:

1. **El bus cambia.** El dueño decidió que el bus de servicios de la suite es Kafka. La suite aún no
   está desplegada (el despliegue de UMS está aplazado explícitamente a la fase de despliegue), así
   que no hay que migrar ningún broker de producción.
2. **MassTransit no trata a Kafka como transporte.** En MassTransit v8, Kafka es un *Rider*
   (paquete `MassTransit.Kafka`), listado aparte de los transportes; un rider corre junto a un
   transporte de bus, no lo reemplaza. Mantener MassTransit para Kafka significa, entonces, mantener
   un segundo sustrato de mensajería (en memoria o RabbitMQ) además del framework, sobre una versión
   mayor cuya línea de código abierto el proyecto ya no desarrolla (la v9 y siguientes son
   comerciales).
3. **La frontera ya es delgada.** El ADR-0110 §4 confinó MassTransit a la raíz de composición de
   cada producto y a sus definiciones de consumidor. En UMS, el producto de referencia,
   `using MassTransit` aparece en 9 archivos de `Evolith.Ums.Infrastructure` y en 5 archivos de
   prueba, y en ningún archivo de Domain ni de Application. El reemplazo es un cambio de
   infraestructura acotado, justo para lo que el ADR-0110 preparó el terreno.

El problema: qué contrato de bus adopta la suite y qué reemplaza lo que MassTransit hacía por
nosotros (topología, outbox transaccional, reintentos y mensajes envenenados, identidad de
contrato), sin inventar un segundo framework.

## Objetivo y alcance

**Objetivo.** Un único bus de eventos para la suite (Kafka), una única forma de usarlo desde los
productos .NET y un reemplazo explícito para cada responsabilidad de MassTransit, de modo que
retirarlo no pierda ninguna garantía de entrega.

**Dentro del alcance.**

- Integración asíncrona entre productos: eventos de integración, proyecciones de datos maestros
  (ADR-0106, ADR-0129), flujos de auditoría y de notificación que salen de un producto.
- La biblioteca cliente y el puerto con que los productos .NET producen y consumen.
- Identidad de contrato, nombres de tópicos, particionado, semántica de entrega, mensajes
  envenenados y outbox transaccional del lado productor.
- La retirada de MassTransit de los productos .NET y su verificación mecánica.

**Fuera del alcance.**

- Eventos de dominio dentro del proceso (bus en proceso del ADR-0015, dotnet/ADR-0061): sin cambios.
- La distribución de Kafka y el operador de Kubernetes, y la opción de un servicio gestionado: se
  deciden con la fase de despliegue (pregunta abierta 1). Este ADR fija el contrato, no la
  plataforma.
- Satélites Node.js: el ADR-0015 ya lista un adaptador de Kafka; su elección de cliente es una
  decisión de plataforma aparte. Las reglas de tópicos, sobre y particionado de abajo también les
  aplican.
- Petición/respuesta síncrona entre productos: se queda en HTTP/gRPC (ADR-0032). Kafka no se usa
  como transporte de petición/respuesta.

## Opciones consideradas

1. **Statu quo: MassTransit v8 sobre RabbitMQ.** Contradice la dirección del dueño (Kafka) y
   mantiene un framework cuya línea de código abierto no tiene futuro de desarrollo. Rechazada.
2. **MassTransit v8 con el Kafka Rider.** Kafka pasa a ser un rider junto a un transporte de bus que
   tiene que seguir existiendo (en memoria o RabbitMQ): dos sustratos, el framework y el mismo
   horizonte de la v8 que la opción 1. El enrutamiento de contratos seguiría siendo propio de
   MassTransit. Rechazada.
3. **MassTransit v9 (comercial) con Kafka.** El mismo modelo de rider, más una licencia comercial
   que no puede sublicenciarse a quienes adoptan la suite, la razón de ser del ADR-0110. Rechazada.
4. **Kafka mediante Confluent.Kafka detrás de un puerto delgado propio de cada producto**
   (adoptada). El cliente .NET oficial (Apache-2.0, construido sobre librdkafka) queda envuelto por
   un puerto productor/consumidor pequeño en la capa de Infrastructure de cada producto; el outbox,
   los reintentos y los mensajes envenenados pasan a ser código explícito y propio.
5. **Otro framework de mensajería .NET sobre Kafka.** No se evaluó a fondo: con un único broker, una
   segunda capa de abstracción no añade portabilidad que el puerto delgado no dé ya, y recrea el
   riesgo de dependencia de terceros que motivó los ADR-0077 y ADR-0110. Puede revisarse si las
   piezas escritas a mano (relé del outbox, política de reintentos) crecen más allá de un componente
   pequeño y probado.

## Decisión y justificación

**Opción 4.** Al ratificarse:

### D1 — Kafka es el bus de eventos de la suite

Kafka es el broker de la integración asíncrona entre productos. Reemplaza a RabbitMQ como el bus que
nombra el ADR-0028 §3 (Kafka es de código abierto y autoalojable, así que el principio de
autoalojamiento del ADR-0028 se mantiene) y como la plataforma de broker compartida del ADR-0107.

### D2 — Los productos .NET retiran MassTransit

- Los productos .NET usan **Confluent.Kafka** (Apache-2.0) como único cliente de Kafka.
- Cada producto expone un puerto delgado en su capa de Infrastructure: un productor que solo usa el
  relé del outbox y un anfitrión de consumidores que despacha a manejadores de aplicación. Las capas
  de Domain y Application nunca referencian tipos de Kafka ni de Confluent (la frontera del
  ADR-0110 §4, que se conserva).
- Se retiran los paquetes de MassTransit. Cuando un producto termina de migrar, su gestión central
  de paquetes (ADR-0110 §3, ya implantada en UMS) prohíbe los paquetes `MassTransit*`, verificado por
  una prueba, igual que hoy se verifica la fijación en la v8.

### D3 — Identidad de contrato, tópicos y particionado

- **Sobre: CloudEvents 1.0, modo binario sobre cabeceras de Kafka.** El atributo `type` del evento
  es la identidad del contrato y reemplaza la URN de MassTransit en la que se apoya el ADR-0129;
  `source` nombra al producto productor; `id` es el identificador del mensaje del outbox (clave de
  idempotencia); un atributo de extensión `tenantid` lleva el tenant. La cabecera W3C `traceparent`
  propaga la traza (ADR-0046).
- **Los tópicos pertenecen al productor**, uno por flujo de contrato, con el nombre
  `evolith.<productor>.<flujo>.v<mayor>` (por ejemplo `evolith.ums.tenant.v1`). Los tópicos se
  declaran en código o configuración del productor y los crea la plataforma, nunca los clientes por
  autocreación (`allow.auto.create.topics=false`). Los grupos de consumidores se llaman
  `<producto-consumidor>.<propósito>` (por ejemplo `mms.tenant-projection`), sucesores de los
  nombres de endpoint fijados del ADR-0108.
- **La clave de partición es el identificador del tenant.** El tenant es el segmentador principal de
  la suite: el orden por tenant es lo que necesitan las proyecciones (el upsert versionado del
  ADR-0129), y mantiene juntos los eventos de un mismo tenant. Un flujo cuyos eventos no llevan
  tenant usa el identificador de su agregado.
- **Compatibilidad.** Dentro de una versión mayor los cambios son solo aditivos; un cambio
  incompatible publica en un tópico nuevo `.v<mayor+1>`, y ambas versiones conviven hasta que los
  consumidores migran.

### D4 — Semántica de entrega

- **Al menos una vez, de extremo a extremo.** Los productores activan la idempotencia
  (`enable.idempotence=true`, `acks=all`).
- **Los productores publican solo a través del outbox transaccional** (ADR-0033): la fila del evento
  se escribe en la misma transacción de base de datos que el cambio de estado, y un relé la produce
  a Kafka. Esto reemplaza el outbox de Entity Framework de MassTransit (`AddEntityFrameworkOutbox` /
  `UseBusOutbox`).
- **Los consumidores confirman offsets solo tras procesar con éxito** (`enable.auto.commit=false`) y
  son idempotentes: o bien una tabla de mensajes procesados con clave en el `id` de CloudEvents, o
  bien un upsert versionado como en el ADR-0129 (T-059).
- **El orden solo se garantiza dentro de una partición**, es decir, por tenant.

### D5 — Reintentos y mensajes envenenados

- Reintentos acotados en proceso, con espera creciente, para fallos transitorios. Después, el
  mensaje va a un tópico de mensajes muertos `<tópico>.<grupo-consumidor>.dlq` con el motivo del
  fallo en cabeceras, y el consumidor sigue adelante. Esto reemplaza las colas `<cola>_error` de
  MassTransit (ADR-0108).
- Las alertas se disparan por **retraso del consumidor** (lag) por grupo y por **crecimiento del
  tópico de mensajes muertos**. El runbook de reproceso reinyecta un tópico de mensajes muertos en el
  tópico de origen solo para ese grupo.

### D6 — Operación y pruebas

- Las sondas de disponibilidad nunca dependen del broker (se conserva del ADR-0108): una caída del
  broker degrada la frescura, no la corrección, porque el outbox retiene lo que el productor
  confirmó.
- Las pruebas de integración corren contra un Kafka real mediante Testcontainers (ADR-0053); las
  pruebas unitarias usan una implementación en proceso del puerto, que reemplaza el transporte en
  memoria de MassTransit.

### Migración

- No existe aún un broker de producción, así que cada producto migra en un único cambio: relé del
  outbox hacia Kafka, consumidores al anfitrión de consumidores, paquetes de MassTransit retirados y
  prueba de guarda añadida. Sin un bus doble de larga duración.
- Orden: los productores antes que sus consumidores, empezando por el flujo maestro de tenants (UMS,
  ADR-0129) y siguiendo con sus consumidores.
- Cada producto inventaría primero su uso de MassTransit (UMS: 9 archivos de Infrastructure y 5 de
  prueba al 2026-12-17). El resto de la suite (MMS, Tracker, MDM, SSM) se inventaría en su propio
  repositorio.

### Preguntas abiertas (se deciden en la ratificación o en la fase de despliegue)

1. Distribución de Kafka y operador de Kubernetes, y si un servicio gestionado es aceptable en
   algunos entornos (tensión con el ADR-0028).
2. Serialización de los datos del evento (JSON con JSON Schema, Avro o Protobuf) y si un registro de
   esquemas forma parte de la plataforma.
3. Retención por clase de tópico (flujos de proyección frente a flujos de auditoría), incluido si
   los flujos de proyección se compactan por clave.
4. Si los share groups de Kafka (KIP-932, listos para producción en Kafka 4.2) reemplazan el patrón
   de mensajes muertos para consumidores de tipo cola de trabajo.

## Evidencia y criterios de evaluación

| Criterio | Opción 1 MT v8 + RabbitMQ | Opción 2 MT v8 + Kafka Rider | Opción 3 MT v9 + Kafka | **Opción 4 Confluent.Kafka + puerto** |
| :--- | :--- | :--- | :--- | :--- |
| Coincide con la decisión de bus del dueño (Kafka) | No | Sí | Sí | **Sí** |
| Sustratos que operar | 1 (RabbitMQ) | 2 (Kafka + transporte de bus) | 2 | **1 (Kafka)** |
| Licencia apta para traspasar a quienes adoptan | Sí (v8 Apache-2.0) | Sí (v8) | No (comercial) | **Sí (Apache-2.0)** |
| Futuro de desarrollo de la dependencia | v8 congelada | v8 congelada | Comercial | **Cliente oficial, activo** |
| Identidad de contrato independiente de los nombres de tipo .NET | No | No | No | **Sí (`type` de CloudEvents)** |
| Tamaño del cambio en UMS | Ninguno | Medio | Medio | **Acotado: solo Infrastructure** |

Evidencia:

- MassTransit v8 lista Kafka bajo *Riders*, separado de sus transportes (README de MassTransit v8.5,
  paquete `MassTransit.Kafka`).
- MassTransit v9 es comercial; las versiones anteriores siguen bajo una licencia permisiva (anuncio
  de MassTransit v9; ficha en NuGet de MassTransit 9.x).
- `confluentinc/confluent-kafka-dotnet` es Apache-2.0; última versión v2.16.0 del 2026-10-07 (API de
  GitHub, consultada el 2026-12-17).
- Apache Kafka 4.0 (2025-03-18) es la primera versión sin ZooKeeper; la línea 4.x es solo KRaft.
- Inventario de UMS (2026-12-17): `using MassTransit` en 9 archivos de Infrastructure y 5 de prueba;
  transportes `UsingRabbitMq` y `UsingInMemory`; outbox de Entity Framework sobre dos DbContext.

## Consecuencias, riesgos y compromisos

**Positivas.**

- Un único broker para la suite y ninguna cuestión de licencia de framework para quienes la
  adoptan.
- La identidad de contrato pasa a ser neutral respecto del lenguaje (`type` de CloudEvents), así que
  productores y consumidores Node.js y .NET comparten un único modelo de contratos.
- El orden y el particionado por tenant siguen al segmentador principal de la suite.
- Las garantías de entrega que MassTransit daba de forma implícita (outbox, reintentos, colas de
  error) pasan a ser código explícito y probado que cada equipo puede leer.

**Negativas y aceptadas.**

- La suite escribe y mantiene lo que MassTransit proveía: el relé del outbox, el anfitrión de
  consumidores, la política de reintentos y mensajes muertos, y el doble de prueba en proceso. Se
  acepta porque los componentes son pequeños y el puerto los mantiene en un solo lugar por producto.
- Sin sagas ni petición/respuesta sobre el bus. Los procesos largos se modelan con estado explícito
  (el outbox más los manejadores), y la petición/respuesta se queda en HTTP/gRPC.
- Kafka es más pesado de operar que RabbitMQ en un despliegue pequeño. Se mitiga con la pregunta
  abierta 1.

**Riesgos.**

- **Un relé del outbox escrito a mano que pierda o duplique eventos.** Se mitiga con semántica de al
  menos una vez y consumidores idempotentes, y con pruebas de integración contra Kafka y base de
  datos reales.
- **Una clave de partición equivocada rompe el orden.** Se mitiga haciendo del identificador del
  tenant la clave por defecto y probando el orden por tenant en los consumidores de proyección.
- **Deriva de migración: un producto en MassTransit y otro en Kafka.** Se mitiga con el orden de
  migración de arriba y con la guarda de paquetes.

## Vigilancia tecnológica

- **Apache Kafka.** Proyecto Apache maduro y ampliamente adoptado. La línea 4.x eliminó ZooKeeper
  (solo KRaft) y añadió semántica de colas (KIP-932). Vigencia: largo plazo; el riesgo es la
  complejidad operativa, no el abandono.
- **Confluent.Kafka (.NET).** El cliente oficial de Confluent, Apache-2.0, construido sobre
  librdkafka, con versiones regulares (v2.16.0 en octubre de 2026). Vigencia: largo plazo mientras
  Confluent mantenga librdkafka.
- **MassTransit.** La línea de código abierto (v8, Apache-2.0) está en mantenimiento; el desarrollo
  nuevo ocurre en la v9 comercial. Este ADR retira la dependencia en lugar de seguirla.

## Fuentes vigentes

Consultadas el 2026-12-17:

- Anuncio de Apache Kafka 4.0.0 (2025-03-18) — https://kafka.apache.org/blog/2025/03/18/apache-kafka-4.0.0-release-announcement/
- Notas de actualización de Apache Kafka 4.3 (solo KRaft) — https://kafka.apache.org/43/getting-started/upgrade/
- Repositorio y versiones de confluent-kafka-dotnet (Apache-2.0, v2.16.0) — https://github.com/confluentinc/confluent-kafka-dotnet
- Confluent.Kafka en NuGet — https://www.nuget.org/packages/Confluent.Kafka
- Anuncio de MassTransit v9 — https://masstransit.io/introduction/v9-announcement
- MassTransit 9.x en NuGet (aviso de licencia comercial) — https://www.nuget.org/packages/masstransit
- Paquetes de MassTransit v8.5 (Kafka listado como Rider) — https://github.com/masstransit/masstransit/blob/v8.5.10/README.md

**Disparador de revisión.** Un cambio de licencia en Confluent.Kafka o librdkafka; el fin de soporte
de la versión mayor de Kafka en uso; o que el relé del outbox o el anfitrión de consumidores crezca
más allá de un componente pequeño (entonces se reevalúa la opción 5).

## Referencias

- Especificación CloudEvents 1.0 — https://github.com/cloudevents/spec
- Enlace del protocolo Kafka para CloudEvents — https://github.com/cloudevents/spec/blob/main/cloudevents/bindings/kafka-protocol-binding.md
- KIP-932: Queues for Kafka — https://cwiki.apache.org/confluence/display/KAFKA/KIP-932%3A+Queues+for+Kafka
- W3C Trace Context — https://www.w3.org/TR/trace-context/

## Decisiones y estándares relacionados

- [ADR-0077](./0077-masstransit-v9-commercial-pivot.es.md) — reemplazado al ratificarse.
- [ADR-0108](./0108-masstransit-owned-message-topology.es.md) — reemplazado al ratificarse; su regla
  de disponibilidad (nunca depender del broker) se conserva en D6.
- [ADR-0110](./0110-masstransit-v8-apache-license-pin.es.md) — reemplazado al ratificarse; su
  frontera delgada (§4) y la gestión central de paquetes (§3) se conservan en D2.
- [ADR-0028](./0028-self-hosted-hybrid-infrastructure-on-premise.es.md) — §3 enmendado (bus: Kafka).
- [ADR-0107](./0107-single-cluster-kubernetes-deployment-topology.es.md) — plataforma de broker
  compartida enmendada (Kafka); los detalles de plataforma siguen la pregunta abierta 1.
- [ADR-0129](./0129-ums-is-the-tenant-master.es.md) — su enrutamiento por URN se reemplaza por el
  `type` de CloudEvents; su upsert versionado es el modelo de idempotencia de los consumidores.
- [ADR-0106](./0106-master-tenant-context-projections.es.md) — flujo de proyección, ahora sobre
  tópicos de Kafka.
- [ADR-0033](./0033-transactional-outbox-pattern.es.md) — obligatorio para los productores (D4).
- [ADR-0036](./0036-message-bus-delivery-strategy-fifo-dlq.es.md) — estrategia FIFO y de mensajes
  muertos, realizada como orden por partición y tópicos de mensajes muertos (D4, D5).
- [ADR-0015](./0015-event-driven-architecture-intra-domain.es.md) — eventos en proceso sin cambios.
- [ADR-0046](./0046-unified-observability-tracecontext.es.md) — propagación de trazas por cabeceras.
- [ADR-0053](./0053-integration-e2e-testing-strategy.es.md) — pruebas de integración contra un
  broker real.
- [ADR-0010](./0010-multi-tenancy-architecture-strategy.es.md) — el tenant como clave de partición.

---
[Volver al Índice](./README.es.md)

> **Firma del Agente:** Winston (Arquitecto Principal)
