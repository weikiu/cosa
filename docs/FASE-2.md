# Fase 2 — COSA construida con COSA

## Dónde estamos

- **Fase 1 (cerrada):** especificación v0.1, semilla con tres dominios de ejemplo, herramienta `cosa`, licencias, repositorio público.
- **Fase 2 (condiciones cumplidas):** la herramienta es un dominio más y se cambia con paquetes que implementa un agente económico (`cosa run` con fx) y verifica otra sesión (`cosa verify`).
- **Fase 3 (siguiente):** aplicar COSA a un proyecto real.

## Resumen de la fase

**Resultado.** Un modelo económico puede completar paquetes de COSA sin que nadie toque su parche. Cuatro paquetes integrados, los cuatro implementados por gpt-6-luna vía fx y ninguno corregido a mano. Los tres últimos recibieron dictamen favorable de otro modelo (gpt-6-sol).

| Paquete | Intentos útiles | Tokens del implementador | Intervención humana |
|---|---|---|---|
| `COSA-001` | 2 de 3 (el 1 cortado por `ModelError`) | 164.272 | Ninguna en el parche; el verificador quedó pendiente por falta de CI |
| `COSA-002` | 1 de 3 | 82.485 | Commit de congelamiento hecho a mano (planificó fx) |
| `COSA-003` | 1 de 3 (+ 2 relanzamientos sin cambios) | 164.118 | Relanzamientos innecesarios |
| `COSA-004` | 1 de 3 | 66.636 | Dar acceso al modelo en fx; corridas lanzadas por CLI |

**Lo que más pesó.** El tamaño del paquete, no el modelo: con una sola ruta editable, un mensaje textual en el contrato y un oráculo de tres casos, el implementador acertó en el primer intento (`COSA-002`, `COSA-004`). Planificar es el costo mayor y todavía no se mide.

**Qué cambió en la herramienta.** `cosa impact` (`COSA-001`); su lugar en la ayuda (`COSA-002`); el verificador recibe los resultados de los controles y una regla para cuando no hay CI (`COSA-003`); `cosa verify` se niega a verificar sin parche (`COSA-004`).

**Qué cambió en el método.** Bun y lockfile fijados; la prueba de trabajo es opcional pero se declara (`work_test`); evidencia versionada en `cosa/evidence/`; procedimiento escrito en [PLANIFICAR.md](PLANIFICAR.md).

**Lo que falla todavía.** Los controles del agente principal dependen del agente: `cosa-guard` no ve las escrituras por shell ni las ediciones desde un worktree (pendiente 14). `cosa run` y `cosa verify` se pueden lanzar en estados que gastan presupuesto o ensucian la evidencia (pendientes 12 y 15). El implementador no puede comprobar su alcance antes de terminar (pendiente 10).

**Qué pasa a la v0.2** (además de [DECISIONES.md](DECISIONES.md)):

1. El control de alcance del rol que planifica se aplica en el repositorio (CI y protección de rama), no solo en el agente.
2. Sin CI publicado, el resultado de los controles de la verificación independiente vale como el de CI para el commit exacto.
3. Verificar exige un candidato distinto del congelamiento.
4. El paquete declara si exige prueba de trabajo.
5. La especificación incluye o referencia un procedimiento de planificación, porque es la parte que decide si la corrida sale bien.

## Objetivo de la fase

Averiguar, con corridas reales y no con simulaciones, si un modelo económico puede completar paquetes de COSA sin ayuda, y corregir lo que cada corrida muestre que está mal en la herramienta, los roles o la especificación.

El producto de la fase son dos cosas: las capacidades nuevas de la herramienta y los **hallazgos** sobre COSA. Un paquete que escala y deja un hallazgo claro es un buen resultado.

## Reparto de roles

| Rol | Quién | Cómo |
|---|---|---|
| Persona | Edu | Define qué hace falta, aprueba alcance y gobierno, integra |
| Agente principal y planificador | Claude Code o fx | Descubre, planifica, congela, lanza, lee evidencia. No implementa (`cosa/roles/principal.md`) |
| Implementador | Modelo económico | `bun run cosa run <ID> --model <id>` |
| Verificador | Otro modelo, y Edu al integrar | `bun run cosa verify <ID> --model <otro-id>` |

## Protocolo por paquete

1. **Acordar con Edu** el comportamiento y el alcance. Una capacidad principal, hasta cinco rutas editables.
2. **Descubrir:** `bun run cosa find <términos>`, `bun run cosa context <capacidad>`, contrato y oráculo de los candidatos. Registrar candidatos y decidir reutilizar, componer, extender o crear.
3. **Rama:** `git checkout main && git pull && git checkout -b cosa/<ID>`. El `base_commit` es ese `main`.
4. **Escribir** el paquete desde `cosa/packages/TEMPLATE.yaml`, el contrato en `contracts/` y el oráculo en `tests/acceptance/`; registrar el oráculo en `cosa/checks.yaml`.
5. **Comprobar el paquete:** `bun run cosa validate`, `bun run cosa context <ID>` (tiene que caber), y el oráculo tiene que **fallar por la razón esperada**.
6. **Congelar** en un único commit que solo toque esas rutas. `bun run cosa scope <ID>` debe decir "Paquete congelado, sin parche".
7. **Ejecutar:** `bun run cosa run <ID> --model <id>`. Árbol limpio antes de lanzar.
8. **Según la decisión:**
   - `verificar` → `bun run cosa verify <ID> --model <otro-id>`.
   - `escalar` → parar. Leer `.cosa/runs/<ID>/`, reportar a Edu qué control falló y por qué. No relanzar.
   - `bloqueado` → no llegó a empezar; corregir la causa (login de fx, árbol sucio, rama).
9. **Publicar** la rama y abrir el pull request, con aprobación de Edu. CI corre los controles con la herramienta de `main`.
10. **Integrar** con merge commit, lo hace Edu.
11. **Registrar** el resultado y los hallazgos en este archivo.

## Definición de terminado

Un paquete está terminado cuando su pull request está integrado con merge commit, CI en verde sobre el commit candidato, y su fila y sus hallazgos están en este archivo. Un paquete escalado está **cerrado** cuando Edu decidió qué hacer (nueva revisión, dividir, otro perfil o descartar) y quedó anotado.

## Registro de paquetes

| Paquete | Qué | Modelo | Intentos | Minutos | Tokens de entrada (acumulado por sesión) | Resultado |
|---|---|---|---|---|---|---|
| COSA-001 | `cosa impact`: consumidores directos y transitivos | gpt-6-luna vía fx | 2 de 3 | 1,75 de 30 | 64.219 + 100.053 | **Integrado** (pull request #1, merge commit). Controles aprobados en el intento 2. Verificador: pendiente por falta de CI local; CI en verde en el pull request |
| COSA-002 | `cosa help`: `impact` entre `context` y `validate` (pendiente 9) | gpt-6-luna vía fx; verificó gpt-6-sol | 1 de 3 | 0,66 de 30 | 82.485 | **Integrado** (pull request #5, merge commit). Primer dictamen favorable del verificador. Planificó fx |
| COSA-003 | El verificador recibe los resultados de los controles y una regla para cuando no hay CI (pendiente 3) | gpt-6-luna vía fx; verificó gpt-6-sol | 1 efectivo de 3 (2 relanzamientos sin cambios) | 1,14 de 30 (+ 1,26 de relanzamientos) | 164.118 (+ 78.759 + 42.100 de relanzamientos) | **Integrado** (pull request #7, merge commit). Dictamen favorable del verificador. Planificó Claude Code |
| COSA-004 | `cosa verify` se niega a verificar sin parche (pendiente 2) | gpt-6-luna vía fx; verificó gpt-6-sol | 1 de 3 | 0,8 de 30 | 66.636 | **Integrado** (pull request #9, merge commit). Dictamen favorable del verificador. Planificó Claude Code; las corridas las lanzó Edu por CLI |
| COSA-005 | `cosa scope --principal` controla las ramas del agente principal (pendiente 14, parte de herramienta) | gpt-6-luna vía fx; verificó gpt-6-sol | 1 de 3 | 1,32 de 30 | 121.168 | **Integrado** (pull request #14, merge commit), ya en la fase 3. Dictamen favorable. Planificó Claude Code desde la carpeta principal; corridas por CLI. Primer paquete con `work_test` declarada |
| COSA-006 | `cosa scope --principal` lee la política de la revisión base (pendiente 16) | gpt-6-luna vía fx; verificó gpt-6-sol | 1 de 3 | 0,84 de 30 | 56.525 | **Integrado** (pull request #16, merge commit). Dictamen favorable. Una sola ruta editable. Planificó Claude Code a pedido de Edu, que pidió simplificar la planificación a mano con comandos (pendiente 19) |
| COSA-007 | `cosa new` arma el borrador de paquete, oráculo y check (pendiente 19) | gpt-6-luna vía fx; verificó gpt-6-sol | 3 revisiones, 1 intento cada una | 2,06 + 0,91 + 1,06 de 30 | 362.397 + 112.363 + 143.825 | **Integrado** (pull request #20, **por squash**: la cadena queda en la etiqueta `evidencia/COSA-007`). r1 y r2 desfavorables; r3 pendiente, aceptado por Edu. Primer paquete en `weikiu/cosa`, con firmas y CI obligatorio |
| COSA-008 | `cosa freeze` congela un paquete listo (pendiente 19, segunda mitad) | gpt-6.2-sol vía fx; verificó gpt-6.2-sol | 9 revisiones; 2 intentos en r1 y r9, 1 en el resto | 27,90 en total (r9: 10,34 de 30) | 4.009.734 en total (más 1.850.321 del verificador) | **Integrado** (pull request #22, merge commit `fce2802`, cadena de 19 commits en `main`). r1 a r8 desfavorables; r9 desfavorable con dos bordes aceptados por Edu como pendientes (23) |
| COSA-009 | `cosa run` clasifica las fallas del runtime y un corte del proveedor no consume intentos (pendiente 24) | gpt-6.2-sol vía fx; verificó gpt-6.2-sol | 4 revisiones, 1 intento cada una | 15,92 en total | 2.680.569 en total (más 723.685 del verificador) | **Integrado** (pull request #24, merge commit `a88ab84`, cadena de 8 commits). r1 a r3 desfavorables; r4 desfavorable con dos bordes sin pérdida aceptados por Edu como pendientes (27). Primer paquete congelado con `cosa freeze` |
| COSA-010 | La instrucción al verificador aplica el criterio de materialidad (pendiente 26) | gpt-6.2-sol vía fx; verificó gpt-6.2-sol | 1 revisión, 1 intento | 1,16 | 79.113 (más 156.518 del verificador) | **Integrado** (pull request #27, merge commit `a9a76dc`). Favorable al primer intento |
| COSA-011 | `cosa evidence <ID>` copia la evidencia a `cosa/evidence/<ID>/` y comprueba que sea idéntica | gpt-6.2-sol vía fx; verificó gpt-6.2-sol | 2 revisiones, 1 intento cada una | 4,09 en total | 440.900 en total (más 355.651 del verificador) | **Integrado** (pull request #29, merge commit `fed33ee`). r1 desfavorable; r2 desfavorable con un borde de concurrencia aceptado por Edu como pendiente (28). Su propio cierre fue el primero hecho con `cosa evidence` |
| COSA-012 | Runtime opencode para `cosa run` y `cosa verify` (`--runtime`, OpenRouter y Ollama, costo real en la evidencia) (pendiente 25) | gpt-6.2-sol vía fx; verificó gpt-6.2-sol | 2 revisiones; 2 intentos en r1, 1 en r2 | 7,73 en total | 1.429.967 en total (más 516.187 del verificador) | **Integrado** (pull request #33, merge commit `ab955b5`). r1 desfavorable; r2 desfavorable con un defecto previo aceptado por Edu como pendiente (30) |

## Hallazgos de COSA-001

1. **El primer intento terminó con `ModelError` de fx** y dejó un parche parcial. Contó como intento porque hubo cambios; la reparación lo completó. Funcionó como estaba diseñado.
2. **El verificador no puede dar dictamen favorable en una corrida local.** Su rol le exige comparar con los resultados de CI del commit, que no existen hasta publicar la rama. Luna lo buscó con `gh run list`, no encontró nada y dictaminó `pendiente`, que es lo correcto según la instrucción.
3. **`cosa verify` acepta un candidato sin parche** y emite dictamen desfavorable sobre el congelamiento, en lugar de avisar que todavía no hay nada que verificar.
4. **`bun install --frozen-lockfile` falla con Bun 1.3.14.** El lockfile se generó con una versión más nueva; además un `bun install` común lo reescribe y ensucia el árbol, lo que bloquea `cosa run`.
5. **Los tokens que informa fx son el acumulado de la sesión,** no el tamaño de una llamada. No se pueden comparar con el límite de 12.000 por llamada del perfil.
6. **`session` queda vacío en la evidencia** porque fx no informa identificador cuando la sesión no se guarda.
7. **El implementador no escribió la prueba de trabajo** (`tests/unit/herramienta/impact.test.ts`), que estaba autorizada pero no exigida. El paquete no decía si era obligatoria.
8. **El workflow avisa que `actions/checkout@v4` y `actions/upload-artifact@v4` usan Node.js 20,** deprecado.

## Hallazgos de COSA-002

1. **`cosa scope` no ve cambios sin commit.** El implementador lo corrió antes de terminar y le respondió "sin parche de implementación todavía", aunque ya había editado el archivo. Compara revisiones, y el implementador tiene prohibido commitear, así que esa comprobación local no le sirve.
2. **El dictamen sin CI depende del modelo.** Sol tampoco encontró CI para el commit, igual que Luna en `COSA-001`, pero dictaminó favorable en lugar de pendiente. La misma instrucción ambigua dio dos resultados: refuerza el pendiente 3.
3. **El arreglo del lockfile funcionó.** `bun install --frozen-lockfile` corrió sin problemas dentro de la sesión del implementador.
4. **Planificar con fx funcionó**, con el rol de `cosa/roles/principal.md`. El paquete salió con una sola ruta editable y un oráculo que compara la ayuda completa. Faltó el commit de congelamiento: fx dejó los archivos sin registrar y hubo que hacerlo a mano.
5. **Con un paquete chico y bien acotado, el implementador acertó en el primer intento** y con la mitad de tokens que `COSA-001`.

## Hallazgos de COSA-003

1. **`cosa run` se puede relanzar sobre un candidato que ya llegó a `verificar`.** Los intentos 2 y 3 no cambiaron nada ("ya cumple el contrato") pero consumieron intentos y 120.859 tokens. El paquete quedó en 3 de 3 con un solo intento de trabajo real.
2. **El rol del verificador ya no dice qué hacer cuando sí hay CI publicado.** El paso 3 pasó de "comparalos con los de CI" a la regla para cuando no hay CI. El contrato no lo pedía: es un hueco del paquete, no del parche.
3. **Un `cosa verify` sin login de fx deja un registro `pendiente`** (`MissingCredentials`, sin tokens) que se suma a la evidencia. El dictamen que vale es el del primer registro; habría que bloquear antes de escribir evidencia, como hace `cosa run`.
4. **La lista de controles en la instrucción quedó sin número de paso,** entre el paso 4 y la línea de dictamen. Cosmético.
5. **El hook `cosa-guard` no revisa las escrituras por shell.** El cierre de este paquete se escribió con scripts de shell en lugar de la herramienta de edición, sin intención de esquivar nada, y el hook no lo vio. Incluyó una ruta de gobierno (`cosa/evidence/`), cubierta solo por la aprobación previa del plan de cierre. Es el mismo hueco que con fx como agente principal: la regla de `CLAUDE.md` depende de que el agente la siga, y la defensa real siguen siendo `cosa scope`, `cosa verify` y CI.

## Hallazgos de COSA-004

1. **Primer paquete sin relanzamientos ni intervención en el parche:** un intento del implementador (3 líneas en la única ruta editable) y un dictamen favorable. Las corridas las lanzó Edu por CLI; Claude Code solo planificó y revisó.
2. **`cosa run` informa "error desconocido" cuando el proveedor de fx rechaza el modelo.** El primer lanzamiento falló con HTTP 403 de Vercel AI Gateway (modelo fuera del plan gratuito). fx puso el motivo en `output` y dejó `error` vacío, y el runner solo lee `error`. No consumió intento ni escribió evidencia.
3. **El implementador sigue sin poder comprobar su alcance antes de terminar:** `cosa scope` le respondió "sin parche" porque no puede commitear. Repite el hallazgo 1 de `COSA-002` (pendiente 10).
4. **Con una sola ruta y un oráculo de tres casos, el contexto estimado fue de unos 5.600 tokens**, la mitad del límite del perfil.

## Hallazgos fuera de paquetes

1. **`cosa-guard` no protege las ediciones hechas desde un worktree.** El hook resuelve cada ruta contra `CLAUDE_PROJECT_DIR`, la carpeta principal (`.claude/hooks/cosa-guard.ts`, líneas 12 y 72). Desde `.claude/worktrees/<nombre>/`, una edición a `cosa/roles/` o a `tools/cosa/` se ve como una ruta bajo `.claude/worktrees/…` y no como lo que es. Los cierres de `COSA-003` y `COSA-004`, el congelamiento de `COSA-004` y el cambio de gobierno del pendiente 4 se escribieron desde un worktree: las ediciones de gobierno no pidieron aprobación una por una, y nada habría frenado una edición a rutas del implementador. No hubo ninguna, y `cosa scope` y CI siguieron comparando revisiones, pero la regla dependió del agente. `docs/PLANIFICAR.md` pide por ahora no planificar desde un worktree.

## Hallazgos de COSA-005

1. **`scopePrincipal` lee `cosa/policy.yaml` del árbol de trabajo, no de la revisión base.** En CI, eso es la política del propio pull request: uno de gobierno aprobado podría ampliar `principal` y controlarse con su propia versión. El contrato no lo pedía; es un hueco del paquete y va como revisión 2. Es el mismo principio por el que `cosa verify` usa la herramienta del congelamiento.
2. **`cosa run` y `cosa verify` no muestran progreso mientras corre el agente.** El runner captura el stderr de fx, donde va el avance, y lo descarta; con `--no-save` tampoco queda sesión para seguir. fx ya ofrece `--stream-events`.
3. **El modo nuevo no aparece en `cosa help`,** porque el oráculo de `COSA-002` fija la ayuda completa. Cada comando u opción nueva choca con ese oráculo.
4. **Segundo paquete seguido en una sola pasada,** ahora con dos rutas editables y un oráculo de cinco pruebas sobre git real. Planificado siguiendo `docs/PLANIFICAR.md` desde la carpeta principal.

## Hallazgos de COSA-006

1. **Planificar a mano es sobre todo copiar y ajustar.** Al preparar el paso a paso para que Edu planificara, cuatro archivos (paquete, oráculo, entrada de checks y contrato) resultaron mayormente mecánicos: `base_commit`, `read_first`, `write_allowlist`, la entrada de `checks.yaml`, el esqueleto del oráculo y los comandos de aceptación. Solo el contrato, los casos del oráculo y el texto del paquete piden criterio. Propuesta: `cosa new` arma el borrador y `cosa freeze` valida, comprueba que el oráculo falle, crea la rama y congela (pendiente 19).
2. **Si la política de la base tiene YAML inválido, `scopePrincipal` lanza una excepción** en lugar de devolver una línea `FALLA`. El contrato no lo cubría y es improbable con una base que pasó CI. Queda como observación.
3. **El verificador probó más allá del oráculo:** siete comprobaciones propias (archivo o secciones ausentes, listas vacías, política ampliada, bases inválidas). Tercer paquete seguido en una sola pasada, el más chico hasta ahora: 56.525 tokens de entrada acumulados del implementador.

## Hallazgos de COSA-007

1. **El verificador independiente frenó dos parches que pasaban todos los controles.** En r1, `--edit` sin valor creaba una ruta editable vacía; en r2, `--edit --edit x` creaba `write_allowlist: [--edit]`. Los seis controles y la regresión aprobaron las tres veces: solo Sol, probando variantes cercanas, encontró los defectos.
2. **Un oráculo que describe casos en lugar de la regla deja pasar el resto de la clase.** r2 pidió rechazar `--edit` sin valor al final; Luna agregó una línea en `new.ts` y no tocó la causa en `cli.ts`. r3 fijó la regla (un valor que falta o empieza con `--` no se consume) con una tabla de casos, y Luna corrigió la causa. Cuando un defecto aparece, el contrato tiene que describir la regla que lo excluye, no el ejemplo.
3. **Cada revisión se congeló sobre el candidato anterior.** Así la rama conservó la cadena completa sin reescribir historial, y `cosa scope` tomó como congelamiento el primer commit después de cada base. `cosa run` cuenta intentos por revisión, así que cada una arrancó con su presupuesto completo: el costo total (618.585 tokens de entrada acumulados del implementador) solo se ve sumando revisiones.
4. **No hay camino para una revisión que solo agregue un caso al oráculo.** r3 quedó pendiente porque el oráculo no prueba un check preexistente, aunque la guarda está (`tools/cosa/new.ts:29`). Una r4 sin parche no se puede verificar (regla de `COSA-004`). Edu aceptó el dictamen pendiente; el caso queda para el próximo congelamiento que revise ese oráculo.
5. **El pull request se integró por squash.** La regla 5 del rol dependía de elegir el botón correcto y nada la hacía cumplir. Los seis commits de la cadena no están en `main`; se conservan con la etiqueta firmada `evidencia/COSA-007` sobre el candidato r3. Desde entonces `weikiu/cosa` permite solo merge commits.
6. **Las firmas del implementador funcionaron** con la identidad del repositorio (email privado de GitHub y firma SSH): los seis commits de la cadena tienen firma verificada.

## Hallazgos de COSA-008

1. **Persecución de bordes: nueve revisiones, cada una con un borde nuevo del estado de git.** De r1 a r6 los defectos tenían consecuencias reales: commit con dos padres por una fusión en curso, éxito sin el paquete en el commit, contenido registrado distinto del comprobado (oráculo que escribe, hooks), rama creada sobre un padre equivocado. Desde r7 fueron bordes armados a propósito (etiqueta homónima, alias simbólicos en `refs/heads/`) o que fallan sin registrar nada (`reftable`). El verificador no tiene un criterio de materialidad y cualquier borde reproducible reabre el paquete; cada vuelta costó entre 350.000 y 1.180.000 tokens de entrada entre implementador y verificador (pendiente 26).
2. **Lo que cerró clases enteras fueron reglas, no casos.** r3 quitó una regla que no sabía probar y reabrió el defecto de r2. Las revisiones que funcionaron fijaron reglas generales: lo comprobado es lo registrado (r4), registrar sin hooks y con la entrada tipada (r5), recomprobar todo el estado tras el oráculo (r7), comparar todas las referencias sin resolverlas (r9). Es el hallazgo 2 de COSA-007, confirmado a mayor escala.
3. **Probar el oráculo antes de congelar** (implementación de referencia en una copia y defectos inyectados) atrapó un defecto de la propia referencia en r1 y, en r9, dos mutantes que sobrevivían: obligó a agregar un caso con referencias simbólicas previas al oráculo. Edu lo fijó como práctica: ningún congelamiento sin esa prueba.
4. **El implementador y el verificador usaron el mismo modelo**, `gpt-6.2-sol`, el que fx tiene en su configuración: ni `cosa run` ni `cosa verify` fijan modelo por rol. La verificación fue otra sesión, sin contexto compartido, pero no otro modelo. COSA-007 usó `gpt-6-luna` y `gpt-6-sol` (pendiente 26).
5. **Un corte por cuota se contó como intento.** En r9 el proveedor respondió HTTP 429 (ventana de 5 horas de Codex agotada) a mitad del trabajo: el error quedó solo en el resumen, `runtime.error` en `null`, y `cosa run` registró el parche a medias como candidato del intento 1. Los relanzamientos sin cuota salieron como `error desconocido` (pendiente 24).
6. **`changedPaths` y `trackedFiles` devolvían rutas escapadas** cuando tenían acentos o `ñ`, y `cosa scope` rechazaba como fuera de `freeze_allow` o de `write_allowlist` rutas permitidas. Defecto previo de `gitVcs`, corregido en r2.
7. **La evidencia versionada sigue siendo de gobierno.** Edu lo decidió al cerrar COSA-007: el cierre lleva la etiqueta `gobierno` a propósito, porque obliga a una revisión más atenta.

## Hallazgos de COSA-009

1. **Usar el mecanismo del control de versiones en lugar de uno propio eliminó la clase.** r1 a r3 implementaron una restauración propia (parche en `.cosa/runs/`, reglas de ignorados de `HEAD`, nombres libres, orden escribir-antes-de-restaurar) y cada verificación encontró un borde nuevo: `git clean` con las reglas del agente borró evidencia, un enlace roto hizo perder el parche, una edición solo en el índice quedó afuera. En r4, Edu eligió `git stash`: la implementación de referencia bajó a unas diez líneas y los bordes restantes ya no pierden datos. Antes de diseñar un mecanismo sobre el estado de git, preguntar si git ya lo tiene.
2. **Un defecto de r2 vino del contrato, no del implementador.** El planificador escribió "el parche se escribe después de restaurar"; el implementador lo cumplió y el verificador mostró que ese orden pierde trabajo si la escritura falla. Probar el oráculo con mutantes no detecta un contrato que pide lo incorrecto.
3. **Probar el oráculo encontró un comportamiento real de git antes que el verificador.** Con `.cosa/` ignorado, `git stash push -u -- . ':(exclude).cosa'` crea el stash, sale con error y deja el índice sucio. La implementación de referencia lo reveló y el contrato de r4 lo explica.
4. **Los dos bordes aceptados de r4 no pierden datos** (un archivo local que el agente dejó de ignorar va al stash; dos cortes idénticos al segundo confunden la detección del stash). Igual reabrieron el paquete: con los de r7 a r9 de COSA-008, es la evidencia para el criterio de materialidad del pendiente 26.
5. **Costo:** 2,68 M tokens de entrada del implementador en cuatro intentos (946.025 en r1, el mayor de la fase para un solo intento) y 0,72 M del verificador. Un paquete chico sobre el estado de git costó más que COSA-001 a COSA-007 juntos.
6. **`cosa freeze` funcionó en uso real** en las cuatro revisiones: Edu congeló sin ayuda y la cadena base → congelamiento → candidato quedó correcta.

## Hallazgos de COSA-010

1. **Un paquete chico y bien delimitado salió favorable al primer intento.** Una línea editable, una oración textual en el contrato y un oráculo que lee la instrucción real: 79.113 tokens del implementador, frente a 2,68 M de COSA-009.
2. **El criterio de materialidad tenía dos fuentes que se contradecían.** El rol decía una cosa y la instrucción de `verify.ts` otra, y mandaba la instrucción. Cambiar el rol, que es gobierno, no alcanzaba; hizo falta este paquete.
3. **Todavía no hay evidencia de que el criterio baje los desfavorables.** El verificador de COSA-010 no informó bordes no materiales; la prueba es el próximo paquete grande.

## Hallazgos de COSA-011

1. **El cierre ya no necesita a Edu en la Mac.** El principal corre `cosa evidence <ID>`, Edu aprueba el pedido de permiso (también desde el celular) y aprueba la evidencia al integrar el cierre. El propio cierre de COSA-011 fue la primera prueba real: 4 registros, idénticos.
2. **El defecto real de r1 vino del sistema de archivos de macOS**, que no distingue mayúsculas: `cosa-011` encontraba la evidencia de `COSA-011`. El contrato no exigía que el paquete existiera con el nombre exacto. Comparar contra la lista de la carpeta, no contra lo que resuelve el sistema de archivos, lo cerró.
3. **El verificador siguió calificando como material una carrera forzada** (escribir un registro justo en medio de la comparación), aun con el criterio de materialidad en la instrucción. El criterio nombra "colisiones al segundo" pero no la concurrencia forzada: la propuesta es sumarla a los ejemplos de borde no material (pendiente 29).

## Hallazgos de COSA-012

1. **opencode es el runtime para bajar costos.** El spike resolvió la misma tarea con `ollama/qwen3-coder:30b` (25 s, sin costo) y con `openrouter/qwen/qwen3-coder` (9 s, USD 0,0082), con el costo por paso en el JSON. `codex exec` no entra en el contexto de un modelo local (unos 100.000 tokens de instrucciones). Los modelos `:free` de OpenRouter fallaron los tres por límites del proveedor: sirven como último recurso.
2. **Los dos dictámenes desfavorables fueron defectos previos de `verify.ts`** (no registraba `runtime.failure`; `verified_scope` afirma una revisión del agente que no ocurrió). Un paquete que toca un archivo hereda sus defectos ante el verificador.
3. **El paquete no entraba en su perfil y se congeló igual.** `cosa context` estimaba unos 21.700 tokens frente a los 12.000 de `economico@1`. La r2, de una línea, costó 546.612 tokens en 33 pasos: cada paso reenvía todo lo acumulado. El contexto de un paquete tiene que ser el completo para la tarea, no archivos enteros.
4. **El verificador repite todos los controles** que `cosa verify` ya corrió, con la suite completa en su contexto. Edu decidió que las pruebas queden en `cosa verify` y en CI (pendiente 31).

## Pendientes, en orden

Cada uno se acuerda con Edu antes de planificarlo. Los marcados como *gobierno* no son paquetes: tocan archivos que solo cambian con su aprobación.

| # | Pendiente | Tipo | Origen |
|---|---|---|---|
| 1 | ~~Lockfile compatible y versión de Bun fijada~~ **Hecho:** `packageManager`, lockfile y workflow en Bun 1.3.14 | Gobierno | Hallazgo 4 |
| 2 | ~~`cosa verify` se niega a correr sin parche y lo dice~~ **Hecho en COSA-004** | Paquete (`herramienta.verificar_candidato`) | Hallazgo 3 |
| 3 | ~~El verificador acepta los controles de `cosa verify` como resultado del commit exacto cuando no hay CI publicado~~ **Hecho en COSA-003** | Paquete (instrucción en `tools/cosa/verify.ts`) más gobierno (`cosa/roles/verificador.md`) | Hallazgo 2 |
| 4 | ~~Decidir si la prueba de trabajo es obligatoria y decirlo en la plantilla de paquete~~ **Hecho:** opcional pero siempre declarada (`work_test` en plantilla, esquema y roles de planificador e implementador) | Gobierno (plantilla y rol) | Hallazgo 7 |
| 5 | Acciones del workflow en versiones con Node.js vigente | Gobierno | Hallazgo 8 |
| 6 | Medir contexto por llamada (por ejemplo con `fx ask --stream-events`) y registrarlo en la evidencia | Paquete, antes investigar qué informa fx | Hallazgo 5 |
| 7 | `cosa plan`: borrador de paquete a partir de un objetivo y una capacidad | Paquete grande, probablemente dos | Cuello de botella de la fase 3 |
| 9 | ~~`cosa help` lista `impact` al final~~ **Hecho en COSA-002** | Paquete | Revisión final |
| 10 | `cosa scope` (o un comando nuevo) que compare también el árbol de trabajo, para que el implementador pueda comprobar su alcance antes de terminar | Paquete (`herramienta.comprobar_alcance`) | Hallazgo 1 de COSA-002 |
| 11 | Que el agente principal congele: decir en `cosa/roles/principal.md` que el congelamiento es un commit y cuál es el comando | Gobierno (rol) | Hallazgo 4 de COSA-002 |
| 12 | `cosa run` no relanza sobre un candidato que ya está en `verificar` y `cosa verify` no escribe evidencia si el runtime no tiene credenciales | Paquete (`herramienta.ejecutar_paquete`, `herramienta.verificar_candidato`) | Hallazgos 1 y 3 de COSA-003 |
| 13 | El rol del verificador dice qué hacer cuando sí hay CI publicado | Gobierno (rol) | Hallazgo 2 de COSA-003 |
| 14 | `cosa-guard` resuelve cada ruta contra la raíz git del propio archivo (así funciona en worktrees) y revisa también los comandos de shell que escriben en el repositorio (o los bloquea y pide la herramienta de edición). Un control de CI clasifica cada pull request por su rama y rechaza rutas fuera de lo permitido: `cosa/<ID>` solo congelamiento y `write_allowlist`; cierres y documentación solo rutas libres del principal; gobierno solo con aprobación explícita | Gobierno (`.claude/hooks/`, `cosa/policy.yaml`, CI) | Hallazgo 5 de COSA-003 y hallazgo 1 fuera de paquetes. **La herramienta está hecha en COSA-005 y COSA-006** (`cosa scope --principal`, con la política de la base) **y conectada a CI** para las ramas que no son `cosa/`, con la etiqueta `gobierno` como aprobación de la persona (regla 8 de `cosa/roles/principal.md`). Falta proteger `main` para que CI bloquee y arreglar el hook |
| 15 | El runner de fx lee el motivo de falla también de `output` cuando `error` viene vacío, para que `cosa run` y `cosa verify` no digan "error desconocido" | Paquete (`tools/cosa/runner.ts`) | Hallazgo 2 de COSA-004 |
| 16 | ~~`scopePrincipal` lee la política de la revisión base, no del árbol de trabajo~~ **Hecho en COSA-006** | Paquete (revisión 2 de `herramienta.comprobar_alcance`) | Hallazgo 1 de COSA-005 |
| 17 | `--live` en `cosa run` y `cosa verify`: mostrar el progreso del agente mientras trabaja, junto con el pendiente 6 | Paquete (`tools/cosa/runner.ts` y la CLI) | Hallazgo 2 de COSA-005 |
| 18 | Decidir cómo el oráculo de la ayuda (`COSA-002`) acepta comandos y opciones nuevas sin reescribirse cada vez | Paquete o revisión del oráculo | Hallazgo 3 de COSA-005 |
| 19 | ~~`cosa new <ID> --capability <id> --edit <ruta>` arma el borrador; `cosa freeze <ID>` valida, comprueba que el oráculo falle, crea la rama `cosa/<ID>` y congela~~ **Hecho en COSA-007 y COSA-008.** Primera mitad del pendiente 7 | Paquete, probablemente dos | Hallazgo 1 de COSA-006 |
| 20 | El oráculo de `cosa new` prueba que no se pisa un check `paquete.<ID>` preexistente | Revisión del oráculo en el próximo congelamiento que lo toque | Hallazgo 4 de COSA-007 (dictamen pendiente aceptado) |
| 21 | Camino para una revisión que solo cambia el oráculo: hoy `cosa verify` se niega sin parche | Decisión de diseño, luego paquete (`herramienta.verificar_candidato`) | Hallazgo 4 de COSA-007 |
| 22 | La evidencia y el registro suman el costo de todas las revisiones de un paquete, no solo el de la última | Paquete o documentación | Hallazgo 3 de COSA-007 |
| 23 | Bordes de `cosa freeze` aceptados: si `refs/heads/cosa/<ID>` es simbólica hacia otra rama, el commit avanza esa otra rama; en un repositorio `reftable`, rechaza un paquete listo (falla sin registrar nada) | Paquete chico, cuando se toque `freeze` | Dictamen de r9 de COSA-008, aceptado por Edu |
| 24 | ~~Errores del runtime: clasificar cuota, autenticación, red y proveedor; un corte por inferencia no cuenta como intento ni se registra como candidato; la causa queda en la evidencia~~ **Hecho en COSA-009** (el intento cortado se guarda en un `git stash`) | Paquete (`tools/cosa/runner.ts`, `run.ts`) | Hallazgo 5 de COSA-008 |
| 25 | Runtime por un CLI de agente con URL base propia (OpenRouter, Ollama y otras APIs compatibles con OpenAI): un `Runner` más, con la clasificación de COSA-009, runtime, modelo y `cost_usd` en la evidencia, y runtime y modelo elegibles por rol. fx no admite OpenRouter ni modelos locales. Antes de planificarlo, una prueba corta de `codex exec` y `opencode run` con un modelo `:free` y con `qwen3-coder:30b` | Paquete, después del 26 y antes del 17. Decisión de Edu: un CLI existente, no un ciclo de agente propio | Hallazgo 5 de COSA-008 |
| 26 | ~~Criterio de materialidad del verificador~~ **Hecho**: rol en #26 y la instrucción de `verify.ts` en COSA-010. El modelo distinto por rol entra con el 25 | Gobierno y paquete | Hallazgos 1 y 4 de COSA-008, hallazgo 4 de COSA-009 |
| 27 | Bordes de COSA-009 aceptados: el contrato dice "los ignorados no se tocan" pero un archivo local que el agente deja de ignorar va al stash (recuperable); dos cortes idénticos al segundo hacen que `run` informe que no guardó el stash. Redactar "nada se pierde" y detectar el stash por cantidad de entradas | Paquete chico, cuando se toque `run` | Dictamen de r4 de COSA-009, aceptado por Edu |
| 28 | Borde de COSA-011 aceptado: con el destino ya idéntico, un registro escrito en `.cosa/runs/<ID>/` durante la comparación queda afuera y el comando responde `Sin cambios`. Arreglo: volver a listar el origen también en esa rama | Paquete chico, cuando se toque `cosa evidence` | Dictamen de r2 de COSA-011, aceptado por Edu |
| 29 | ~~Sumar la concurrencia forzada (escrituras en paralelo provocadas en un momento exacto) a los ejemplos de borde no material de `cosa/roles/verificador.md`~~ **Hecho** (aprobado por Edu) | Gobierno | Hallazgo 3 de COSA-011 |
| 30 | Borde de COSA-012 aceptado: si el agente verificador no llega a trabajar, `verified_scope` dice igual "y revisión del parche por agente". Mencionarla solo si hubo dictamen del agente | Paquete chico, cuando se toque `verify` | Dictamen de r2 de COSA-012, aceptado por Edu |
| 31 | Gasto del runtime (decisión de Edu, 21-12-2026): el verificador no repite los controles, que corren en `cosa verify` y en CI; el contexto de cada paquete es el completo para la tarea, no archivos enteros (la premisa de COSA); al superar `input_tokens_max`, `run` informa y lo registra, sin cortar; el implementador usa opencode con OpenRouter u Ollama | El rol del verificador ya no repite los controles (aprobado por Edu en el cierre de COSA-012); el resto, paquetes chicos | Hallazgos de COSA-012 |
| 8 | Adopción parcial ejercitada: perímetro declarado y excepciones heredadas sobre un repositorio de prueba | Paquete más documentación | Requisito de la fase 3 |

## Si el agente principal es fx

El rol vive en `cosa/roles/principal.md` y `AGENTS.md` lo referencia, así que fx lo encuentra igual que Claude Code. Lo que cambia es quién te frena:

- **El hook de `.claude/` solo corre en Claude Code.** Con fx nada impide editar `tools/cosa/` o `src/` a mano durante la sesión. La defensa que queda es la de siempre: `cosa scope`, `cosa verify` y CI sobre la rama del paquete.
- **Luna como implementador está probada** (`COSA-001`). Como planificador no: escribir un paquete, su contrato y su oráculo es la parte que más criterio pide. Revisá el paquete a mano antes de congelarlo, o planificá con un modelo más capaz.
- **El verificador no debería ser el mismo modelo** que implementó: `bun run cosa verify <ID> --model <otro-id>`.

Para abrir una sesión de planificación con fx alcanza con:

```text
Sos el agente principal de este repositorio COSA. Seguí cosa/roles/principal.md
y docs/FASE-2.md. Prepará el paquete del pendiente N y mostrámelo antes de congelarlo.
```

## Evidencia

La de cada paquete integrado se copia de `.cosa/runs/<ID>/` a `cosa/evidence/<ID>/`. `COSA-001` a `COSA-012` ya están ahí. Desde COSA-011 se copia con `cosa evidence <ID>`. `COSA-008` tiene nueve revisiones: un registro de verificador por revisión y uno de implementador, salvo r1 y r9, con dos (el 01 de r9 es el intento que cortó la cuota). `COSA-007` tiene un registro de implementador y uno de verificador por revisión (`r1`, `r2`, `r3`); sus commits están en la etiqueta `evidencia/COSA-007`, porque el pull request se integró por squash. El primer registro del verificador de `COSA-001` es la corrida sin parche del hallazgo 3. En `COSA-003` los registros 02 y 03 del implementador son relanzamientos sin cambios, y el 02 del verificador es la corrida sin credenciales.

## Cuándo pasar a la fase 3

Cuando se cumplan las tres:

1. Al menos tres paquetes integrados que haya implementado un agente, con su fila en el registro. **Cumplido:** `COSA-001`, `COSA-002`, `COSA-003` y `COSA-004`.
2. Los pendientes 1 a 4 cerrados, porque son los que hoy obligan a intervenir a mano. **Cumplido.**
3. `cosa plan` o un procedimiento escrito equivalente, para que planificar no dependa de quien conoce la herramienta de memoria. **Cumplido con [PLANIFICAR.md](PLANIFICAR.md)**; `cosa plan` queda para la fase 3.

## Qué no hacer en esta fase

- ~~Aplicar COSA a un proyecto real "para probar". Primero se cierran los pendientes de arriba.~~ Edu decidió pasar a la **Fase 3** con weikiu (un playground de 100 ejercicios de Python, como el de TypeScript): los pendientes de la herramienta se hacen solo si el proyecto real los pide.
- Reescribir la especificación. Los cambios propuestos se anotan en `docs/DECISIONES.md` para la v0.2.
- Agregar dependencias, cambiar de lenguaje o de runtime de agentes sin que Edu lo pida.
- Optimizar para que los paquetes pasen. El dato que importa es cuántos pasan sin ayuda.

## Recomendaciones para el crecimiento

Para la forma de trabajar en esta fase:

1. **Anotar cada corrida el mismo día.** La fila del registro y los hallazgos pierden detalle si se escriben después.
2. **Variar el modelo implementador** en cuanto haya tres paquetes: el mismo paquete con dos modelos es el primer dato comparable y cuesta poco.
3. **Guardar la evidencia de cada paquete al integrarlo** en `cosa/evidence/<ID>/`, como se hizo con `COSA-001`.
4. **Medir el tiempo de planificación.** Es el costo que todavía no aparece en ningún registro y probablemente el mayor.
5. **Cerrar la fase con un resumen de una página:** cuántos paquetes, cuántos sin ayuda, qué cambió en la herramienta y qué pasa a la v0.2.
