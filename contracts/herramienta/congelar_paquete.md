# herramienta.congelar_paquete

**Propietario:** equipo-plataforma · **Visibilidad:** pública · **Punto de entrada:** `tools/cosa/freeze.ts` → `freezePackage` · **CLI:** `cosa freeze <ID>`

Congela un paquete planificado: comprueba que esté listo, crea su rama si hace falta y registra el commit de congelamiento. Es el paso que sigue a `cosa new` y a completar el borrador. No empuja la rama ni lanza al implementador.

## Entradas y salidas

`freezePackage(root, id, { vcs? })` devuelve `{ ok, lines }`. `vcs` es la frontera con el control de versiones (por defecto `gitVcs(root)`); toda operación de versiones pasa por ella.

## Reglas, en orden

Se evalúan en este orden y la primera que no se cumple corta con `ok` falso y una sola línea. **Si alguna falla, no se crea rama, no se cambia de rama y no se registra ningún commit.** `freeze` no escribe en el árbol de trabajo; si falla la regla 8, el árbol queda como lo dejó el oráculo, y la línea dice qué cambió.

| # | Regla | Línea si no se cumple |
|---|---|---|
| 1 | Existe `cosa/packages/<id>.yaml` en el árbol de trabajo | `FALLA  No existe cosa/packages/<id>.yaml` |
| 2 | Ningún valor del paquete es un marcador | `FALLA  Quedan campos sin completar: <rutas>` |
| 3 | `cosa validate` no informa errores | `FALLA  La estructura no es conforme (<n> error(es)): corré cosa validate` |
| 4 | `base_commit` del paquete es la revisión actual (`HEAD`) | `FALLA  base_commit no es HEAD: el congelamiento tiene que ser el primer commit después de la base` |
| 5 | No hay una operación del control de versiones a medio terminar (en git: fusión, rebase, cherry-pick o revert en curso, o archivos sin resolver) | `FALLA  Hay una operación del control de versiones en curso: terminala o cancelala antes de congelar` |
| 6 | `cosa/packages/<id>.yaml` está entre los cambios sin registrar (un archivo ignorado por el control de versiones no cuenta: no entraría al commit) | `FALLA  cosa/packages/<id>.yaml no tiene cambios para congelar` |
| 7 | Todos los cambios sin registrar coinciden con `freeze_allow` de `cosa/policy.yaml` **tal como está en `HEAD`** (un cambio a la política no amplía lo que se puede congelar) | `FALLA  Cambios fuera de freeze_allow: <rutas>` |
| 8 | Correr el oráculo (`acceptance.oracle.check`) no cambia los cambios sin registrar: mismas rutas y mismo contenido antes y después | `FALLA  El oráculo <check> modificó el árbol de trabajo: <rutas>` |
| 9 | El oráculo **falla** sobre el árbol actual | `FALLA  El oráculo <check> ya pasa: no exige ningún cambio` |
| 10 | La rama actual es `cosa/<id>`, o esa rama no existe todavía | `FALLA  La rama cosa/<id> ya existe y no es la actual` |

Definiciones:

- **Marcador:** un valor de texto, en cualquier nivel del YAML, que empieza con `<` y termina con `>`, como los que deja `cosa new`. Un texto que solo *contiene* `<…>`, como `cosa new <ID> --edit <ruta>`, no es un marcador. `<rutas>` lista la ruta de cada marcador con puntos y los índices de lista como números (`goal`, `contract.input`, `acceptance.cases.0.situación`), en el orden del documento, separadas por `, `.
- **Cambios sin registrar:** archivos modificados, agregados, borrados o sin seguimiento respecto de `HEAD`, uno por archivo. Son exactamente los que entran al commit de congelamiento: los ignorados por el control de versiones (`.gitignore`, `.git/info/exclude` u otro) no son cambios sin registrar. `<rutas>` en la regla 7 lista los que no coinciden; en la regla 8, los que el oráculo agregó, borró o cambió; en orden alfabético, separados por `, `.
- **Rutas:** toda ruta, en las líneas de salida y en lo que devuelve cualquier operación de `Vcs` (`changedPaths`, `trackedFiles` y las que se agreguen), es el nombre literal del archivo relativo a la raíz, con cualquier carácter: acentos, `ñ`, espacios. Nunca entre comillas ni con escapes del control de versiones.
- **El oráculo falla:** su comando de `cosa/checks.yaml` sale con un código distinto de 0 al correrlo en la raíz del repositorio.

## Si todas se cumplen

1. Si la rama actual no es `cosa/<id>`, crea `cosa/<id>` desde `HEAD` y pasa a ella, conservando los cambios sin registrar.
2. Registra todos los cambios sin registrar en un único commit con el mensaje `<id> r<revision>: congelar paquete, contrato y oráculo`, cuyo **único** padre es `base_commit`. Nunca un commit de fusión.
3. Devuelve `ok` verdadero y estas líneas exactas:

```
  rama    cosa/<id>
  commit  <SHA completo del commit de congelamiento>
Paquete <id> r<revision> congelado. Siguiente paso: cosa run <id>
```

**Lo comprobado es lo registrado.** Las reglas 2 a 9 comprueban un estado: las rutas de los cambios sin registrar y el contenido de cada una (un borrado es contenido ausente). Ese estado se toma **una vez**, antes de correr el oráculo, y es la referencia de todo lo que sigue. Entre la comprobación y el commit solo corren dos cosas ajenas a `freeze`: el comando del oráculo (regla 8) y los hooks que el control de versiones ejecute al registrar.

**Postcondición:** `ok` verdadero garantiza que el commit de congelamiento cambia, respecto de `base_commit`, exactamente esas rutas, con exactamente ese contenido, y nada más. Se comprueba sobre el commit ya registrado. Si no se cumple (por ejemplo, un hook cambió o agregó archivos), `freeze` no anuncia el congelamiento: devuelve `ok` falso con una sola línea `FALLA  El commit <SHA completo> no coincide con lo comprobado: <rutas>; revisalo antes de seguir`, donde `<rutas>` son las que difieren, en orden alfabético. No deshace el commit ni cambia de rama: la persona decide.

Después del congelamiento, el árbol de trabajo queda limpio y `cosa scope <id>` informa `Paquete congelado, sin parche de implementación todavía.`

Para una revisión 2 o posterior, la rama `cosa/<id>` ya es la actual y `base_commit` es el candidato anterior: el congelamiento se registra en esa misma rama.

## CLI

`cosa freeze <ID>` sale con 0 si `ok` y con 1 si no. Sin `<ID>`, imprime `Uso: cosa freeze <ID>` y sale con 1. La ayuda (`cosa help`) incluye la línea de `freeze` después de la de `new`.

## Efectos y permisos

Puede crear la rama `cosa/<id>`, cambiar a ella y registrar un commit con la identidad y la firma que tenga configuradas el repositorio. Ejecuta el comando del oráculo. No empuja, no borra ramas ni reescribe historial.

## Compatibilidad

Comando nuevo. Las operaciones de `Vcs` conservan su firma. Desde la revisión 2, `changedPaths` y `trackedFiles` devuelven rutas literales (regla de **Rutas**): antes, git entregaba entre comillas y escapada toda ruta con caracteres fuera de ASCII, y `cosa scope` rechazaba como fuera de `freeze_allow` o de `write_allowlist` rutas que sí estaban permitidas. Es la única diferencia de comportamiento en otros comandos.
