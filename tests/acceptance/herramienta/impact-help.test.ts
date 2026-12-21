// ORÁCULO PROTEGIDO de contract.herramienta.impacto.ayuda.
// Revisado en COSA-007: la ayuda suma la línea de `cosa new` después de impact.
// Revisado en COSA-008: suma la línea de `cosa freeze` después de la de `cosa new`.
// Revisado en COSA-011: suma la línea de `cosa evidence` después de la de `cosa verify`.
// Revisado en COSA-012: run y verify suman --runtime.
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const REPO = join(import.meta.dir, "../../..");
const cli = (...args: string[]) => spawnSync(
  "bun", [join(REPO, "tools/cosa/cli.ts"), ...args], { cwd: REPO, encoding: "utf8" },
);

const expectedHelp = [
  "cosa — herramienta de la semilla COSA v0.1",
  "",
  "  cosa tree                       Árbol lógico de dominios y capacidades",
  "  cosa find <términos>            Candidatos a reutilizar antes de crear una capacidad",
  "  cosa context <paquete|capacidad> Qué leer, en qué orden y cuánto pesa frente al presupuesto",
  "  cosa impact <capacidad>         Consumidores directos y transitivos de una capacidad",
  "  cosa new <ID> --capability <capacidad> --edit <ruta>",
  "                                  Borrador de paquete, oráculo y check para planificar",
  "  cosa freeze <ID>                Congela un paquete listo en la rama cosa/<ID>",
  '  cosa validate                   Control "Estructura": esquemas, referencias, cruces y ciclos',
  '  cosa scope <paquete> [--head R] Control "Alcance": parche dentro de write_allowlist',
  '  cosa secrets                    Control "Seguridad" mínimo: secretos evidentes',
  "  cosa run <paquete> [--runtime R] [--model M]",
  "                                  Lanza al implementador (fx u opencode) y repara o escala según el presupuesto",
  "  cosa verify <paquete> [--head R] [--runtime R] [--model M] [--no-agent]",
  "                                  Verificación independiente en checkout limpio, con dictamen",
  "  cosa evidence <ID>              Copia la evidencia de .cosa/runs/<ID>/ a cosa/evidence/<ID>/",
  "",
].join("\n");

test("help mueve solo la línea de impact: entre context y validate", () => {
  const help = cli("help");
  expect(help.status).toBe(0);
  expect(help.stderr).toBe("");
  expect(help.stdout).toBe(expectedHelp);
});

test("sin comando o con uno desconocido se conserva la ayuda y el código de salida", () => {
  const help = cli("help");
  const noCommand = cli();
  const unknown = cli("comando-desconocido");
  expect(noCommand.status).toBe(0);
  expect(unknown.status).toBe(1);
  expect(noCommand.stdout).toBe(help.stdout);
  expect(unknown.stdout).toBe(help.stdout);
  expect(noCommand.stderr).toBe("");
  expect(unknown.stderr).toBe("");
});
