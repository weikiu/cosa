# herramienta.registrar_evidencia

**Propietario:** equipo-plataforma · **Visibilidad:** pública · **Punto de entrada:** `tools/cosa/evidence.ts` → `copyEvidence` · **CLI:** `cosa evidence <ID>`

Copia la evidencia de un paquete desde `.cosa/runs/<ID>/`, que está fuera del control de versiones, a `cosa/evidence/<ID>/`, que se versiona en el cierre. Comprueba que la copia sea idéntica. No commitea, no abre pull requests y no toca `docs/`. `cosa/evidence/**` sigue siendo de gobierno: la persona aprueba la evidencia al integrar el cierre.

## Entradas y salidas

`copyEvidence(root, id)` devuelve `{ ok, lines }`. Un **registro** es una entrada de `.cosa/runs/<ID>/` cuyo nombre termina en `.yaml`. Las demás entradas de esa carpeta se ignoran y no se copian.

## Reglas, en orden

Ante la primera que se incumple, `ok` es `false`, `lines` tiene una sola línea y **no se escribe nada**.

0. Existe el paquete: una entrada llamada exactamente `<ID>.yaml` en la lista de `cosa/packages/` (revisión 2). La comparación es por nombre exacto contra esa lista, no por lo que resuelva el sistema de archivos: en un volumen que no distingue mayúsculas, `cosa-011` no es `COSA-011`. Si no: `FALLA  No existe cosa/packages/<ID>.yaml`
1. Hay al menos un registro. Si no: `FALLA  No hay evidencia de <ID> en .cosa/runs/<ID>/`
2. Cada registro es un archivo regular (no un enlace, aunque apunte a un archivo, ni una carpeta). Si no, por el primero en orden de nombre: `FALLA  .cosa/runs/<ID>/<nombre> no es un archivo regular`
3. Si `cosa/evidence/<ID>` existe (como lo que sea):
   - Si es una carpeta cuyas entradas son exactamente los registros, con el mismo nombre y los mismos bytes: `ok` es `true`, no escribe nada y la única línea es `Sin cambios  cosa/evidence/<ID>/ ya tiene los <N> registros, idénticos.`
   - Si no: `FALLA  cosa/evidence/<ID>/ ya existe y no coincide con .cosa/runs/<ID>/`

## Copia

Si se cumplen las reglas y `cosa/evidence/<ID>` no existe, crea la carpeta (y `cosa/evidence/` si falta) y copia cada registro con el mismo nombre y los mismos bytes. Después relee cada copia y la compara con su origen. Si todas coinciden, `ok` es `true` y las líneas son, en orden de nombre:

```
  nuevo   cosa/evidence/<ID>/<nombre>      ← una por registro
Evidencia de <ID>: <N> registros copiados, idénticos a .cosa/runs/<ID>/.
```

Si una copia no coincide, `ok` es `false` y la última línea es `FALLA  cosa/evidence/<ID>/<nombre> no quedó idéntico a su origen`.

Revisión 2: después de copiar, vuelve a listar los registros de `.cosa/runs/<ID>/`. Si la lista cambió (un registro apareció o desapareció durante la copia), `ok` es `false` y la última línea es `FALLA  .cosa/runs/<ID>/ cambió durante la copia; volvé a correr cosa evidence <ID>`. Lo ya copiado queda: la siguiente corrida lo detecta por la regla 3.

## CLI

- `cosa evidence <ID>` imprime las líneas y sale con 0 si `ok`, 1 si no.
- Sin `<ID>`: `Uso: cosa evidence <ID>` y código 1.
- La ayuda suma, después de la de `cosa verify`, la línea `  cosa evidence <ID>              Copia la evidencia de .cosa/runs/<ID>/ a cosa/evidence/<ID>/`.

## Efectos

Escribe solo dentro de `cosa/evidence/<ID>/`. Nunca modifica ni borra nada en `.cosa/`. No commitea ni cambia de rama.

## Compatibilidad

Capacidad nueva. No cambia ningún otro comando.
