# herramienta.verificar_candidato

**Propietario:** equipo-plataforma · **Visibilidad:** pública · **Punto de entrada:** `tools/cosa/verify.ts` → `verify(root, id, opciones?)` · **CLI:** `cosa verify <paquete> [--head <ref>] [--runtime <fx|opencode>] [--model <id>] [--no-agent]`. `--runtime` sigue las reglas de `herramienta.ejecutar_paquete` (sección Runtime opencode)

Verificación independiente de un candidato, con dictamen vinculado a su revisión.

## Salida

`{ ok, verdict, lines }` con `verdict`:

| Dictamen | Condición | Código de salida |
|---|---|---|
| `favorable` | Todos los controles aprobados y el agente verificador dictamina favorable | 0 |
| `desfavorable` | Algún control falla, o el agente dictamina desfavorable | 1 |
| `pendiente` | Control inestable, agente sin dictamen válido, runtime caído, `--no-agent`, o candidato sin parche | 2 |

## Invariantes

- Si el candidato es la revisión de congelamiento (todavía no hay parche), termina con `pendiente` y la línea textual "No hay candidato para verificar: <ID> está congelado y todavía no tiene parche." No crea checkouts, no ejecuta controles, no consulta al agente y no escribe evidencia.
- Trabaja sobre un checkout limpio del candidato, nunca sobre el árbol de trabajo.
- Los controles de tipo `control` y el registro de comprobaciones se toman de la **revisión de congelamiento**, no del candidato: un parche que modifique la herramienta no se evalúa con su propia versión.
- El paquete que rige es el congelado.
- El agente verificador corre en una sesión nueva. Si un control falló, no se lo consulta.
- El dictamen del agente es la última línea `DICTAMEN: favorable|desfavorable|pendiente` de su respuesta. Sin esa línea, es `pendiente`.
- Si el agente modifica el checkout, su dictamen no se toma.
- La instrucción al agente verificador incluye el commit candidato y, por cada control de `acceptance.ci_checks`, una línea con el formato exacto `- <id>: <resultado>`, donde `<resultado>` es `aprobado`, `fallido` o `infraestructura`, en el orden del paquete.
- La instrucción incluye, textual, la oración: "Si no hay CI publicado para el commit, los controles que ejecuta `cosa verify` valen como su resultado." `cosa/roles/verificador.md` incluye la misma oración, de modo que la falta de CI remoto no es por sí sola motivo de dictamen `pendiente`.
- La instrucción incluye, textual, la oración: 'Usá "desfavorable" solo si un control falla o si encontrás un defecto material, según la sección Dictamen de cosa/roles/verificador.md. Los bordes no materiales van en una sección "Bordes no materiales" de tu respuesta, con su reproducción, y no cambian el dictamen.' No pide `desfavorable` ante cualquier defecto. `cosa/roles/verificador.md` define defecto material.
- Revisión 2 de `COSA-012`: el registro del verificador lleva `runtime.error` (el `detail` de la falla, o `null`) y `runtime.failure` (su `kind`, o `null`), igual que los de `run`. Un corte del proveedor deja el dictamen `pendiente` y su tipo en `runtime.failure`.
- Elimina los checkouts temporales al terminar.

## Efectos

Salvo con un candidato sin parche, escribe un registro de evidencia del verificador en `.cosa/runs/<paquete>/`. Crea y elimina checkouts temporales.

## Compatibilidad

Los nombres de los dictámenes y los códigos de salida no cambian sin una revisión aprobada.
