# Semilla COSA v0.1

**Español** · [English](docs/README.en.md)

Repositorio de partida para desarrollar software con una arquitectura orientada al contexto: un agente encuentra, entiende y modifica una capacidad leyendo un subconjunto acotado del código, y CI comprueba que el mapa del sistema sigue siendo verdadero.

**¿Primera vez acá?** Empezá por [la guía de COSA](docs/COSA.md): explica la idea con ejemplos, sin jerga.

La herramienta `cosa` es un dominio más del repositorio y se construye con su propio flujo: un paquete congelado, un agente implementador lanzado con [fx](https://fx.sh) y una verificación independiente. Ver [Autoconstrucción](#autoconstrucción).

Implementa la conformidad mínima de la sección 10 de [`cosa/SPEC.md`](cosa/SPEC.md): índice raíz, manifiestos y contratos versionados, validación de dependencias, perfil de presupuestos, paquetes de trabajo congelados y controles de CI. Trae un sistema de ejemplo con tres dominios y un paquete (`COT-014`) recorrido de punta a punta en el historial de git.

## Empezar

```sh
bun install
bun run dev                                              # la página que explica COSA, en el primer puerto libre
bun run cosa tree                                        # el mapa
bun run cosa context pedidos.cotizacion.calcular_total   # qué leer para tocar una capacidad
bun run cosa validate                                    # estructura conforme
bun test                                                 # oráculos, pruebas de trabajo y pruebas de la herramienta
```

Los agentes entran por [`AGENTS.md`](AGENTS.md). `CLAUDE.md` lo importa.

## Estructura

```text
AGENTS.md                 Protocolo de descubrimiento y reglas para agentes
CLAUDE.md                 Particularidades de Claude Code (el rol está en cosa/roles/principal.md)
.claude/                  Hook que aplica esos límites antes de cada edición y commit
cosa/
  SPEC.md                 Especificación COSA v0.1
  index.yaml              Índice raíz: dominios, responsabilidades, manifiestos
  checks.yaml             Registro: identificador de comprobación → comando y rutas
  policy.yaml             Rutas protegidas y rutas permitidas al congelar
  budgets.yaml            Perfiles de presupuesto versionados
  exceptions.yaml         Excepciones heredadas con responsable y vencimiento
  packages/               Paquetes de trabajo congelados + TEMPLATE.yaml
  roles/                  Instrucciones de agente principal, planificador, implementador y verificador
  evidence/               Registros por intento de los paquetes integrados
  schemas/                Esquemas JSON de índice, manifiesto, paquete y evidencia
manifests/                Un manifiesto por dominio
contracts/                Contratos públicos de las capacidades
src/                      Implementación, según las convenciones del lenguaje
tests/acceptance/         Oráculos protegidos
tests/unit/               Pruebas de trabajo editables
apps/web/                 Página que explica COSA (se levanta con `bun run dev`)
turbo.json                Tareas del monorepo, con la interfaz de terminal de Turborepo
tools/cosa/               Herramienta cosa (dominio `herramienta`): validar, descubrir, ejecutar y verificar
.cosa/runs/               Evidencia por intento (fuera del control de versiones)
docs/COSA.md              Guía para personas: qué es COSA y cómo funciona, con ejemplos
docs/DECISIONES.md        Qué resolvió la semilla donde la especificación deja libertad
docs/FASE-2.md            Objetivo, protocolo, registro de paquetes y pendientes de la fase actual
```

## El flujo, con el ejemplo

**definir → descubrir y planificar → congelar paquete → implementar → verificar → integrar**

El paquete `COT-014` ("aplicar un descuento válido antes de devolver el total") quedó registrado en tres commits etiquetados:

| Etiqueta | Qué contiene |
|---|---|
| `cot-014-base` | La semilla con `calcular_total` todavía sin descuento |
| `cot-014-paquete` | Congelamiento: el paquete, el contrato aprobado y los casos nuevos del oráculo, nada más |
| `cot-014-candidato` | Parche del implementador dentro de `write_allowlist` |

```sh
git log --oneline
git diff cot-014-paquete cot-014-candidato --stat         # el parche: tres rutas
bun run cosa scope COT-014 --head cot-014-candidato       # control Alcance
git checkout -q cot-014-paquete                           # sobre el congelamiento...
bun test tests/acceptance/pedidos/cotizacion              # ...el oráculo falla por la razón esperada
git checkout -q main                                      # volver
```

## Monorepo

El repositorio es un monorepo de Bun con [Turborepo](https://turborepo.com). Cada carpeta de `apps/` es una aplicación con su propio `package.json`.

```sh
bun run dev      # corre la tarea dev de todas las aplicaciones, con la interfaz de terminal de Turborepo
```

- **`apps/web`** sirve la página de `apps/web/public/` en el puerto 3000 o, si está ocupado, en el siguiente libre. La dirección aparece en el panel de la tarea. Para fijar otro punto de partida: `PORT=4000 bun run dev`.
- **Para agregar una aplicación:** crear `apps/<nombre>/package.json` con un script `dev` y correr `bun install`. Turborepo la toma sola.
- **En la interfaz:** flechas para cambiar de tarea, `Enter` para interactuar con ella y `Ctrl+C` para salir.

`apps/` está declarado fuera del perímetro de COSA en `cosa/index.yaml`: no se le exigen manifiestos ni contratos. La herramienta sigue en `tools/cosa/` y se usa igual que antes con `bun run cosa`.

## Autoconstrucción

`cosa run` y `cosa verify` cierran el flujo con agentes. El runtime es [fx](https://fx.sh) (`fx ask --json`), detrás de la interfaz `Runner` de `tools/cosa/runner.ts`.

```sh
curl -fsSL https://fx.sh/setup.sh | bash && fx login   # una vez
git checkout cosa/COSA-001                              # rama con un paquete congelado
bun run cosa run COSA-001 --model <id>                  # implementar → controlar → reparar o escalar
bun run cosa verify COSA-001 --model <id>               # checkout limpio + dictamen independiente
```

| Paso | Qué hace | Termina en |
|---|---|---|
| `cosa run` | Lanza una sesión nueva del implementador por intento, registra su parche como una revisión, corre los `ci_checks` del paquete y, si alguno falla, le devuelve el control fallido con su salida | `verificar` (0), `bloqueado` (1) o `escalar` (2) |
| `cosa verify` | Crea un checkout limpio del candidato y otro de la revisión de congelamiento, corre los controles con la herramienta del congelamiento y pide un dictamen a un agente en otra sesión | `favorable` (0), `desfavorable` (1) o `pendiente` (2) |

Tres reglas sostienen que la herramienta pueda cambiarse a sí misma:

1. **La herramienta es un dominio.** `manifests/herramienta.yaml` declara sus capacidades, con contrato en `contracts/herramienta/` y oráculo en `tests/acceptance/herramienta/`.
2. **El candidato no se evalúa con su propia herramienta.** `cosa verify` toma los controles y el registro de comprobaciones de la revisión de congelamiento. Un parche que anule `cosa scope` igual se mide con el `cosa scope` anterior.
3. **El presupuesto es del paquete.** Intentos y tiempo se leen de la evidencia en `.cosa/runs/`, así que relanzar `cosa run` no los reinicia.

La rama `cosa/COSA-001` trae el primer paquete pensado para que lo construya un agente: el comando `cosa impact`.

## Controles de la sección 7

| Control | En esta semilla |
|---|---|
| Alcance | `cosa scope`: rutas del parche dentro de `write_allowlist`, rutas protegidas intactas, paquete congelado en el primer commit después de la base |
| Estructura | `cosa validate`: esquemas, referencias, cruces declarados, puntos de entrada públicos, grafo acíclico entre hermanos, excepciones vigentes, paquetes |
| Construcción | `bunx tsc --noEmit` |
| Contrato | `tests/acceptance/`, resuelto por `cosa/checks.yaml` |
| Regresión | `bun test` |
| Seguridad | `cosa secrets`: patrones básicos de secretos. Mínimo, a reemplazar |
| Evidencia | `cosa run` y `cosa verify` escriben un registro por intento en `.cosa/runs/<paquete>/` |

## Usarla para un sistema propio

1. Borrar los dominios de ejemplo (`pedidos` y `promociones`): sus carpetas en `src/`, `contracts/`, `tests/acceptance/` y `tests/unit/`, sus manifiestos, sus entradas en `cosa/index.yaml` y `cosa/checks.yaml`, y `cosa/packages/COT-014.yaml`. Conservar el dominio `herramienta`. El oráculo `tests/acceptance/herramienta/discover.test.ts` usa esos dominios como datos: adaptarlo a los propios.
2. Escribir `cosa/index.yaml` con los dominios reales y un manifiesto por dominio.
3. Ajustar `cosa/budgets.yaml` al modelo elegido y subir la versión del perfil.
4. Si el código no es TypeScript o JavaScript, adaptar la detección de imports en `tools/cosa/validate.ts`. El resto de la herramienta no depende del lenguaje.
5. Si no usás git, implementar la interfaz `Vcs` de `tools/cosa/vcs.ts` para tu sistema de control de versiones. Es el único lugar donde la herramienta habla con git.
6. Proteger en el hosting las rutas de `cosa/policy.yaml` (ramas protegidas, CODEOWNERS): la herramienta comprueba qué cambió, no quién lo cambió.
7. Para adoptar COSA en una parte de un repositorio existente, declarar el resto en `perimeter.outside` del índice y registrar las infracciones heredadas en `cosa/exceptions.yaml`.

## Qué no trae

- Límite de costo. `cosa run` hace cumplir intentos y tiempo, pero fx no informa costo, así que `usd_max` queda declarado sin controlar. Los tokens se registran cuando el runtime los informa.
- Planificador automático. Los paquetes los prepara y congela una persona o un agente principal; `cosa run` empieza desde un paquete ya congelado.
- Conteo del contexto por llamada. `cosa context` estima el paquete antes de lanzarlo; lo que el agente abre durante la sesión no se mide.
- El arnés del piloto comparativo de la sección 9. Esta semilla es la base B de ese diseño; no aporta resultados empíricos.
- Verificación de cruces no estáticos (eventos, datos compartidos, configuración, carga dinámica). Se pueden declarar en el manifiesto, pero la herramienta solo observa imports relativos.

## Recomendaciones para el crecimiento

Para este repositorio en particular:

1. **Sacar la herramienta a un paquete instalable.** Mientras viva en `tools/cosa/`, cada proyecto que copie la semilla se queda con una copia que no se actualiza.
2. **Convertir el ejemplo en plantilla.** Marcar el repositorio como *template* en GitHub y dejar los dominios `pedidos` y `promociones` en una carpeta de ejemplo que se borre con un comando.
3. **Versionar con etiquetas.** `v0.1.0` para el estado actual; así un paquete o un artículo puede citar una versión fija.
4. **Mover la herramienta a `packages/cosa`** ahora que el repositorio es un monorepo. Es el paso previo a publicarla como paquete instalable.
5. **Agregar `CONTRIBUTING.md`** de una página: cómo proponer un cambio a la herramienta (con un paquete) y cómo proponer uno a la especificación (en `docs/DECISIONES.md`).

Las recomendaciones sobre el proyecto en general están en [la guía](docs/COSA.md#recomendaciones-para-el-crecimiento).

## Licencia

- **Código, esquemas, configuración y pruebas:** [MIT](LICENSE).
- **Especificación y documentación** (`cosa/SPEC.md`, `README.md`, `AGENTS.md`, `docs/`, `cosa/roles/`, `contracts/`): [CC BY 4.0](LICENSE-docs). Se puede compartir y adaptar con atribución a Eduardo Leiva.
