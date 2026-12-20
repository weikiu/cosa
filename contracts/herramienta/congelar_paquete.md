# herramienta.congelar_paquete

**Propietario:** equipo-plataforma · **Visibilidad:** pública · **Punto de entrada:** `tools/cosa/freeze.ts` → `freezePackage` · **CLI:** `cosa freeze <ID>`

Congela un paquete planificado: comprueba que esté listo, crea su rama si hace falta y registra el commit de congelamiento. Es el paso que sigue a `cosa new` y a completar el borrador. No empuja la rama ni lanza al implementador.

## Entradas y salidas

`freezePackage(root, id, { vcs? })` devuelve `{ ok, lines }`. `vcs` es la frontera con el control de versiones (por defecto `gitVcs(root)`); toda operación de versiones pasa por ella.

## Reglas, en orden

Se evalúan en este orden y la primera que no se cumple corta con `ok` falso y una sola línea. **Si alguna falla, no se crea rama, no se cambia de rama y no se registra ningún commit.** `freeze` no escribe en el árbol de trabajo; si falla la regla 8, el árbol queda como lo dejó el oráculo, y la línea dice qué cambió.

| # | Regla | Línea si no se cumple |
|---|---|---|
| 1 | Existe `cosa/packages/<id>.yaml` en el árbol de trabajo y es un **archivo regular**, leído sin seguir enlaces (regla de **Rutas**). Todo lo que `freeze` lee del paquete sale de esa misma entrada, la que se registra | Si no existe: `FALLA  No existe cosa/packages/<id>.yaml`. Si existe pero no es un archivo regular (por ejemplo, un enlace): `FALLA  cosa/packages/<id>.yaml no es un archivo regular` |
| 2 | Ningún valor del paquete es un marcador | `FALLA  Quedan campos sin completar: <rutas>` |
| 3 | `cosa validate` no informa errores | `FALLA  La estructura no es conforme (<n> error(es)): corré cosa validate` |
| 4 | `base_commit` del paquete es la revisión actual (`HEAD`) | `FALLA  base_commit no es HEAD: el congelamiento tiene que ser el primer commit después de la base` |
| 5 | No hay una operación del control de versiones a medio terminar (en git: fusión, rebase, cherry-pick o revert en curso, o archivos sin resolver) | `FALLA  Hay una operación del control de versiones en curso: terminala o cancelala antes de congelar` |
| 6 | `cosa/packages/<id>.yaml` está entre los cambios sin registrar (un archivo ignorado por el control de versiones no cuenta: no entraría al commit) | `FALLA  cosa/packages/<id>.yaml no tiene cambios para congelar` |
| 7 | Todos los cambios sin registrar coinciden con `freeze_allow` de `cosa/policy.yaml` **tal como está en `HEAD`** (un cambio a la política no amplía lo que se puede congelar) | `FALLA  Cambios fuera de freeze_allow: <rutas>` |
| 8 | Correr el oráculo (`acceptance.oracle.check`) no cambia el estado comprobado. Después del oráculo se comprueba de nuevo **todo el estado del control de versiones** (ver **Estado del control de versiones**): ninguna referencia cambió y no hay ninguna operación en curso; y después, los cambios sin registrar (mismas rutas y mismas entradas, tipo y contenido, antes y después), que cubren las reglas 6 y 7 | Si cambió `HEAD`, la rama, o quedó una operación en curso: `FALLA  El oráculo <check> cambió el estado del control de versiones: revisalo antes de congelar`. Si no, y cambiaron entradas: `FALLA  El oráculo <check> modificó el árbol de trabajo: <rutas>` |
| 9 | El oráculo **falla** sobre el árbol actual | `FALLA  El oráculo <check> ya pasa: no exige ningún cambio` |
| 10 | La rama actual es `cosa/<id>`, o esa rama no existe todavía | `FALLA  La rama cosa/<id> ya existe y no es la actual` |

Definiciones:

- **Marcador:** un valor de texto, en cualquier nivel del YAML, que empieza con `<` y termina con `>`, como los que deja `cosa new`. Un texto que solo *contiene* `<…>`, como `cosa new <ID> --edit <ruta>`, no es un marcador. `<rutas>` lista la ruta de cada marcador con puntos y los índices de lista como números (`goal`, `contract.input`, `acceptance.cases.0.situación`), en el orden del documento, separadas por `, `.
- **Cambios sin registrar:** archivos modificados, agregados, borrados o sin seguimiento respecto de `HEAD`, uno por archivo. Son exactamente los que entran al commit de congelamiento: los ignorados por el control de versiones (`.gitignore`, `.git/info/exclude` u otro) no son cambios sin registrar. `<rutas>` en la regla 7 lista los que no coinciden; en la regla 8, los que el oráculo agregó, borró o cambió; en orden alfabético, separados por `, `.
- **Rutas:** toda ruta, en las líneas de salida y en lo que devuelve cualquier operación de `Vcs` (`changedPaths`, `trackedFiles` y las que se agreguen), es el nombre literal del archivo relativo a la raíz, con cualquier carácter: acentos, `ñ`, espacios. Nunca entre comillas ni con escapes del control de versiones.
- **Rama:** una rama se identifica siempre por su referencia completa (en git, `refs/heads/cosa/<id>`), nunca por un nombre abreviado que el control de versiones pueda desambiguar de otra forma. "La rama actual es `cosa/<id>`" significa que la revisión actual está en esa referencia; "la rama existe" significa que existe esa referencia. Una etiqueta u otra referencia con el mismo nombre no cambia ninguna regla ni el resultado, y el congelamiento se registra en la rama, nunca en otra referencia.
- **Estado del control de versiones:** la revisión actual (`HEAD`) tal como está escrita, sin resolver cadenas (en git: la referencia a la que apunta directamente, o el commit si está separada), más **todas** las referencias del repositorio (ramas, etiquetas y cualquier otra), cada una con su valor tal como está escrito: el commit al que apunta, o la referencia a la que apunta si es simbólica, sin seguirla. Una referencia agregada, borrada o con otro valor es un cambio, aunque al resolverla se llegue al mismo commit. La **rama actual** es la referencia a la que `HEAD` apunta directamente.
- **El oráculo falla:** su comando de `cosa/checks.yaml` sale con un código distinto de 0 al correrlo en la raíz del repositorio.

## Si todas se cumplen

1. Si la rama actual no es `cosa/<id>`, crea `cosa/<id>` desde `HEAD` y pasa a ella, conservando los cambios sin registrar.
2. Registra todos los cambios sin registrar en un único commit con el mensaje `<id> r<revision>: congelar paquete, contrato y oráculo`, cuyo **único** padre es `base_commit`. Nunca un commit de fusión. El commit se registra **sin ejecutar ningún hook** del control de versiones (en git: ni `pre-commit`, ni `prepare-commit-msg`, ni `commit-msg`, ni los que se configuren con `core.hooksPath`): ningún programa ajeno puede cambiar qué entra al commit ni su mensaje. La firma no es un hook: se aplica según la configuración del repositorio.
3. Devuelve `ok` verdadero y estas líneas exactas:

```
  rama    cosa/<id>
  commit  <SHA completo del commit de congelamiento>
Paquete <id> r<revision> congelado. Siguiente paso: cosa run <id>
```

**Lo comprobado es lo registrado.** Las reglas 2 a 9 comprueban un estado: las rutas de los cambios sin registrar y la **entrada** de cada una. La entrada es el tipo (archivo regular, archivo ejecutable o enlace simbólico) más su contenido: los bytes del archivo, o el destino del enlace tal como está escrito, sin seguirlo. La entrada de una ruta se lee **sin seguir ningún enlace en ningún tramo de la ruta**, igual que el control de versiones: si una carpeta intermedia es un enlace simbólico, la ruta que pasa por ella no existe (entrada ausente), y el enlace es una entrada propia con su destino. Un borrado es entrada ausente. Un archivo y un enlace que lleva a un archivo con el mismo texto son entradas distintas, y también lo son el mismo archivo con y sin permiso de ejecución. Ese estado, junto con la revisión actual y la rama actual, se toma **una vez**, antes de correr el oráculo, y es la referencia de todo lo que sigue. Entre la comprobación y el commit, lo único ajeno a `freeze` que corre es el comando del oráculo (regla 8), porque el commit no ejecuta hooks.

**Postcondición:** `ok` verdadero garantiza que el commit de congelamiento cambia, respecto de `base_commit`, exactamente esas rutas, con exactamente esas entradas (tipo y contenido), y nada más, y que su mensaje es exactamente el indicado. Se comprueba sobre el commit ya registrado, como red de seguridad. Si no se cumple, `freeze` no anuncia el congelamiento: devuelve `ok` falso con una sola línea `FALLA  El commit <SHA completo> no coincide con lo comprobado: <rutas>; revisalo antes de seguir`, donde `<rutas>` son las que difieren, en orden alfabético; si solo difiere el mensaje, `<rutas>` es `mensaje`. No deshace el commit ni cambia de rama: la persona decide.

Después del congelamiento, el árbol de trabajo queda limpio y `cosa scope <id>` informa `Paquete congelado, sin parche de implementación todavía.`

Para una revisión 2 o posterior, la rama `cosa/<id>` ya es la actual y `base_commit` es el candidato anterior: el congelamiento se registra en esa misma rama.

## CLI

`cosa freeze <ID>` sale con 0 si `ok` y con 1 si no. Sin `<ID>`, imprime `Uso: cosa freeze <ID>` y sale con 1. La ayuda (`cosa help`) incluye la línea de `freeze` después de la de `new`.

## Efectos y permisos

Puede crear la rama `cosa/<id>`, cambiar a ella y registrar un commit con la identidad y la firma que tenga configuradas el repositorio. Ejecuta el comando del oráculo. No empuja, no borra ramas ni reescribe historial.

## Compatibilidad

Comando nuevo. Las operaciones de `Vcs` conservan su firma. Desde la revisión 2, `changedPaths` y `trackedFiles` devuelven rutas literales (regla de **Rutas**): antes, git entregaba entre comillas y escapada toda ruta con caracteres fuera de ASCII, y `cosa scope` rechazaba como fuera de `freeze_allow` o de `write_allowlist` rutas que sí estaban permitidas. Es la única diferencia de comportamiento en otros comandos.
