# [ADR 0065](0065-dotnet-pii-safe-serilog-pipeline.md): Pipeline de Logging Estructurado Seguro de PII en .NET (Serilog)

## 1. Estado
**Estado**: Accepted
**Fecha**: 2026-05-24  
**Alcance**: Stack Tecnológico - Seguridad / Observabilidad .NET  
**Origen satélite**: UMS ADR-0062 (HARDENING-04) — promovido a baseline corporativo tras confirmar cero dependencias específicas de UMS

<!-- implementation-status: none -->
> **Estado de implementación en este repositorio: ninguno.** Es un estándar .NET publicado para los
> satélites; Evolith Core no tiene runtime .NET.

---

## 2. Contexto

Las APIs .NET construidas sobre este framework procesan Información de Identificación Personal (PII): direcciones de correo electrónico, referencias de identidad, contraseñas, tokens e IDs nacionales. El framework corporativo exige logging estructurado, pero el uso de Serilog sin protección crea riesgo de filtrado de PII en tres niveles:

| Nivel de Riesgo | Mecanismo | Ejemplo |
|----------------|-----------|---------|
| Captura explícita | El desarrollador registra un campo PII por nombre | `_logger.LogInformation("{Email}", user.Email)` |
| Destructuring | `{@object}` serializa todas las propiedades | `_logger.LogDebug("{@user}", userRecord)` |
| Texto libre | El template del mensaje contiene una cadena con forma de email | `_logger.LogError("Failed for " + user.Email)` |

Anotar entidades de dominio con atributos `[Sensitive]` está rechazado: acopla la capa de Dominio a una librería de logging, violando las reglas de pureza del dominio.

---

## 3. Decisión

**Aplicar enmascaramiento de PII a nivel del pipeline de Serilog mediante dos componentes complementarios que interceptan eventos de log antes de que cualquier sink los reciba. No se requieren cambios en las capas de Dominio o Aplicación.**

### A. PiiSanitizerEnricher

Registrado vía `.Enrich.With<PiiSanitizerEnricher>()`. Escanea cada propiedad `ScalarValue` de tipo cadena en cada evento de log. Lista de nombres enmascarados (insensible a mayúsculas): `email`, `emailaddress`, `mail`, `password`, `passwordhash`, `token`, `accesstoken`, `refreshtoken`, `bearertoken`, `idtoken`, `secret`, `apikey`, `clientsecret`, `ssn`, `nationalid`, `taxid`, `identityreference`. Barrido adicional por regex para cadenas con forma de email en cualquier propiedad.

### B. PiiMaskingPolicy

Registrado vía `.Destructure.With<PiiMaskingPolicy>()`. Participa en la cadena de destructuring y pasa; el enmascaramiento real lo ejecuta el enricher a nivel de evento.

### C. Extensión ConfigureSerilog

```csharp
builder.Host.UseSerilog((ctx, cfg) => cfg.ConfigureSerilog(ctx));
```

**Estrategia de salida:**

| Entorno | Formato | Justificación |
|---------|---------|---------------|
| Development | Consola texto coloreado | Legible por humanos |
| Staging/Production | JSON compacto | Legible por máquinas; compatible con Fluentd / drivers de log de contenedor |

**Enrichers siempre aplicados:** `FromLogContext()`, `WithMachineName()`, `WithThreadId()`, `PiiSanitizerEnricher`.

### D. Tabla de Referencia de Enmascaramiento

| Patrón de nombre de propiedad | Reemplazo |
|------------------------------|-----------|
| `email`, `emailAddress`, `mail` | `jo***@***.com` (parcial) |
| `password`, `passwordHash`, etc. | `[REDACTED]` |
| `token`, `accessToken`, etc. | `[REDACTED]` |
| `secret`, `apiKey`, etc. | `[REDACTED]` |
| `ssn`, `nationalId`, `taxId` | `[REDACTED]` |
| Cualquier escalar que coincida con `x@y.z` | `xx***@***.z` |

### E. Configuración

```json
"Observability": {
  "Logging": {
    "ConsoleFormat": "CompactJson",   // "Text" or "CompactJson"
    "MinimumLevel": "Information",
    "OutputTemplate": "..."           // Solo para modo texto
  }
}
```

### F. Patrones de Log Prohibidos y Requeridos

```csharp
//  PROHIBIDO — concatenación de strings, sin campos estructurados
_logger.LogInformation("User " + userId);

//  PROHIBIDO — volcado de objeto no estructurado
_logger.LogInformation(user.ToString());

//  PROHIBIDO — PII en valor del template (el enricher lo capturará, pero evitarlo por diseño)
_logger.LogInformation("Email: {email}", user.Email);

//  REQUERIDO — campos estructurados con nombres sin PII
_logger.LogInformation("User {UserId} activated by {ActorId}", userId, actorId);
```

### G. Tabla de Referencia de Enmascaramiento

| Nombre de propiedad | Reemplazo |
|---------------------|-----------|
| `email`, `emailAddress`, `mail` | `jo***@***.com` (parcial) |
| `password`, `passwordHash`, `passwordText` | `[REDACTED]` |
| `identityReference` | `[REDACTED]` |
| `token`, `accessToken`, `refreshToken`, `bearerToken`, `idToken` | `[REDACTED]` |
| `secret`, `apiKey`, `apiSecret`, `clientSecret` | `[REDACTED]` |
| `ssn`, `nationalId`, `taxId` | `[REDACTED]` |
| Cualquier escalar string que coincida con `x@y.z` | `xx***@***.z` |

---

## 4. Consecuencias

### Positivas
- Protección de PII centralizada a nivel del pipeline — cero cambios en Dominio o Aplicación
- El barrido por regex de email captura filtraciones accidentales a través de propiedades con nombres no obvios
- `ConfigureSerilog` es el único punto de configuración auditable; todos los sinks reciben eventos enmascarados
- Los sinks remotos se añaden vía NuGet + `appsettings.json` — sin cambios en el código
- Combinado con los enrichers del ADR-0064, cada línea de log lleva trazabilidad completa y enmascaramiento de PII simultáneamente

### Compromisos
- El escaneo por regex agrega <0.1ms de overhead por evento
- El enmascaramiento es basado en convención — un campo PII con nombre no estándar elude el enmascaramiento; la revisión de código debe cubrir el nombrado de campos de log

---

**[Volver al Índice ADR .NET](./README.es.md)** | **[Registro ADR](../README.es.md)**

## Objetivo y Alcance

Backfill histórico: Abordar la tensión arquitectónica donde context is unavailable, estableciendo un límite estándar.

## Opciones Consideradas

- **Seleccionada:** Pipeline de Logging Estructurado Seguro de PII en .NET (Serilog)
- **Otras:** Desconocido (el registro histórico no enumera explícitamente alternativas rechazadas).

## Evidencias y Criterios de Evaluación

Desconocido (registro histórico; evaluado contra principios generales de arquitectura como mantenibilidad y confiabilidad).

## Enmienda Propuesta por ADR-0134 (2026-12-16)

> **Aún no es normativa.** [ADR-0134](../core/0134-multitenant-saas-security-baseline.es.md) está en
> Proposed. Hasta su ratificación, la decisión de arriba sigue vigente tal como está escrita; al
> ratificarse, las cláusulas siguientes la amplían. No se borra ni se reformula nada de lo anterior.

Las revisiones de seguridad del 2026-12-16 de tres satélites .NET multitenant encontraron concesiones y
denegaciones de autorización escritas con `Console.WriteLine` —fuera de este pipeline, sin nivel, sin
correlación y sin sanitizar— y una API con solo el log de consola por defecto del framework, sin ningún
evento para los fallos de autenticación ni las denegaciones de autorización. El pipeline protege lo que
pasa por él; no dice qué debe pasar por él. La enmienda:

- **E-1 — Los eventos de seguridad son obligatorios y estructurados.** Los éxitos y fallos de
  autenticación, las denegaciones de autorización, los fallos de validación de tokens (registrando el
  tipo de fallo, nunca el token), las acciones de administración y el cambio de tenant DEBEN emitirse
  como eventos estructurados a través de este pipeline, con un nombre de evento estable, el sujeto, el
  tenant, el cliente (`azp`), la ruta, el resultado y el id de correlación. (ASVS 5.0 V16; A09:2025;
  ISO/IEC 27001:2022 A.8.15, A.8.16)
- **E-2 — Sin canales laterales.** `Console.Write*`, `Debug.Write*` y `Trace.Write*` quedan prohibidos
  en el código de producción de una API; toda línea de log pasa por `ILogger` y, por tanto, por el
  sanitizador. Una regla de analizador o una prueba de arquitectura DEBERÍA imponerlo.
- **E-3 — El enmascarado se prueba.** Cada satélite DEBE mantener una prueba que registre un fixture
  con una dirección de correo y un identificador nacional (en el Perú, DNI y RUC de persona natural) y
  compruebe que ninguno aparece en claro en la salida, para que una regresión del pipeline rompa el
  build. (Ley 29733 y Decreto Supremo 016-2024-JUS; ADR-0134 I-9)
- **E-4 — Alertas.** Las ráfagas de fallos de autenticación y de denegaciones de autorización, por
  tenant y por origen, DEBEN alimentar una alerta con un receptor configurado; un log que nadie mira no
  es detección. (A09:2025; SOC 2 CC7.2)

## Decisiones y Estándares Relacionados

- [ADR-0134](../core/0134-multitenant-saas-security-baseline.es.md) — línea base de seguridad para productos SaaS multitenant; propone la enmienda de arriba.

## Vigilancia Tecnológica (Tendencias, Madurez, Adopción, Soporte)

El logging estructurado con Serilog es un patrón maduro y mainstream en .NET. Serilog tiene participación de mercado dominante como librería de logging estructurado (crecimiento hacia mainstream). El logging PII-safe es un requisito permanente de seguridad y cumplimiento (GDPR, CCPA). Vigencia esperada: Serilog 3-5 años; logging estructurado 5+ años.

## Fuentes Actuales

- Documentación de Serilog — https://serilog.net, consultado 2026-06-20.
- Guías de protección de datos GDPR — https://gdpr.eu, consultado 2026-06-20.
- OWASP logging cheat sheet — https://cheatsheetseries.owasp.org, consultado 2026-06-20.
