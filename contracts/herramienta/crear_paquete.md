# herramienta.crear_paquete

**Propietario:** equipo-plataforma · **Visibilidad:** pública · **Punto de entrada:** `tools/cosa/new.ts` → `newPackage` · **CLI:** `cosa new <ID> --capability <capacidad> --edit <ruta> [--edit <ruta>…]`

Arma el borrador de un paquete para que quien planifica escriba solo lo que pide criterio. Completa lo mecánico y deja marcado lo demás. No congela, no valida y no crea ramas.

## Entradas y salidas

`newPackage(root, id, { capability, edits, vcs? })` devuelve `{ ok, lines }`.

- `id`: identificador del paquete nuevo.
- `capability`: capacidad principal; debe existir en algún manifiesto del índice.
- `edits`: rutas editables, en el orden dado. Entre una y `editable_paths_max` del perfil `economico` de `cosa/budgets.yaml`.

Con `D` = dominio propietario de la capacidad y `C` = su carpeta de oráculos, que es el identificador de `D` con cada punto cambiado por `/` (por ejemplo, `pedidos.cotizacion` → `pedidos/cotizacion`), la entrada válida crea o modifica exactamente tres archivos:

1. **`cosa/packages/<id>.yaml`**, con estos valores exactos:
   - `id: <id>`, `revision: 1`, `base_commit`: el SHA completo de `HEAD`
   - `domain: D`, `capability: <capability>`
   - `read_first`: el manifiesto de `D`, el contrato de la capacidad y el oráculo `tests/acceptance/C/<id>.test.ts`, en ese orden
   - `write_allowlist`: `edits`, en el orden dado
   - `acceptance.oracle.check: paquete.<id>`
   - `acceptance.ci_checks: [scope, manifests, paquete.<id>, regression, security]`
   - `acceptance.commands.local: bun test tests/acceptance/C/<id>.test.ts`
   - `acceptance.commands.ci: bunx tsc --noEmit && bun run cosa validate && bun run cosa secrets && bun test && bun run cosa scope <id>`
   - `budgets: economico@1`
   - `deliver: [parche, comprobaciones ejecutadas, resultados, límites alcanzados]`
   - `stop_if: [contrato contradictorio, ruta adicional, dependencia no autorizada, límite agotado]`
   - Los campos que piden criterio (`goal`, `out_of_scope`, `work_test.reason`, `reuse`, `contract`, `preserve`, `allowed_operations`, `acceptance.cases`, `setup`) llevan un texto entre `<` y `>` que dice qué completar. Todo el archivo es YAML válido.
2. **`tests/acceptance/C/<id>.test.ts`**: su primera línea es exactamente `// ORÁCULO PROTEGIDO de paquete.<id>.` y contiene al menos un `test.todo`, de modo que `bun test` lo acepta sin fallar mientras está vacío.
3. **`cosa/checks.yaml`**: se agrega al final la entrada `paquete.<id>` con `kind: acceptance`, `command: bun test tests/acceptance/C/<id>.test.ts` y `paths: [tests/acceptance/C/<id>.test.ts]`. El contenido anterior del archivo, comentarios incluidos, queda idéntico como prefijo.

Líneas de salida, con formato exacto y en este orden:

```
  nuevo   cosa/packages/<id>.yaml
  nuevo   tests/acceptance/C/<id>.test.ts
  editado cosa/checks.yaml
Borrador listo. Completá los campos marcados con <…> y los casos del oráculo antes de congelar.
```

## Errores

Con cualquiera de estas condiciones, `ok` es falso, la única línea es la indicada y **no se crea ni modifica ningún archivo**:

| Condición | Línea |
|---|---|
| Ya existe `cosa/packages/<id>.yaml` | `FALLA  El paquete <id> ya existe` |
| `id` no cumple `^[A-Z][A-Z0-9]*-[0-9]+$` | `FALLA  Identificador inválido: <id>` |
| La capacidad no está en ningún manifiesto | `FALLA  La capacidad <capability> no existe` |
| `edits` vacío | `FALLA  Falta al menos una ruta editable (--edit)` |
| Alguna ruta de `edits` es vacía o solo espacios (por ejemplo, `--edit` sin valor en la CLI) | `FALLA  Ruta editable vacía en --edit` |
| Más rutas que `editable_paths_max` | `FALLA  <n> rutas editables superan el máximo del perfil (<máximo>)` |
| Ya existe el oráculo o la entrada `paquete.<id>` | `FALLA  Ya existe el oráculo o el check de <id>` |

Las condiciones se evalúan en el orden de la tabla.

## CLI

`cosa new` sale con 0 si `ok` y con 1 si no.

**Valores de opción.** El valor de `--capability` o de `--edit` es el argumento que sigue a la opción, salvo que falte o empiece con `--`: en ese caso la opción no tiene valor y **el argumento siguiente no se consume**, sino que se interpreta por sí mismo. Una aparición de `--edit` sin valor cuenta como ruta vacía, así que la salida es `FALLA  Ruta editable vacía en --edit` con código 1, sin escribir nada. `--capability` sin valor cuenta como ausente. Por ejemplo:

| Argumentos después de `new V-7` | Resultado |
|---|---|
| `--capability C --edit --edit src/a.ts` | `FALLA  Ruta editable vacía en --edit` |
| `--capability C --edit --capability C` | `FALLA  Ruta editable vacía en --edit` |
| `--capability C --edit` | `FALLA  Ruta editable vacía en --edit` |
| `--capability --edit src/a.ts` | Uso, código 1 |

Sin `<ID>` o sin `--capability`, imprime `Uso: cosa new <ID> --capability <capacidad> --edit <ruta> [--edit <ruta>…]` y sale con 1. La ayuda (`cosa help`) incluye la línea de `new` después de `impact`.

## Efectos y permisos

Escribe solo los tres archivos indicados, en el árbol de trabajo. No commitea, no cambia de rama y no toca el control de versiones salvo para leer `HEAD`.

## Compatibilidad

Comando nuevo. No cambia el comportamiento de ningún otro comando. El formato del borrador puede crecer con campos nuevos; los valores mecánicos listados no cambian sin una revisión aprobada.
