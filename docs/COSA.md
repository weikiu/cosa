# COSA

[English](COSA.en.md) · **Español**

- [Introducción](#introducción)
- [¿Por qué COSA?](#por-qué-cosa)
- [Los cinco conceptos](#los-cinco-conceptos)
  - [El árbol](#el-árbol)
  - [El manifiesto](#el-manifiesto)
  - [El contrato](#el-contrato)
  - [El paquete](#el-paquete)
  - [La evidencia](#la-evidencia)
- [El flujo de trabajo](#el-flujo-de-trabajo)
- [Los roles](#los-roles)
- [La herramienta `cosa`](#la-herramienta-cosa)
- [Características](#características)
- [Qué está probado y qué es hipótesis](#qué-está-probado-y-qué-es-hipótesis)
- [Lo que COSA no hace](#lo-que-cosa-no-hace)
- [¿Semilla o framework?](#semilla-o-framework)
- [Preguntas abiertas](#preguntas-abiertas)
- [Recomendaciones para el crecimiento](#recomendaciones-para-el-crecimiento)
- [Glosario](#glosario)

## Introducción

COSA (*Context-Oriented Software Architecture*) es una forma de organizar un repositorio para que un agente de IA pueda encontrar, entender y modificar una parte del sistema **leyendo solo esa parte**.

La idea es simple. Un agente trabaja mejor, y cuesta menos, cuando recibe poco contexto y muy preciso. Entonces el repositorio tiene que poder responder tres preguntas sin que nadie lea todo el código:

1. ¿Dónde vive este comportamiento?
2. ¿Qué promete, y a quién?
3. ¿Cómo sé que mi cambio está bien?

COSA responde la primera con un **árbol de dominios**, la segunda con **contratos** y la tercera con **pruebas protegidas** que el agente no puede modificar. Todo eso son archivos de texto versionados junto al código, y una herramienta comprueba en cada cambio que sigan diciendo la verdad.

> [!NOTE]
> COSA está en la versión 0.1 y es experimental. Este documento explica cómo funciona; lo que está demostrado y lo que todavía es una apuesta está separado en [su propia sección](#qué-está-probado-y-qué-es-hipótesis).

## ¿Por qué COSA?

Imaginá que le pedís a un agente: *"aplicá el descuento antes de devolver el total de la cotización"*.

En un repositorio común, el agente empieza a buscar. Abre archivos, sigue imports, lee pruebas que no tienen que ver, y veinte archivos después cree haber entendido. Quizás encontró la función de descuentos que ya existía; quizás escribió otra. Quizás tocó un archivo que no debía. Vos te enterás cuando revisás el parche.

En un repositorio COSA, el mismo pedido llega convertido en un **paquete**: un archivo corto que dice qué leer, qué archivos se pueden editar, qué capacidad existente hay que reutilizar y qué casos tienen que pasar. El agente lee cuatro archivos, edita tres y una herramienta confirma que no se salió de ahí.

Eso habilita lo que de verdad importa: que el trabajo de implementar lo pueda hacer un **modelo económico**. El modelo caro, o la persona, piensa una vez al planificar; el barato ejecuta dentro de un espacio acotado.

## Los cinco conceptos

### El árbol

Todo sistema se organiza como **sistema → dominio → subdominio → capacidad**.

Un *dominio* agrupa reglas de negocio con un dueño. Una *capacidad* es un comportamiento que se puede invocar y verificar: una función, un comando, un servicio.

```text
tienda-ejemplo
├── pedidos
│   ├── cotizacion
│   │   └── pedidos.cotizacion.calcular_total
│   └── confirmacion
│       └── pedidos.confirmacion.confirmar
└── promociones
    └── promociones.calcular_descuento
```

Podés ver el árbol de cualquier repositorio COSA con un comando:

```sh
bun run cosa tree
```

El árbol es lógico. Los directorios pueden seguir las convenciones de tu lenguaje; lo que importa es que cada archivo pertenezca a un dominio.

### El manifiesto

Cada dominio tiene un manifiesto: un archivo YAML que dice qué hace, qué **no** hace, dónde está su código y de quién depende.

```yaml
id: pedidos.cotizacion
owner: equipo-pedidos
purpose: Calcular el total de una cotización
excludes: [capturar pagos, confirmar pedidos, definir reglas de descuento]
roots: [src/pedidos/cotizacion]
capabilities:
  - id: pedidos.cotizacion.calcular_total
    visibility: public
    entrypoint: src/pedidos/cotizacion/total.ts
    contract: contracts/pedidos/calcular_total.md
    checks: [contract.cotizacion.total]
    dependencies:
      - target: promociones.calcular_descuento
        kind: call
        reason: Obtener el descuento aplicable
```

La línea `excludes` es más útil de lo que parece. Cuando un agente busca dónde poner una regla de descuentos, este manifiesto le dice explícitamente *"acá no"*.

> [!IMPORTANT]
> El manifiesto no es documentación que se desactualiza. La herramienta lo contrasta con los imports reales del código: si un dominio usa a otro sin declararlo, o entra por un archivo interno en vez de por el punto de entrada público, la validación falla.

### El contrato

Cada capacidad pública tiene un contrato: una página que describe entradas, salida, invariantes, errores, efectos y reglas de compatibilidad.

El contrato es lo que lee quien quiere *usar* la capacidad, para no tener que leer cómo está hecha. Es también lo que lee el implementador antes de tocarla y el verificador al revisar el parche.

### El paquete

Un paquete es una tarea lista para que la ejecute un agente. Es **autocontenido para empezar y acotado para terminar**.

```yaml
id: COT-014
goal: Aplicar un descuento válido antes de devolver el total de la cotización
capability: pedidos.cotizacion.calcular_total
read_first:
  - manifests/pedidos-cotizacion.yaml
  - contracts/pedidos/calcular_total.md
  - contracts/promociones/calcular_descuento.md
write_allowlist:
  - src/pedidos/cotizacion/total.ts
  - tests/unit/pedidos/cotizacion/total.test.ts
  - manifests/pedidos-cotizacion.yaml
reuse:
  decision: reutilizar
  candidates:
    - capability: promociones.calcular_descuento
      verdict: usar
acceptance:
  cases:
    - {subtotal: 1000, discount: 250, returns: 750}
    - {subtotal: 1000, discount: 1001, error: DESCUENTO_INVALIDO}
budgets: economico@1
stop_if: [contrato contradictorio, ruta adicional, dependencia no autorizada, límite agotado]
```

Fijate en tres cosas:

- **`read_first`** es todo lo que el agente necesita leer. No explora.
- **`write_allowlist`** es todo lo que puede editar. Rutas exactas, hasta cinco.
- **`reuse`** registra qué capacidades existentes se examinaron antes de decidir. Así se evita reinventar lo que ya está.

Un paquete se **congela** en un commit. A partir de ahí, el paquete, el contrato y las pruebas de aceptación no pueden cambiar: el implementador trabaja contra un blanco fijo.

### La evidencia

Cada intento deja un registro: qué modelo corrió, sobre qué commit, qué controles pasaron y cuáles no, cuánto tardó y cuántos tokens usó.

La evidencia sirve para dos cosas. Hace cumplir el presupuesto, porque los intentos ya gastados quedan anotados aunque vuelvas a lanzar. Y convierte cada tarea en un dato: después de veinte paquetes sabés cuántos resuelve un modelo barato sin ayuda.

## El flujo de trabajo

```mermaid
flowchart LR
    A[Definir] --> B[Descubrir y planificar]
    B --> C[Congelar paquete]
    C --> D[Implementar]
    D --> E{Controles}
    E -- fallan --> D
    E -- pasan --> F[Verificar]
    F -- favorable --> G[Integrar]
    E -- presupuesto agotado --> H[Escalar]
    F -- desfavorable --> D
```

En la práctica son cuatro comandos:

```sh
bun run cosa find descuento          # ¿ya existe algo que sirva?
bun run cosa context COT-014         # ¿el paquete cabe en el presupuesto?
bun run cosa run COT-014             # un agente lo implementa
bun run cosa verify COT-014          # otra sesión lo verifica
```

Cuando un control falla, el implementador recibe el nombre del control y el final de su salida, y repara. Si falla dos veces por la misma causa, o se agotan los intentos o el tiempo, COSA **escala**: se detiene y le devuelve la decisión a una persona. No insiste.

## Los roles

| Rol | Qué hace | Qué no hace |
|---|---|---|
| **Persona** | Define qué comportamiento hace falta y aprueba cambios de alcance | — |
| **Planificador** | Recorre el árbol, decide qué reutilizar y prepara el paquete | No implementa |
| **Implementador** | Escribe el parche dentro de las rutas permitidas | No toca el paquete, las pruebas de aceptación ni las políticas |
| **Verificador** | Revisa el parche en una sesión nueva sobre un checkout limpio | No corrige; devuelve evidencia |

El mismo modelo puede cumplir varios roles en sesiones distintas. Lo que COSA no permite es que quien implementa decida también si lo que hizo está bien.

## La herramienta `cosa`

| Comando | Para qué |
|---|---|
| `cosa tree` | Ver el árbol de dominios y capacidades |
| `cosa find <términos>` | Buscar capacidades reutilizables antes de crear una |
| `cosa context <id>` | Saber qué leer, en qué orden, y cuánto pesa frente al presupuesto |
| `cosa impact <capacidad>` | Saber quién se ve afectado si cambia un contrato |
| `cosa new <id>` | Armar el borrador de un paquete, su oráculo y su comprobación |
| `cosa freeze <id>` | Congelar un paquete listo |
| `cosa validate` | Comprobar esquemas, referencias, cruces entre dominios y ciclos |
| `cosa scope <paquete>` | Comprobar que el parche no se salió de las rutas permitidas |
| `cosa secrets` | Detectar secretos evidentes |
| `cosa run <paquete>` | Lanzar al implementador y reparar o escalar según el presupuesto |
| `cosa verify <paquete>` | Verificar un candidato y emitir un dictamen |
| `cosa evidence <id>` | Copiar la evidencia de un paquete al repositorio |

> [!NOTE]
> `cosa impact` no lo escribió una persona. Fue el primer paquete implementado por un agente dentro del propio flujo de COSA.

## Características

**Descubrimiento progresivo.** El agente lee en un orden fijo: índice, manifiesto, contrato y pruebas, y recién al final la implementación. Se detiene cuando sabe lo suficiente.

**Reutilización registrada.** Antes de crear una capacidad hay que anotar qué candidatos se examinaron y por qué se descartaron.

**Fronteras verificables.** Los dominios se comunican solo por puntos de entrada públicos y declarados. No puede haber ciclos entre dominios hermanos.

**Excepciones con vencimiento.** Las infracciones heredadas se registran con responsable y fecha. Vencidas, bloquean.

**Presupuestos.** Cada perfil fija contexto, rutas editables, intentos, tiempo y dinero. El presupuesto es del paquete y no se reinicia al relanzar.

**Pruebas protegidas.** Las pruebas de aceptación viven aparte de las pruebas de trabajo. El implementador puede editar las segundas, nunca las primeras.

**Control de alcance.** Compara el parche con el paquete tal como quedó congelado, no con el que haya en el árbol de trabajo.

**Verificación independiente.** Corre en un checkout limpio y en otra sesión. Un control fallido es dictamen desfavorable sin discusión.

**Autoconstrucción.** La herramienta `cosa` es un dominio más del repositorio, con sus contratos y sus pruebas, y se cambia con paquetes.

**El que mide no se mide a sí mismo.** Si un parche modifica la herramienta, la verificación usa la versión *anterior* de la herramienta. Un agente no puede aprobarse debilitando el control.

**Sin ataduras.** El control de versiones y el runtime de agentes están detrás de interfaces. Hoy son git y [fx](https://fx.sh); cambiar cualquiera de los dos es tocar un archivo. No depende de un proveedor de modelos.

**Autorrestricción del agente principal.** El agente que conversa con la persona sigue un rol que le prohíbe implementar. En Claude Code, además, un hook le impide editar el código del implementador y le hace pedir aprobación para tocar políticas.

**Adopción parcial.** Se puede aplicar a una parte de un repositorio declarando el perímetro.

## Qué está probado y qué es hipótesis

COSA hace afirmaciones fuertes y conviene ser claro sobre cuáles tienen respaldo.

**Probado en este repositorio**

- La herramienta detecta lo que dice detectar: cruces no declarados, accesos a archivos internos, ciclos, parches fuera de alcance, intentos de tocar pruebas protegidas. Hay pruebas automáticas para cada caso.
- Un parche que anula su propio control de alcance es rechazado igual por la verificación.
- El flujo completo funciona con agentes reales. `COSA-001` lo implementó GPT-6 Luna a través de fx en dos intentos y menos de dos minutos. `COSA-002` lo planificó fx, lo implementó Luna en un intento y lo verificó GPT-6 Sol con dictamen favorable. `COSA-003` le dio al verificador los resultados de los controles y una regla para cuando no hay CI; Luna lo implementó en un intento y Sol lo aprobó. `COSA-004` hizo que `cosa verify` se niegue a verificar sin parche; Luna lo implementó en un intento, Sol lo aprobó y las corridas se lanzaron por línea de comandos, sin agente principal.

**Todavía es hipótesis**

La especificación plantea cuatro y ninguna está medida:

| | Hipótesis |
|---|---|
| H1 | COSA reduce el contexto que necesita un modelo económico |
| H2 | COSA permite completar trabajo con un modelo económico a menor costo |
| H3 | El descubrimiento mejora la reutilización |
| H4 | El contexto de un cambio local crece poco cuando crece el repositorio |

Un paquete exitoso no demuestra ninguna. Para eso la especificación define un piloto comparativo: la misma aplicación organizada de dos maneras, doce tareas, dos modelos, tres repeticiones.

> [!WARNING]
> COSA nunca se aplicó a un proyecto real. Todo lo anterior ocurrió sobre un ejemplo de tres dominios y sobre la propia herramienta.

## Lo que COSA no hace

- **No reemplaza el criterio de quien planifica.** Un paquete mal pensado produce un parche correcto para el problema equivocado.
- **No verifica cruces que no sean imports.** Eventos, datos compartidos y configuración se declaran, pero no se comprueban.
- **No controla el costo.** Intentos y tiempo sí; el límite de dinero queda declarado, sin controlar.
- **No planifica sola.** Preparar un paquete sigue siendo trabajo manual.
- **No restringe al agente mientras trabaja.** El alcance se comprueba después, sobre el parche.
- **No funciona tal cual fuera de TypeScript y JavaScript.** El análisis de imports es lo único atado al lenguaje.

## ¿Semilla o framework?

Hoy conviven tres cosas distintas bajo el mismo nombre, y vale la pena separarlas:

| Qué | Qué es | Nombre que le cabe |
|---|---|---|
| Las reglas | Árbol, manifiestos, contratos, paquetes, roles, controles | **Especificación** |
| El programa | La herramienta `cosa` | **Herramienta** o CLI |
| Este repositorio | La herramienta más un ejemplo, listo para copiar | **Semilla** o implementación de referencia |

*Framework* describe bien al conjunto si se entiende como **marco de trabajo**: un método más las herramientas para aplicarlo. En ese sentido sí, COSA es más un framework que una semilla.

Tiene un matiz. En software, *framework* suele significar código dentro del cual corre tu aplicación, como Laravel o Next.js. COSA no es eso: tu aplicación no importa nada de COSA ni corre dentro de ella. COSA mira tu repositorio desde afuera.

La propuesta: llamar **COSA** al marco de trabajo completo, y reservar *semilla* para lo que este repositorio es hoy, que es un punto de partida para copiar. Cuando la herramienta se pueda instalar sin copiar el repositorio, la palabra *semilla* deja de hacer falta.

## Preguntas abiertas

Para discutir antes de decidir próximos pasos:

1. **¿Quién escribe los manifiestos en un proyecto que ya existe?** Si lleva días, casi nadie lo va a adoptar. ¿Los genera un agente y los revisa una persona?
2. **¿El costo de mantener manifiestos y contratos se paga?** Es la pregunta de fondo, y solo la responde el piloto.
3. **¿Cuánto del beneficio viene de la arquitectura y cuánto de simplemente escribir buenos paquetes?** El piloto 2 × 2 de la especificación existe para separar esas dos cosas.
4. **¿Qué tamaño de paquete es el correcto?** Cinco rutas y 12.000 tokens son valores propuestos, no medidos.
5. **¿Hace falta el verificador como agente,** o alcanza con controles automáticos más una persona al integrar?
6. **¿Para quién es COSA?** ¿Un desarrollador solo con varios proyectos, un estudio, un equipo grande? La respuesta cambia qué construir primero.

## Recomendaciones para el crecimiento

En orden de impacto sobre que otra persona pueda usar COSA:

1. **Separar la herramienta de la semilla.** Hoy adoptar COSA es copiar este repositorio, herramienta incluida, y cada copia queda congelada en la versión que copió. La herramienta tiene que poder instalarse y actualizarse como un paquete, y el repositorio de ejemplo quedar como plantilla mínima.
2. **Un camino de adopción en una tarde.** Un comando que, sobre un repositorio existente, proponga dominios y genere manifiestos en borrador. Sin esto la primera impresión es una lista de archivos por escribir.
3. **Un caso real documentado.** Un proyecto propio, chico, con números: cuántos paquetes, cuántos pasaron sin ayuda, cuánto costó. Vale más que cualquier explicación.
4. **Correr una versión reducida del piloto.** Aunque sean cuatro tareas en vez de doce, para tener el primer dato sobre las hipótesis.
5. **Versión en inglés** de este documento y del README. Hecha, antes del caso real que iba a esperar.
6. **Un lugar para debatir.** Activar Discussions en el repositorio o publicar esta guía como página, con las preguntas abiertas como temas.
7. **Decidir el nombre** según la tabla de arriba, y renombrar el repositorio si corresponde antes de que tenga enlaces entrantes.

## Glosario

| Término | Significado |
|---|---|
| **Capacidad** | Comportamiento invocable y verificable, con dueño |
| **Dominio** | Agrupación de reglas y responsabilidades de negocio |
| **Manifiesto** | Archivo que declara qué hace un dominio, dónde está y de quién depende |
| **Contrato** | Descripción pública de lo que promete una capacidad |
| **Paquete** | Tarea acotada y autocontenida lista para un agente |
| **Congelar** | Fijar paquete, contrato y pruebas de aceptación en un commit |
| **Oráculo** | Pruebas de aceptación protegidas contra las que se mide un parche |
| **Candidato** | Commit con el parche del implementador, pendiente de verificar |
| **Dictamen** | Resultado de la verificación: favorable, desfavorable o pendiente |
| **Escalar** | Detenerse y devolver la decisión a una persona |
| **Perfil de presupuesto** | Límites de contexto, rutas, intentos, tiempo y dinero |
| **Perímetro** | Parte del repositorio donde rige COSA |

---

Para seguir: la [especificación](../cosa/SPEC.md) tiene las reglas completas, [DECISIONES](DECISIONES.md) explica lo que hubo que resolver al implementarla, y [FASE-2](FASE-2.md) lleva el registro de lo que se está construyendo ahora.
