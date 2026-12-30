> **Navegación Bilingüe:** [View English version](./0137-shell-libraries-direct-use-in-dotnet-services.md)

# ADR-0137: Los servicios .NET usan las librerías Shell directamente

## Estado

Accepted — 2026-12-30. El dueño del repositorio fijó este estándar de desarrollo el 2026-12-30;
fusionar este documento ratifica su texto. Convierte en opción por defecto lo que el
[ADR-0071](./0071-domain-layer-base-class-inheritance-strategy.es.md) solo permitía.

Enmendado el 2026-12-30 con D7 (validación del dominio), que también fijó el dueño del repositorio; fusionar
la enmienda ratifica su texto.

## Fecha

2026-12-30

<!-- implementation-status: none -->
> **Estado de implementación en este repositorio: ninguno.** Estándar publicado para los satélites .NET;
> Evolith Core no tiene código .NET. Se aplicó primero en el satélite `ssm-api` (sus decisiones D-084 a D-086).

## Contexto y problema

Los paquetes `BeyondNetCode.Shell.*` existen para que todos los servicios .NET resuelvan igual las mismas
necesidades. El ADR-0071 dice que los satélites *pueden* heredar de ellos y el
[ADR-0072 (.NET)](../dotnet/0072-dotnet-aop-cross-cutting-concern-strategy.es.md) fija el modelo de aspectos,
pero ninguna regla obliga a preferirlos. En la práctica, los servicios y los agentes que los escriben han
vuelto a crear lo que una Shell ya ofrece: una raíz de agregado propia sobre la de la Shell, una interfaz de
persistencia en el dominio, un selector de estrategia hecho a mano y los mismos objetos de valor de correo,
actor y país en varios servicios.

## Objetivo y alcance

**Objetivo.** Una sola forma de construir las partes comunes de un servicio .NET, que personas y agentes
sigan sin que haya que recordárselo cada vez.

**Dentro del alcance.** Código de dominio, aplicación, infraestructura y composición de los servicios .NET de
la suite.

**Fuera del alcance.** Los servicios Node.js; el diseño interno de los paquetes Shell; y las fechas de
migración de los servicios existentes, que planifica cada satélite.

## Opciones consideradas

1. **Dejarlo opcional (statu quo).** Cada servicio sigue decidiendo. Rechazada: produjo la duplicación
   descrita.
2. **Permitir una clase base o fachada local sobre cada Shell.** Aísla a los servicios de los cambios de la
   Shell, pero cada uno acaba con su variante y la Shell deja de ser el modelo común. Rechazada.
3. **Usar las Shell directamente y dejar el código propio para lo que no cubren** (adoptada).

## Decisión y justificación

**Opción 3.** El código compartido solo compensa su acoplamiento cuando los servicios lo comparten de verdad.

### D1 — Usar la Shell que cubre la necesidad

| Necesidad | Paquete | Uso |
|---|---|---|
| Agregados, entidades, eventos de dominio, reglas | `Shell.Ddd` | Heredar directamente de `AggregateRoot<T, TProps>`; cambiar el estado con `SetProps` y `DomainEvents.RaiseEvent` |
| Objetos de valor comunes | `Shell.Ddd.ValueObjects` | Usarlos, o derivar de ellos para poner los códigos de error del servicio |
| Trazas, reintentos y otros aspectos por método | `Shell.Aop.*` | Atributos de aspecto en los manejadores |
| Elegir una implementación por clave o condición | `Shell.Factory` | `AbstractFactorySetupSource` e `IFactory` |
| Arranque del servicio | `Shell.Bootstrapper` | Bloques `IBootstrapper` que ejecuta `CompositeBootstrapper` |

### D2 — Sin envoltorios

Un servicio no pone una clase base, interfaz o fachada propia entre su código y un tipo de la Shell.
Implementar un punto de extensión que la Shell define (un logger para los aspectos, una fuente de la fábrica)
es uso directo, no un envoltorio.

### D3 — La persistencia queda fuera del dominio

Un agregado no declara ninguna interfaz de persistencia. Puede exponer `MarkAsPersisted()`; su repositorio
entrega ese método a la unidad de trabajo, que lo llama después de confirmar. Hay un repositorio por agregado
y la unidad de trabajo es una clase aparte. Un puerto que cubre un solo contexto cohesionado puede agrupar sus
agregados.

### D4 — Los objetos de valor comunes van en la Shell

Un objeto de valor va en `Shell.Ddd.ValueObjects` cuando su regla es la misma para cualquier aplicación
(correo, país ISO, moneda ISO, actor, identificador tipado). Se queda en el servicio cuando su regla es de ese
producto (un código de plan, un código de sistema). El tipo de la Shell trae un código de error neutro por
defecto; el servicio deriva de él para conservar los códigos de su contrato. El segundo servicio que necesita el
mismo objeto de valor lo promueve (R-20) en lugar de copiarlo.

### D5 — Cuando una Shell no sirve

Si a una Shell le falta algo o tiene un defecto, la corrección va en la Shell. Hasta que se publique, el
servicio puede mantener el sustituto local más pequeño posible, siempre que registre un gap con el motivo y la
condición para quitarlo. Lo mismo vale cuando usar la Shell tal cual rompería otra regla, como escribir datos
personales en los registros.

### D6 — Qué hacen los agentes

Antes de escribir una clase base, un objeto de valor, un selector de estrategia, un aspecto o código de arranque
en un servicio .NET, el agente consulta la tabla de D1 y la versión publicada del paquete. Usa la Shell o dice por
qué no puede, y registra el gap. Una revisión informa del incumplimiento como hallazgo. La regla R-31 de las
[reglas globales](../../../../../.harness/rules/global-rules.es.md) lleva esta obligación a todos los agentes.

### D7 — La validación vive en objetos de valor y validadores

- **Un dato.** Un dato con regla es un objeto de valor, y su regla es un `AbstractRuleValidator` que el objeto de
  valor registra en `AddValidators`. Un objeto de valor puede agrupar varios datos cuando se condicionan entre sí,
  como un estado y sus fechas.
- **Varios datos.** Una regla que cruza los datos de un agregado es un `AbstractRuleValidator` de ese agregado,
  registrado en su `AddValidators`.
- **El agregado pregunta, no comprueba.** Una fábrica o un cambio construye el agregado y lee `IsValid()` y
  `BrokenRules`. Ningún método comprueba los datos uno a uno ni reúne los errores en una lista.
- **Un cambio se comprueba antes de aplicarlo**, sobre una instancia nueva con las Props propuestas; así, un cambio
  rechazado deja el agregado como estaba.
- **La capa de aplicación reutiliza la regla.** Un validador de peticiones (FluentValidation) construye el mismo
  objeto de valor y pasa sus códigos de error; no vuelve a escribir la regla.

Fuera de este apartado: las guardas contra errores de programación (`ArgumentNullException`), las transiciones de
estado, que decide el agregado, y las reglas que necesitan datos ajenos al agregado, que comprueba el caso de uso.

La regla R-32 de las [reglas globales](../../../../../.harness/rules/global-rules.es.md) lleva esta obligación a
todos los agentes.

## Consecuencias

**Positivas.** Los servicios comparten un modelo; una corrección en una Shell llega a todos; las revisiones
tienen un criterio claro.

**Negativas.** Los servicios dependen de la publicación de las Shell: un defecto en una afecta a todos, y un
servicio puede tener que esperar una versión. El dominio mantiene la dependencia transitiva de MediatR que aceptó
el ADR-0071, y su restricción sigue vigente: el código de dominio no llama a MediatR.

## Verificación

Ejecutar en el servicio. Cada resultado necesita un motivo según D5 o una corrección.

```bash
# Private bases over the Shell aggregate root (expected: no output)
grep -rnE "abstract class \w+.*: *AggregateRoot<" --include='*.cs' .

# Persistence interfaces declared in the domain, repositories aside (expected: no output)
grep -rnE "interface I(Persist|Trackable|Savable)\w*" --include='*.cs' .

# Hand-collected errors in the domain project (D7; expected: no output)
grep -rnE "(errors|problems|failures)\.Add(Range)?\(" --include='*.cs' <domain-project>
```

La regla de conformidad generada desde este ADR es solo documental: ninguno de los dos motores de reglas evalúa
hoy código fuente .NET.

## Límites conocidos

Comprobados el 2026-12-30:

- El `RaiseEvent` de `Shell.Ddd` 1.0.0 siempre lanza una excepción. Hay que usar la 1.2.0 o posterior, que además
  trae en `Shell.Ddd.ValueObjects` los objetos de valor comunes que nombra D4.
- En `Shell.Ddd` 1.2.0, `Entity.Validate()` conserva las reglas rotas de una pasada anterior, así que un agregado que
  falló una vez sigue inválido. Comprobar el cambio sobre una instancia nueva (D7) lo evita.
- El repositorio `Shell.Message` aún no tiene código, así que la mensajería sigue el
  [ADR-0136](./0136-kafka-suite-event-bus-without-masstransit.es.md) y no está en D1.
- El adaptador de Serilog de `Shell.Aop` escribe los valores de los argumentos. Los manejadores que reciben datos
  personales necesitan un adaptador que no lo haga.

## Vigilancia tecnológica

Las Shell las mantiene la misma organización (MIT, repositorios públicos). El riesgo es el ritmo de publicación,
no el abandono de un tercero.

## Fuentes vigentes

Consultadas el 2026-12-30:

- Repositorio de Shell.Ddd — https://github.com/beyondnetcode/Shell.ddd
- Repositorio de Shell.Aop — https://github.com/beyondnetcode/Shell.Aop
- Repositorio de Shell.Factory — https://github.com/beyondnetcode/Shell.Factory
- Repositorio de Shell.Bootstrapper — https://github.com/beyondnetcode/Shell.Bootstrapper
- Versiones publicadas — https://www.nuget.org/packages/BeyondNetCode.Shell.Ddd

**Disparador de revisión.** Una versión mayor incompatible de una Shell, o la primera versión de `Shell.Message`.

## Decisiones y estándares relacionados

- [ADR-0071](./0071-domain-layer-base-class-inheritance-strategy.es.md) — la opción A pasa a ser la opción por
  defecto; sus restricciones siguen vigentes.
- [ADR-0072 (.NET)](../dotnet/0072-dotnet-aop-cross-cutting-concern-strategy.es.md) — modelo de aspectos y política
  de datos personales, sin cambios.
- [ADR-0041 (.NET)](../dotnet/0041-canonical-dotnet-backend-architecture.es.md) — capas, sin cambios.
- [ADR-0136](./0136-kafka-suite-event-bus-without-masstransit.es.md) — mensajería, fuera de D1.

---
[Volver al Índice](./README.es.md)

> **Agent Signature:** Architect Agent
