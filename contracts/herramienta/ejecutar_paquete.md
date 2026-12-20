# herramienta.ejecutar_paquete

**Propietario:** equipo-plataforma · **Visibilidad:** pública · **Punto de entrada:** `tools/cosa/run.ts` → `run(root, id, opciones?)` · **CLI:** `cosa run <paquete> [--model <id>]`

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
| `cuota` | HTTP 429, `usage_limit_reached` o `rate limit`/`rate limited` (sin distinguir mayúsculas) |
| `autenticacion` | HTTP 401 o 403, `MissingCredentials` o `unauthorized` |
| `proveedor` | HTTP 500 a 599 u `overloaded` |
| `red` | `ECONNRESET`, `ENOTFOUND`, `ECONNREFUSED`, `fetch failed` o `network` |
| `tiempo` | Se agotó el tiempo que `run` le dio al runtime |
| `no_instalado` | No se encontró el ejecutable |
| `desconocido` | Ninguna de las anteriores |

El adaptador de fx busca esas señales en el campo `error` del JSON, en stderr si sale con código distinto de 0, y en la **última línea** de la respuesta final cuando contiene `API request failed`: así informa fx un corte del proveedor a mitad del trabajo, aunque salga con 0. En ese caso `ok` es falso. Un texto del agente que menciona un código HTTP o `API request failed` en otra línea no es una falla. Si hay varias señales, vale la primera fila de la tabla que coincida.

**Corte del proveedor** es `cuota`, `autenticacion`, `red` o `proveedor`: la causa es ajena al implementador. Ante un corte, `run`:

1. No registra candidato, no cuenta el intento ni su tiempo, y no escribe un registro de evidencia `.yaml`.
2. Si el runtime dejó cambios, los guarda en `.cosa/runs/<paquete>/r<revisión>-interrumpido-<NN>.patch` (`NN` de dos dígitos, el siguiente libre de esa revisión) y deja el árbol de trabajo como en `HEAD`. Revisión 2: lo que se guarda y lo que se quita se decide con las **reglas de ignorados de `HEAD`** (los `.gitignore` tal como están en `HEAD`, más `.git/info/exclude` y `core.excludesFile`), nunca con las que haya dejado el agente:
   - **Cambios del intento:** los archivos seguidos que difieren de `HEAD`, más los **archivos nuevos**: los que no existían antes del intento, no están seguidos y no están ignorados según esas reglas.
   - **Restauración:** los archivos seguidos vuelven a su contenido de `HEAD` (incluidos los `.gitignore`) y se quitan los archivos nuevos. **Nada más se borra**: ni un archivo que ya existía antes del intento, aunque el agente lo haya modificado o haya cambiado las reglas que lo ignoraban, ni nada dentro de `.cosa/`, ni un archivo nuevo que esas reglas ignoran.
   - **Orden (revisión 3): nada destructivo antes de que el parche esté a salvo.** Primero se calcula el parche completo con las reglas de `HEAD`, sin modificar el árbol; se escribe en el siguiente nombre libre y se comprueba que lo escrito sea un archivo regular con exactamente ese contenido. Recién entonces se restaura. Un nombre **libre** es uno donde no hay ninguna entrada: un archivo, una carpeta o un enlace, aunque esté roto, lo ocupan.
   - Si el parche no se puede escribir o comprobar, **el árbol no se toca**: queda como lo dejó el agente, y la línea del parche se reemplaza por `  no se pudo guardar el parche (<motivo>): el árbol quedó como lo dejó el agente`. El intento igual no cuenta. El archivo empieza con líneas de comentario (`# `) con el runtime, el modelo, `kind`, `detail`, tokens y minutos, seguidas del parche; `git apply` sobre `HEAD` reproduce los cambios, incluidos archivos nuevos y binarios.
3. Termina con decisión `bloqueado` (código 1) y estas líneas al final, en orden:

```
INTERRUMPIDO: <frase>
  parche a medias guardado en .cosa/runs/<paquete>/r<revisión>-interrumpido-<NN>.patch   ← solo si hubo cambios y se guardó
El intento no cuenta. <acción>
```

| `kind` | `<frase>` | `<acción>` |
|---|---|---|
| `cuota` | `el proveedor de <runtime> alcanzó su límite de uso (<detail>)` | `Volvé a correr cosa run <paquete> cuando se renueve la cuota.` |
| `autenticacion` | `el proveedor de <runtime> rechazó las credenciales (<detail>)` | `Revisá el inicio de sesión de <runtime> y volvé a correr cosa run <paquete>.` |
| `red` | `no se pudo conectar con el proveedor de <runtime> (<detail>)` | `Revisá la conexión y volvé a correr cosa run <paquete>.` |
| `proveedor` | `el proveedor de <runtime> falló (<detail>)` | `Volvé a correr cosa run <paquete> más tarde.` |

`<runtime>` es el `name` del `Runner`. Las demás fallas (`tiempo`, `no_instalado`, `desconocido`) siguen como antes: sin cambios, `bloqueado` con `El runtime "<runtime>" falló sin producir cambios: <detail>`; con cambios, el intento cuenta. En todo registro de evidencia, `runtime.error` es `detail` (o `null`) y `runtime.failure` es `kind` (o `null`).

## Efectos

- Crea revisiones en la rama actual, una por intento con cambios.
- Escribe un registro de evidencia por intento en `.cosa/runs/<paquete>/`, fuera del control de versiones, y el parche de cada intento interrumpido por un corte del proveedor.
- Ante un corte del proveedor con cambios, restaura el árbol de trabajo a `HEAD` después de guardarlos.
- Ejecuta el runtime de agentes, que puede leer y editar el árbol de trabajo y correr comandos.

## Límites conocidos

No hace cumplir `usd_max`: fx no informa costo. Registra tokens cuando el runtime los informa.

## Compatibilidad

Los nombres de las decisiones y los códigos de salida no cambian sin una revisión aprobada.
