# herramienta.ejecutar_paquete

**Propietario:** equipo-plataforma · **Visibilidad:** pública · **Punto de entrada:** `tools/cosa/run.ts` → `run(root, id, opciones?)` · **CLI:** `cosa run <paquete> [--runtime <fx|opencode>] [--model <id>]`

Ciclo **implementar → controlar → reparar o escalar** para un paquete congelado.

## Entradas

Identificador de paquete y, opcionalmente, modelo, runtime de agentes (`Runner`, por defecto fx) y `Vcs` (por defecto git).

## Salida

`{ ok, decision, lines }` con `decision`:

| Decisión | Significado | Código de salida |
|---|---|---|
| `verificar` | Todos los controles de `ci_checks` aprobaron | 0 |
| `bloqueado` | No se pudo empezar o el runtime falló sin producir cambios | 1 |
| `escalar` | Presupuesto agotado o causa repetida. El candidato queda sin integrar | 2 |

## Invariantes

- No arranca con el árbol de trabajo sucio ni si `comprobar_alcance` falla antes de empezar.
- Cada intento lanza una sesión nueva del runtime, registra el parche como una revisión y corre todos los controles de `acceptance.ci_checks`.
- Un control fallido vuelve al implementador con el identificador del control y el final de su salida.
- Escala si los mismos controles fallan después de una reparación, o si se agotan `attempts_max` o `minutes_max` del perfil.
- El presupuesto es del paquete y su revisión: los intentos y el tiempo de invocaciones anteriores cuentan.
- Un fallo del runtime sin cambios en el árbol no consume intentos ni deja evidencia. Un **corte del proveedor** (ver **Fallas del runtime**) nunca consume intentos, haya o no cambios.
- Un control con fallo de infraestructura se repite una vez sin generar otro parche.

## Fallas del runtime

Revisión de `COSA-009`. Cada `AgentRun` con `ok` falso trae `failure: { kind, detail }`. `detail` es el texto del runtime o del proveedor que explica la falla, nunca vacío ni `error desconocido` si el runtime dio algún texto; `kind` es uno de:

| `kind` | Cuándo (adaptador de fx) |
|---|---|
| `cuota` | HTTP 429, `usage_limit_reached`, `rate limit`/`rate limited` o `rate-limited` (sin distinguir mayúsculas) |
| `autenticacion` | HTTP 401 o 403, `MissingCredentials` o `unauthorized` |
| `proveedor` | HTTP 500 a 599, `overloaded` o `DEGRADED` |
| `red` | `ECONNRESET`, `ENOTFOUND`, `ECONNREFUSED`, `fetch failed` o `network` |
| `tiempo` | Se agotó el tiempo que `run` le dio al runtime |
| `no_instalado` | No se encontró el ejecutable |
| `desconocido` | Ninguna de las anteriores |

El adaptador de fx busca esas señales en el campo `error` del JSON, en stderr si sale con código distinto de 0, y en la **última línea** de la respuesta final cuando contiene `API request failed`: así informa fx un corte del proveedor a mitad del trabajo, aunque salga con 0. En ese caso `ok` es falso. Un texto del agente que menciona un código HTTP o `API request failed` en otra línea no es una falla. Si hay varias señales, vale la primera fila de la tabla que coincida.

**Corte del proveedor** es `cuota`, `autenticacion`, `red` o `proveedor`: la causa es ajena al implementador. Ante un corte, `run`:

1. No registra candidato, no cuenta el intento ni su tiempo, y no escribe un registro de evidencia `.yaml`.
2. Si el runtime dejó cambios, los guarda con el **stash del control de versiones** (revisión 4), sin código propio de restauración. En git es `git stash push --include-untracked --message "cosa <paquete> r<revisión> intento interrumpido (<kind>)"`; si en ese momento `.cosa/` no está ignorado (el agente cambió las reglas), se agrega `-- . ':(exclude).cosa'`. (Con `.cosa/` ignorado, esa exclusión hace fallar a git después de crear el stash.)
   - El stash guarda el índice y el árbol de trabajo por separado, y los archivos nuevos sin seguimiento que no estén ignorados; después deja el árbol y el índice como en `HEAD`. `git stash apply --index stash@{0}` reproduce exactamente el índice y el árbol que dejó el agente.
   - Nada dentro de `.cosa/` entra al stash ni se toca, aunque el agente haya cambiado las reglas que lo ignoran. Los archivos ignorados no se tocan.
   - Si el stash no se puede crear, **el árbol no se toca**: queda como lo dejó el agente. Si se creó pero el árbol no quedó limpio (sin contar ignorados), se informa el stash y que el árbol hay que revisarlo.
3. Termina con decisión `bloqueado` (código 1) y estas líneas al final, en orden:

```
INTERRUMPIDO: <frase>
  <línea del stash>   ← solo si hubo cambios
El intento no cuenta. <acción>
```

`<línea del stash>` es una de:

- `  cambios del intento guardados en stash@{0} (cosa <paquete> r<revisión> intento interrumpido (<kind>)); recuperalos con git stash apply --index stash@{0}`
- `  cambios del intento guardados en stash@{0} (cosa <paquete> r<revisión> intento interrumpido (<kind>)), pero el árbol no quedó limpio: revisalo antes de volver a correr cosa run <paquete>`
- `  no se pudo guardar los cambios en un stash (<motivo>): el árbol quedó como lo dejó el agente`

| `kind` | `<frase>` | `<acción>` |
|---|---|---|
| `cuota` | `el proveedor de <runtime> alcanzó su límite de uso (<detail>)` | `Volvé a correr cosa run <paquete> cuando se renueve la cuota.` |
| `autenticacion` | `el proveedor de <runtime> rechazó las credenciales (<detail>)` | `Revisá el inicio de sesión de <runtime> y volvé a correr cosa run <paquete>.` |
| `red` | `no se pudo conectar con el proveedor de <runtime> (<detail>)` | `Revisá la conexión y volvé a correr cosa run <paquete>.` |
| `proveedor` | `el proveedor de <runtime> falló (<detail>)` | `Volvé a correr cosa run <paquete> más tarde.` |

`<runtime>` es el `name` del `Runner`. Las demás fallas (`tiempo`, `no_instalado`, `desconocido`) siguen como antes: sin cambios, `bloqueado` con `El runtime "<runtime>" falló sin producir cambios: <detail>`; con cambios, el intento cuenta. En todo registro de evidencia, `runtime.error` es `detail` (o `null`) y `runtime.failure` es `kind` (o `null`).

## Runtime opencode

Revisión de `COSA-012`. `opencodeRunner(binary?)` en `tools/cosa/runner.ts` es un segundo `Runner`, con `name` igual a `opencode`. `binary` es por defecto `COSA_OPENCODE` o, si no está definida, `opencode`. Sirve para modelos de OpenRouter (`openrouter/<modelo>`, con la clave en `OPENROUTER_API_KEY`) y de Ollama (`ollama/<modelo>`).

**Invocación.** Ejecuta, en `cwd`, exactamente `<binary> run --format json -m <model> <prompt>`, con la entrada estándar vacía y cerrada, y el tiempo límite `timeoutMs`. El entorno es el del proceso más `OPENCODE_CONFIG_CONTENT`, un JSON con:

- `permission`: `{ "edit": "allow", "bash": "allow", "external_directory": "deny" }`.
- Si `model` empieza con `ollama/`, además `provider.ollama`: `{ "npm": "@ai-sdk/openai-compatible", "options": { "baseURL": <COSA_OLLAMA_URL o http://localhost:11434/v1> }, "models": { <model sin "ollama/">: {} } }`. Con otro prefijo no hay clave `provider`.

Sin `model`, no ejecuta nada: `ok` falso, `failure.kind` `desconocido` y `failure.detail` `opencode necesita un modelo, por ejemplo openrouter/qwen/qwen3-coder`.

**Lectura.** La salida estándar tiene un evento JSON por línea; las líneas que no son JSON se ignoran.

| Campo de `AgentRun` | De dónde sale |
|---|---|
| `output` | `part.text` del último evento `text` (vacío si no hay) |
| `session` | `sessionID` del primer evento que lo tenga |
| `model` | El `model` pedido |
| `steps` | Cantidad de eventos `step_finish` |
| `toolCalls` | Cantidad de eventos `tool_use` |
| `tokens.input` | Suma de `part.tokens.input + part.tokens.cache.read` de los `step_finish` (`null` si no hay ninguno) |
| `tokens.output` | Suma de `part.tokens.output` de los `step_finish` (`null` si no hay ninguno) |
| `costUsd` | Suma de `part.cost` de los `step_finish` (`null` si ninguno trae un número) |

**Fallas.** `ok` es verdadero solo si el proceso sale con 0 y no hubo eventos `error`. Cada evento `error` da un texto: `HTTP <error.data.statusCode> · <error.data.message>` si trae `statusCode`, o `<error.data.message>` si no (o `error.name` si no hay mensaje). La falla se clasifica con la tabla de arriba sobre esos textos, en orden, y después sobre stderr. Si nada coincide, `desconocido` con el primer texto, o el final de stderr, o `opencode terminó con código <n>`. Sin ejecutable: `no_instalado` con `No se encontró "<binary>". Instalar opencode (npm install -g opencode-ai) o definir COSA_OPENCODE.`. Tiempo agotado: `tiempo`. Un corte del proveedor se trata igual que con fx.

**CLI.** `cosa run` y `cosa verify` aceptan `--runtime <fx|opencode>`; sin la opción, fx (como hasta ahora). Antes de hacer nada, y con código 1:

- Un runtime que no es `fx` ni `opencode`: `Runtime desconocido "<valor>": usá fx u opencode`.
- `--runtime opencode` sin `--model`: `--runtime opencode necesita --model <proveedor/modelo>`.

La ayuda cambia las líneas de `run` y `verify` por:

```
  cosa run <paquete> [--runtime R] [--model M]
                                  Lanza al implementador (fx u opencode) y repara o escala según el presupuesto
  cosa verify <paquete> [--head R] [--runtime R] [--model M] [--no-agent]
                                  Verificación independiente en checkout limpio, con dictamen
```

**Evidencia.** Con opencode, cada registro, de `run` y de `verify`, lleva `runtime.name` `opencode`, el `model` pedido, `tokens`, `cost_usd` como arriba, y `runtime.error` y `runtime.failure` como en cualquier runtime. La clave de OpenRouter no se lee ni se registra: llega a opencode por el entorno.

## Efectos

- Crea revisiones en la rama actual, una por intento con cambios.
- Escribe un registro de evidencia por intento en `.cosa/runs/<paquete>/`, fuera del control de versiones.
- Ante un corte del proveedor con cambios, los guarda en un stash del control de versiones, que deja el árbol como en `HEAD`.
- Ejecuta el runtime de agentes, que puede leer y editar el árbol de trabajo y correr comandos.

## Límites conocidos

No hace cumplir `usd_max`: fx no informa costo. Registra tokens cuando el runtime los informa.

## Compatibilidad

Los nombres de las decisiones y los códigos de salida no cambian sin una revisión aprobada.
