// ORÁCULO PROTEGIDO de paquete.COSA-010.
// La instrucción al verificador aplica el criterio de materialidad de cosa/roles/verificador.md
// (pendiente 26): un borde no material se informa y no reabre el paquete.
import { afterAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { readText } from "../../../tools/cosa/model";
import { verify } from "../../../tools/cosa/verify";
import { cleanup, frozenRepo, git, put, scripted } from "./fixture";

afterAll(cleanup);

const REPO = join(import.meta.dir, "../../..");
const RULE = 'Usá "desfavorable" solo si un control falla o si encontrás un defecto material, según la sección Dictamen de cosa/roles/verificador.md. Los bordes no materiales van en una sección "Bordes no materiales" de tu respuesta, con su reproducción, y no cambian el dictamen.';
const OLD = 'Usá "desfavorable" si encontrás un defecto';

function prompt(): string {
  const root = frozenRepo();
  put(root, "src/a.txt", "hola\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "parche");
  const runner = scripted(() => ({ output: "DICTAMEN: favorable" }));
  expect(verify(root, "X-1", { runner }).verdict).toBe("favorable");
  return runner.requests[0]!.prompt;
}

describe("paquete.COSA-010: criterio de materialidad en la instrucción al verificador", () => {
  test("la instrucción incluye la regla textual y una sola vez", () => {
    const p = prompt();
    expect(p.split(RULE)).toHaveLength(2);
  });

  test("la instrucción ya no pide desfavorable ante cualquier defecto", () => {
    expect(prompt()).not.toContain(OLD);
  });

  test("la instrucción sigue mandando a leer el rol y conserva la línea de dictamen", () => {
    const lines = prompt().split("\n");
    expect(lines).toContain("1. Leé cosa/roles/verificador.md y seguilo.");
    expect(lines).toContain("DICTAMEN: favorable | desfavorable | pendiente");
  });

  test("el rol define defecto material y la sección de bordes no materiales", () => {
    const role = readText(REPO, "cosa/roles/verificador.md");
    expect(role).toContain("Un defecto es **material** si");
    expect(role).toContain("**Bordes no materiales**");
  });
});
