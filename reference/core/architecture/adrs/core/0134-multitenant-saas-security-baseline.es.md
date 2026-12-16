> **Navegación Bilingüe:** [View English version](./0134-multitenant-saas-security-baseline.md)

# ADR-0134: Línea Base de Seguridad para Productos SaaS Multitenant

## Estado

Proposed — 2026-12-16. No es vinculante hasta su ratificación. Redactado por Winston (Arquitecto
Principal) a partir de cuatro revisiones de seguridad independientes de tres satélites de la misma
suite SaaS; la ratificación por el Architecture Board está pendiente y no ha ocurrido.

## Fecha

2026-12-16

## Contexto y Problema

El 2026-12-16 se revisaron tres satélites de una misma suite SaaS multitenant contra OWASP ASVS 5.0.0,
el OWASP Top 10:2025 y el OWASP API Security Top 10 2023: un lanzador y plano de gobierno, un servicio
de datos maestros y el proveedor de identidad y autorizador en el que confían todos los demás. Las
revisiones produjeron 84 hallazgos (7 críticos). Tras verificarlos de forma adversarial contra el
código fuente, se confirmaron 29 de los 30 hallazgos Crítica y Alta, uno se rebajó y ninguno se
refutó.

Los hallazgos no son 84 defectos inconexos. Se reducen a pocos patrones sistémicos, y cada patrón se
remonta a un hueco o una ambigüedad de este corpus, no al descuido de un equipo concreto:

- **El tenant llega de una fuente no verificada** —una query string, el cuerpo de la petición, el
  almacenamiento del navegador— y el proveedor de identidad no estampa `tenant_id` en todos los tokens
  que emite. El §3 de [ADR-0010](./0010-multi-tenancy-architecture-strategy.es.md) sugiere claims
  verificados; no prohíbe las alternativas.
- **El aislamiento falla abierto.** Un filtro global de consulta que no emite `WHERE` cuando falta el
  contexto de tenant fue una decisión de diseño deliberada, porque ADR-0010 nunca dice qué debe
  significar un contexto ausente.
- **El privilegio se deriva de la pertenencia o de un alcance suelto**, no de un permiso explícito
  ligado a un ámbito. Un proveedor de identidad concede superadministración de toda la suite a
  cualquier cuenta del tenant operador. El único ADR de autorización del corpus,
  [nodejs/ADR-0012](../nodejs/0012-advanced-authorization-rbac-abac.es.md), es una decisión de
  plataforma Node.js; los tres satélites corren sobre .NET, así que ningún estándar de autorización
  los vincula.
- **Los artefactos desplegables traen valores de desarrollo por defecto**: un chart de Helm cuyo
  entorno por defecto activa un middleware que trata al anónimo como administrador, contraseñas por
  defecto en los valores del chart, una clave de cifrado de respaldo de 32 bytes a cero, el acceso
  simulado compilado en los bundles de producción. El §4 de
  [ADR-0119](./0119-api-security-configuration-hardening.es.md) está redactado para `NODE_ENV` en
  tres servicios internos de Evolith y no alcanza charts, imágenes ni bundles de SPA.
- **Las acciones de administración no dejan rastro inmutable.**
  [ADR-0016](./0016-immutable-business-audit-trail.es.md) se escribió para el dato de negocio y no
  nombra las acciones de administración y de seguridad.
- **Ninguna puerta de seguridad bloquea un merge.** Dos satélites no tienen CI; el tercero tiene un
  CI en rojo en todas sus ejecuciones recientes mientras se fusionan pull requests con cero
  revisiones. [ADR-0005](./0005-automated-sast-quality-gates.es.md) exige puertas, pero no que sean
  checks requeridos detrás de una protección de rama.
- **No hay un perfil de token de suite vigente.** [core/ADR-0075](./0075-core-api-auth-strategy.es.md)
  está Superseded by ADR-0080 y trataba de la API del propio Core.
- **Ninguna decisión cubre los datos personales.** Nada en este corpus menciona la Ley 29733 del Perú
  ni su reglamento, el Decreto Supremo 016-2024-JUS, en vigor desde marzo de 2025.

Una suite que está por recibir a su primer tenant de pago no puede dejar estos puntos al criterio de
cada satélite. Todos heredan el eslabón más débil: una fuga de tenant en el proveedor de identidad se
filtra a todo sistema que confía en sus tokens.

## Objetivo y Alcance

Vincular a todo producto que sirve a más de un tenant con una línea base de seguridad verificable,
expresada como un conjunto pequeño de invariantes innegociables, cada uno respaldado por un estándar
externo.

**Dentro del alcance:** todo satélite cuyo producto sea SaaS multitenant, sus APIs, sus frontends
web, sus artefactos desplegables (imágenes, charts, IaC, bundles de SPA) y su pipeline de entrega.

**Fuera del alcance:** el propio Evolith Core, que es un motor de evaluación sin estado y no una
frontera de producto autenticada ([ADR-0101](./0101-core-stateless-evaluation-engine.es.md)); la
elección de herramientas, bibliotecas o proveedores concretos, que corresponde a ADRs de plataforma;
el diseño detallado del MFA y del proveedor OpenID Connect, que necesitan ADRs propios.

## Opciones Consideradas

**Opción 1 — Dejar la seguridad a los ADRs locales de cada satélite.** Rechazada: es la situación
actual, y las revisiones muestran tres respuestas distintas a la misma pregunta (de dónde sale el
tenant), dos de ellas erróneas. Además, una decisión local no puede vincular al proveedor de identidad
del que dependen los demás.

**Opción 2 — Reescribir en su sitio ADR-0010, ADR-0016, ADR-0119 y ADR-0124.** Rechazada: una
decisión aceptada no se reescribe en silencio, y esos ADRs siguen siendo correctos en lo que
decidieron. Sus huecos son de alcance y de precisión, que es justo para lo que sirve una enmienda.

**Opción 3 — Adoptar un estándar externo completo (por ejemplo ASVS nivel 2) sin reglas propias de
Evolith.** Rechazada por insuficiente: ASVS define *qué* verificar, pero no los contratos de suite que
cruzan satélites —qué sistema emite el claim de tenant, cuál es dueño del ciclo de vida del tenant,
qué significa un contexto de tenant ausente—. Esas son decisiones de arquitectura que solo este corpus
puede tomar.

**Opción 4 — Un ADR de línea base que vincule a los satélites con estándares externos y añada los
invariantes de suite, más enmiendas fechadas a los ADRs existentes (elegida).** Los estándares
externos aportan el catálogo de verificación; los invariantes, los contratos entre satélites; las
enmiendas cierran los huecos de alcance y precisión de los ADRs aceptados sin borrar su razonamiento.

## Decisión y Justificación

### Niveles de verificación

- Todo satélite multitenant DEBE cumplir **OWASP ASVS 5.0.0 nivel 2**.
- Un satélite que **emite identidades o tokens, o decide la autorización de otros sistemas** (un
  proveedor de identidad o autorizador) DEBE cumplir **ASVS 5.0.0 nivel 3**.
- Todo satélite DEBE estar libre de hallazgos de severidad Alta o Crítica en las categorías del
  **OWASP Top 10:2025** y del **OWASP API Security Top 10 2023**.
- Un capítulo o requisito se da por «cumplido» solo con evidencia enlazable (una prueba, una ejecución
  de una puerta, un archivo de configuración). Una afirmación sin evidencia cuenta como no cumplida.

### I-1. El tenant sale solo de un token verificado

- El tenant efectivo de una petición DEBE leerse de un claim de un token cuya firma, emisor, audiencia
  y vencimiento se hayan verificado, o de una sesión de servidor ligada a ese token.
- El tenant NO DEBE tomarse de un segmento de ruta, una query string, una cabecera, el cuerpo de la
  petición, una cookie que el servidor no emitió ni el almacenamiento del navegador. Un segmento de
  ruta que nombra un tenant es un identificador de objeto que hay que autorizar, nunca el tenant del
  llamador.
- El proveedor de identidad DEBE estampar `tenant_id` en todo token de acceso que emita, sin
  excepción.
- Una petición autenticada sin tenant resoluble DEBE rechazarse (401/403).

Cierra: ASVS V8, V9; A01:2025; API1:2023.

### I-2. El aislamiento falla cerrado, y las pruebas lo demuestran

- Un contexto de tenant ausente DEBE producir **ningún dato**, nunca todos. El acceso sin ámbito
  (migraciones, trabajos en segundo plano, herramientas del operador) DEBE ser explícito en el punto
  de llamada, DEBE limitarse a principales de sistema y DEBE auditarse.
- Los métodos de repositorio y de acceso a datos que reciben un tenant DEBEN usarlo.
- La capa 1 de [ADR-0010](./0010-multi-tenancy-architecture-strategy.es.md) sigue siendo la
  principal; el failsafe de base de datos (capa 2) se RECOMIENDA en todo almacén con datos de tenant.
- Todo endpoint que lee o escribe objetos con ámbito de tenant DEBE tener una prueba adversarial en la
  que un principal del tenant A se dirige a un objeto del tenant B y recibe 403 o 404. La ausencia de
  esa prueba es en sí un hallazgo.

Cierra: ASVS V8, V15; A01:2025; API1:2023. Refina ADR-0010 sin modificarlo.

### I-3. Denegar por defecto, por función, con invariantes en el servidor

- Toda API DEBE denegar por defecto el acceso no autenticado (una política de reserva); los endpoints
  anónimos se declaran uno a uno.
- Toda función DEBE exigir un permiso explícito, evaluado contra el tenant del llamador. Los permisos
  nunca son globales (el principio del §2 de nodejs/ADR-0012, elevado aquí a todos los runtimes).
- El privilegio de plataforma (operador) DEBE derivarse de un permiso explícito concedido por rol
  **y** de un principal del tenant operador. NO DEBE derivarse solo de la pertenencia a un tenant ni
  solo de un alcance.
- Las operaciones entre tenants, el cambio de tenant y las operaciones destructivas de ciclo de vida
  (suspender, cancelar, archivar) DEBEN exigir un permiso dedicado, autenticación reciente (step-up),
  un motivo registrado y un evento de auditoría.
- Un cliente de máquina solo puede actuar sobre los objetos ligados a su propia identidad de cliente
  (por ejemplo, un sistema que se registra a sí mismo NO DEBE poder sobrescribir el registro de otro
  sistema).
- Los invariantes de negocio que protegen la plataforma (por ejemplo, «el tenant operador no se puede
  cancelar») DEBEN imponerse en el dominio, en el servidor. Una comprobación en el cliente es una
  ayuda de usabilidad, nunca un control.

Cierra: ASVS V2, V4, V8; A01:2025, A06:2025; API5:2023, API6:2023.

### I-4. Los artefactos desplegables son de producción por defecto y no llevan puertas de prueba

- Todo artefacto desplegable —imagen de contenedor, chart de Helm, módulo de IaC, bundle de SPA,
  archivo de configuración que se entrega con el producto— DEBE resolver un entorno ausente o vacío
  como **producción**, en los términos de su propio runtime (`ASPNETCORE_ENVIRONMENT`,
  `DOTNET_ENVIRONMENT`, `NODE_ENV`, valores de chart y defaults de plantilla por igual). Los entornos
  no productivos se eligen de forma explícita, nunca por defecto.
- Los mecanismos solo de desarrollo (autenticación de desarrollo, cabeceras de suplantación,
  endpoints de estado de proveedor de pruebas, siembra con credenciales conocidas) DEBEN negarse a
  arrancar fuera de desarrollo, y la aplicación DEBE fallar al arrancar en producción si cualquiera de
  esos interruptores está activo, incluidos los modos de autorización «solo auditoría» y los atajos
  de administrador.
- Un build de producción NO DEBE contener gateways simulados, usuarios de prueba ni credenciales de
  prueba. El pipeline DEBE demostrarlo inspeccionando el artefacto construido (por ejemplo, haciendo
  fallar el build si un módulo simulado está en el grafo de módulos, y buscando en la salida marcas de
  prueba conocidas).
- Un entorno que guarda datos de personas reales NO DEBE sembrarse con cuentas cuyas credenciales
  estén en el código fuente.

Cierra: ASVS V13, V6; A02:2025, A07:2025; NIST SSDF PW.9.1–PW.9.2; CIS v8 4.1, 4.7. Enmienda el §4 de
ADR-0119 (ver abajo).

### I-5. Secretos y criptografía sin valores por defecto

- Ningún secreto, contraseña o clave DEBE tener valor por defecto en el código, en los valores de un
  chart ni en una imagen. Un secreto ausente DEBE detener el arranque fuera de desarrollo.
- Una clave de respaldo (bytes a cero, constante, derivada de un valor público) queda PROHIBIDA en
  todo entorno.
- El cifrado de datos DEBE usar cifrado autenticado (AEAD, por ejemplo AES-GCM) con versión de clave.
- Las claves de firma de tokens DEBEN vivir en un almacén de secretos gestionado o en un HSM, y el
  conjunto de claves publicado DEBE permitir la rotación con solape (clave actual y siguiente).

Cierra: ASVS V11, V13; A04:2025; CIS v8 3.11. Enmienda ADR-0124 (ver abajo).

### I-6. Las puertas de seguridad bloquean el merge, y su evidencia es enlazable

- Las puertas de [ADR-0005](./0005-automated-sast-quality-gates.es.md) y
  [ADR-0009](./0009-strict-dependency-pinning-vulnerability-management.es.md) (análisis estático,
  auditoría de dependencias, detección de secretos), más el escaneo de imágenes y de IaC donde existan
  esos artefactos, DEBEN ejecutarse en cada pull request y DEBEN ser **checks requeridos** en las
  ramas por defecto y de release.
- Esas ramas DEBEN estar protegidas: pull request obligatorio, al menos una revisión de alguien
  distinto del autor, sin force push. Un plan de hospedaje que no permita imponerlo es un bloqueo que
  hay que resolver, no un motivo para dispensarlo.
- Toda biblioteca que valida tokens para otros sistemas (SDKs) DEBE estar dentro del pipeline.
- Una puerta que siempre falla, o que se omite, cuenta como ausente. Una puerta documentada pero no
  cableada cuenta como ausente.

Cierra: ASVS V15; A03:2025, A08:2025; NIST SSDF PO.3, PS.1, PW.7, PW.8, RV.1; CIS v8 16.1, 16.12;
SOC 2 CC8.1; ISO/IEC 27001:2022 A.8.25, A.8.29, A.8.32.

### I-7. Las acciones de administración y de seguridad se auditan de forma inmutable

- Toda acción de administración o de seguridad —ciclo de vida del tenant, roles y permisos,
  configuración, ajustes del proveedor de identidad, registro de sistemas, cambio de tenant,
  restablecimiento de credenciales— DEBE emitir un evento de auditoría hacia un almacén de solo
  anexado, según [ADR-0016](./0016-immutable-business-audit-trail.es.md) y
  [dotnet/ADR-0062](../dotnet/0062-dotnet-immutable-audit-trail.es.md), con la enmienda de abajo.
- La lectura de registros de auditoría DEBE acotarse al tenant del llamador como cualquier otro dato
  de tenant (I-2).

Cierra: ASVS V16; A09:2025; SOC 2 CC7.2; ISO/IEC 27001:2022 A.8.15. Enmienda ADR-0016 (ver abajo).

### I-8. Perfil de token de la suite

- Los tokens de acceso DEBEN llevar, y los validadores DEBEN comprobar: `iss` (una URL HTTPS), `aud`
  (**una audiencia por sistema receptor**; un token para un sistema NO DEBE aceptarse en otro), `exp`,
  `iat`, `sub`, `tenant_id`, `sid` y `typ` (`at+jwt`, RFC 9068). `azp` o `client_id` DEBE estar
  presente cuando el sistema receptor autoriza por cliente.
- Los validadores DEBEN fijar los algoritmos aceptados, NO DEBEN aceptar algoritmos simétricos para
  tokens firmados por el proveedor de identidad y NO DEBEN ejecutar una segunda vía de validación, más
  débil, en paralelo con la del framework.
- Los tokens de acceso DEBEN ser de vida corta (15 minutos o menos). Las claves de revocación DEBEN
  incluir el tenant y el identificador del sujeto, nunca un atributo que solo es único dentro de un
  tenant.
- Las aplicaciones de navegador NO DEBEN guardar tokens donde JavaScript pueda leerlos
  (`localStorage`, `sessionStorage`, cookies sin `HttpOnly`). La referencia es el patrón
  Backend-for-Frontend con una cookie `HttpOnly`, `Secure` y `SameSite`.

Cierra: ASVS V3, V7, V9, V10; A07:2025; API2:2023. No reemplaza nada: core/ADR-0075 está superseded y
no se enmienda.

### I-9. Los datos personales siguen la Ley 29733 y el Decreto Supremo 016-2024-JUS

- Todo campo con datos personales DEBE clasificarse en el contrato que lo transporta y enmascararse en
  los logs ([dotnet/ADR-0065](../dotnet/0065-dotnet-pii-safe-serilog-pipeline.es.md)) y en las
  respuestas según el permiso.
- Antes del primer titular real: una base legal y una finalidad documentadas por cada tratamiento, un
  plazo de conservación con purga, un contrato de encargo de tratamiento con cada tenant (el tenant es
  el responsable; el operador de la suite, el encargado), la inscripción de los bancos de datos
  personales y una decisión sobre la región de alojamiento y el flujo transfronterizo.
- Un incidente de seguridad que afecte a datos personales DEBE notificarse a la autoridad nacional
  (ANPD) en el plazo que fija el reglamento (48 horas desde que se conoce, según los análisis
  publicados citados abajo) y, cuando se afecten derechos de los titulares, a ellos. El runbook de
  incidentes DEBE convertirlo en un paso con responsable.
- El almacenamiento del navegador NO DEBE guardar datos personales de otros usuarios ni de otros
  tenants.

Cierra: ASVS V14; ISO/IEC 27001:2022 A.5.34. Los umbrales legales exactos DEBEN confirmarse con
asesoría legal; este ADR fija las obligaciones de ingeniería, no la interpretación jurídica.

### I-10. Requisitos mínimos de un proveedor de identidad (ASVS nivel 3)

- La autenticación multifactor DEBE ser un factor real verificado en el inicio de sesión (TOTP con
  secreto cifrado y protección contra repetición, o WebAuthn), y DEBE ser obligatoria para las cuentas
  privilegiadas.
- Cambiar o restablecer una contraseña DEBE terminar todas las sesiones y tokens vivos de ese sujeto.
- Los endpoints de autenticación DEBEN limitar la tasa por dirección del cliente (resuelta solo a
  través de proxies de confianza) y por (tenant, cuenta); una cabecera aportada por el cliente NO DEBE
  elegir el cubo de la limitación.
- Las respuestas NO DEBEN revelar si una cuenta existe, está inactiva o está bloqueada.
- Los satélites NO DEBEN recibir las contraseñas de los usuarios: el proveedor expone authorization
  code con PKCE, y los satélites le delegan el inicio de sesión.

Cierra: ASVS V6, V7, V10; A07:2025; API2:2023; CIS v8 6.5. El diseño de cada flujo necesita su propio
ADR antes de implementarse.

### Enmiendas propuestas a ADRs aceptados

Cada enmienda queda registrada en el ADR destino como una sección fechada que nombra este ADR y
declara que el texto aceptado sigue vigente hasta que este ADR se ratifique. Al ratificarse, las
enmiendas pasan a ser normativas junto con él.

| ADR destino | Enmienda |
|---|---|
| [ADR-0119](./0119-api-security-configuration-hardening.es.md) | Alcance extendido a todo satélite multitenant; limitación de tasa por identidad autenticada y, para el tráfico anónimo, por dirección del cliente solo a través de proxies de confianza; HSTS solo sobre HTTPS; el §4 reformulado para todo runtime y todo artefacto desplegable |
| [ADR-0124](./0124-credential-secret-management-standard.es.md) | Sin secretos por defecto en código, charts ni imágenes; claves de respaldo prohibidas; solo AEAD; producción falla cerrado en vez de avisar; claves de firma en un almacén gestionado con rotación con solape |
| [ADR-0016](./0016-immutable-business-audit-trail.es.md) | Alcance extendido a acciones de administración y de seguridad; motivo capturado; lecturas de auditoría acotadas por tenant; escrituras de auditoría restringidas al sistema |
| [ADR-0129](./0129-ums-is-the-tenant-master.es.md) | La suspensión del tenant es un control de seguridad: un único escritor del estado de ciclo de vida, proyección que falla cerrado, reconciliación |
| [dotnet/ADR-0065](../dotnet/0065-dotnet-pii-safe-serilog-pipeline.es.md) | Los eventos de seguridad (autenticación, autorización, acciones de administración) pasan por el pipeline como eventos estructurados; escribir en consola queda prohibido en el código de producción |

## Evidencias y Criterios de Evaluación

Los criterios fueron: (1) cada invariante debe cerrar al menos un hallazgo verificado; (2) cada uno
debe corresponderse con un estándar externo citable; (3) cada uno debe poder verificarse con una
prueba, una puerta o una comprobación de configuración; (4) ninguno puede nombrar una herramienta como
la decisión.

| Invariante | Hallazgos que cierra (verificados el 2026-12-16) | Anclajes externos |
|---|---|---|
| I-1 | Tenant desde la query string en dos frontends; tenant desde el cuerpo en la configuración del proveedor de identidad y en los parámetros; un tipo de token sin `tenant_id` | ASVS V8/V9 · A01:2025 · API1:2023 |
| I-2 | Filtros globales que no emiten `WHERE` sin contexto; una sobrecarga de repositorio que ignora su `tenantId`; consultas de auditoría sin filtro de tenant; una API sin ningún filtro de tenant | ASVS V8 · A01:2025 · API1:2023 · ISO 27001 A.8.3 |
| I-3 | Superadministración por pertenecer al tenant operador; una API sin política de reserva; escritura de parámetros por cualquier autenticado; autorregistro de sistemas no ligado al cliente; alcance de plataforma no atado al tenant operador; el tenant operador cancelable desde la API | ASVS V8 · A01:2025 · API5:2023 · SOC 2 CC6.1 · ISO 27001 A.5.15, A.8.2 |
| I-4 | Entorno por defecto del chart que activa el anónimo como administrador; staging sembrado con credenciales conocidas; acceso simulado y clave de prueba compartida en los bundles de producción; interruptores de autorización sin guarda de producción | ASVS V13 · A02:2025 · SSDF PW.9 · CIS v8 4.1, 4.7 · ISO 27001 A.8.9, A.8.31 |
| I-5 | Clave AES de respaldo de 32 bytes a cero con CBC sin autenticar; contraseñas por defecto en los valores del chart; clave de firma en configuración, única y sin rotación | ASVS V11 · A04:2025 · CIS v8 3.11 · ISO 27001 A.8.24 |
| I-6 | Dos satélites sin CI; un CI en rojo en todas sus ejecuciones recientes con merges a cero revisiones; sin protección de rama; una puerta local de secretos rota; SDKs de validación de tokens fuera del CI | A03/A08:2025 · SSDF PO.3, PW.7, PW.8, RV.1 · CIS v8 16.1, 16.12 · SOC 2 CC8.1 |
| I-7 | Comandos de administración sin actor ni auditoría; columnas de auditoría sobrescritas en cada cambio y motivos de ciclo de vida descartados; inmutabilidad de la auditoría impuesta solo en el ORM; lectura de auditoría entre tenants por id de actor | ASVS V16 · A09:2025 · SOC 2 CC7.2 · ISO 27001 A.8.15 |
| I-8 | Portador persistido en `localStorage` bajo una CSP permisiva; una sola audiencia para todos los sistemas; sin validación de `typ`; una vía de validación manual sin `iss`/`aud`; revocación por correo | ASVS V3/V7/V9 · A07:2025 · API2:2023 · RFC 9068 · RFC 9700 |
| I-9 | Datos de contacto sin clasificación ni retención; analítica de uso por persona sin base legal; datos de administración con datos personales de todos los tenants en el almacenamiento del navegador | ASVS V14 · ISO 27001 A.5.34 · Ley 29733 · DS 016-2024-JUS |
| I-10 | MFA registrado como un estado que fija un administrador, nunca verificado en el inicio de sesión; sesiones que sobreviven a un restablecimiento de contraseña; limitación de tasa evadida con una cabecera; enumeración de cuentas | ASVS V6/V7/V10 · A07:2025 · API2:2023 · CIS v8 6.5 |

Los hallazgos constan en los informes de revisión de los satélites afectados; queda pendiente
inscribirlos en el registro de gaps de cada satélite.

## Consecuencias, Riesgos y Trade-offs

**Positivas.** Una respuesta por cada pregunta que cruza satélites, escrita donde todos la leen. Cada
invariante se puede probar, así que la conformidad pasa a ser una puerta y no una opinión. Las
conversaciones de seguridad con clientes y auditores (SOC 2, ISO/IEC 27001) pueden apuntar a una sola
línea base.

**Negativas y aceptadas.** La línea base encarece el primer tenant de pago: MFA real, delegación
OpenID Connect, auditoría de solo anexado y checks requeridos son semanas de trabajo, no días. La
protección de rama en repositorios privados exige un plan de hospedaje que la admita. Los frontends
que son prototipos sobre mocks siguen siendo aceptables como prototipos, pero no pueden publicarse
hasta que se cumplan I-4 e I-8.

**Riesgos.** (1) Un invariante sin su prueba se degrada a prosa; las pruebas adversariales de I-2 e
I-3 son la mitigación, y este ADR convierte su ausencia en hallazgo. (2) Los estándares externos se
mueven: ASVS, el Top 10 y el API Top 10 tienen ciclos de versión, y NIST SSDF 1.2 está en borrador; el
disparador de revisión de abajo lo cubre. (3) Las obligaciones legales de I-9 son una lectura de
ingeniería del reglamento y necesitan confirmación de asesoría legal.

**Disparador de revisión.** Una nueva versión mayor o menor de ASVS, del OWASP Top 10 o del API
Security Top 10; la publicación final de NIST SSDF 1.2; o una modificación del reglamento de datos
personales.

## Referencias

- OWASP Application Security Verification Standard 5.0.0 (mayo de 2025) — https://owasp.org/www-project-application-security-verification-standard/
- OWASP Top 10:2025 — https://owasp.org/Top10/
- OWASP API Security Top 10 2023 — https://owasp.org/API-Security/editions/2023/en/0x11-t10/
- OWASP Cheat Sheet Series (guías de multitenancy, autorización, sesión y JWT) — https://cheatsheetseries.owasp.org/
- NIST SP 800-218, Secure Software Development Framework 1.1 — https://csrc.nist.gov/pubs/sp/800/218/final
- CIS Critical Security Controls v8 — https://www.cisecurity.org/controls/v8
- ISO/IEC 27001:2022 — https://www.iso.org/standard/27001
- AICPA SOC 2 — Trust Services Criteria — https://www.aicpa-cima.com/topic/audit-assurance/audit-and-assurance-greater-than-soc-2
- RFC 9068, JWT Profile for OAuth 2.0 Access Tokens — https://www.rfc-editor.org/rfc/rfc9068
- RFC 9700, Best Current Practice for OAuth 2.0 Security — https://www.rfc-editor.org/rfc/rfc9700
- Perú, Decreto Supremo 016-2024-JUS (reglamento de la Ley 29733) — https://www.congreso.gob.pe/Docs/DGP/DIDP/files/ds_016-2024-jus.pdf
- Ministerio de Justicia y Derechos Humanos, anuncio del nuevo reglamento — https://www.gob.pe/institucion/minjus/noticias/1067368-ejecutivo-aprueba-nuevo-reglamento-de-la-ley-de-proteccion-de-datos-personales
- CMS, análisis de la notificación de incidentes de seguridad en el nuevo reglamento — https://cms.law/content/download/705947/file/Infografia%20TMC%20-%20Notificacion%20de%20incidentes%20de%20seguridad.pdf

## Decisiones y Estándares Relacionados

- [ADR-0005](./0005-automated-sast-quality-gates.es.md) — puertas de seguridad; I-6 las convierte en checks requeridos.
- [ADR-0009](./0009-strict-dependency-pinning-vulnerability-management.es.md) — gobierno de dependencias; I-6.
- [ADR-0010](./0010-multi-tenancy-architecture-strategy.es.md) — aislamiento en dos capas; I-1 e I-2 lo refinan sin modificarlo.
- [ADR-0016](./0016-immutable-business-audit-trail.es.md) — enmendado (I-7).
- [ADR-0020](./0020-identity-provider-abstraction-strategy.es.md) — abstracción del proveedor de identidad; I-10 fija el mínimo que el proveedor debe cumplir.
- [core/ADR-0075](./0075-core-api-auth-strategy.es.md) — superseded; sus criterios de token no se reviven, I-8 fija el perfil de la suite.
- [ADR-0101](./0101-core-stateless-evaluation-engine.es.md) — el Core queda fuera del alcance.
- [ADR-0107](./0107-single-cluster-kubernetes-deployment-topology.es.md) — topología del clúster; el endurecimiento de cargas (security context, cachés autenticadas) queda para una enmienda posterior.
- [ADR-0119](./0119-api-security-configuration-hardening.es.md) — enmendado (I-4, línea base HTTP).
- [ADR-0120](./0120-ssrf-prevention-standard.es.md) — SSRF; se aplica sin cambios a los endpoints que configura el tenant.
- [ADR-0124](./0124-credential-secret-management-standard.es.md) — enmendado (I-5).
- [ADR-0129](./0129-ums-is-the-tenant-master.es.md) — enmendado (ciclo de vida del tenant como control de seguridad).
- [dotnet/ADR-0062](../dotnet/0062-dotnet-immutable-audit-trail.es.md) — auditoría inmutable en .NET; se aplica a I-7.
- [dotnet/ADR-0065](../dotnet/0065-dotnet-pii-safe-serilog-pipeline.es.md) — enmendado (eventos de seguridad).
- [nodejs/ADR-0012](../nodejs/0012-advanced-authorization-rbac-abac.es.md) — su principio «los permisos nunca son globales» se eleva a todos los runtimes en I-3.
- [nodejs/ADR-0026](../nodejs/0026-mfa-passwordless-adaptive-authentication.es.md) — MFA para Node.js; I-10 fija el mínimo agnóstico de runtime.

---
[Volver al Índice](./README.es.md)

> **Agent Signature:** Winston (Principal Architect)
