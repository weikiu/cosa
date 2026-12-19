// ORÁCULO PROTEGIDO de contract.herramienta.nuevo.
// cosa new arma el borrador de un paquete: lo mecánico completo, lo que pide criterio marcado.
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse, stringify } from "yaml";
import { newPackage } from "../../../tools/cosa/new";
import { REPO, git, put } from "./fixture";

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true })));

const CHECKS = "# Registro de prueba: este comentario debe sobrevivir.\nchecks:\n  scope:\n    kind: control\n    command: \"true\"\n";
const ORACLE = "tests/acceptance/ventas/V-7.test.ts";

/** Repositorio con un dominio `ventas`, su capacidad `ventas.cobrar` y el perfil económico. */
function repo(): string {
  const root = mkdtempSync(join(tmpdir(), "cosa-new-"));
  temps.push(root);
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.name", "prueba");
  git(root, "config", "user.email", "prueba@cosa.invalid");
  git(root, "config", "commit.gpgsign", "false");
  put(root, "cosa/index.yaml", stringify({ cosa: "0.1", system: "prueba", domains: [
    { id: "ventas", responsibility: "Vender", manifest: "manifests/ventas.yaml" },
    { id: "ventas.caja", responsibility: "Abrir y cerrar la caja", manifest: "manifests/ventas-caja.yaml" },
  ] }));
  put(root, "manifests/ventas-caja.yaml", stringify({
    id: "ventas.caja", parent: "ventas", owner: "equipo", purpose: "Caja", excludes: [], roots: ["src/ventas/caja"],
    capabilities: [{ id: "ventas.caja.abrir", summary: "Abre la caja", visibility: "public", entrypoint: "src/ventas/caja/abrir.ts",
      contract: "contracts/ventas/caja/abrir.md", checks: [], dependencies: [] }],
  }));
  put(root, "manifests/ventas.yaml", stringify({
    id: "ventas", parent: null, owner: "equipo", purpose: "Vender", excludes: [], roots: ["src/ventas"],
    capabilities: [{ id: "ventas.cobrar", summary: "Cobra", visibility: "public", entrypoint: "src/ventas/cobrar.ts",
      contract: "contracts/ventas/cobrar.md", checks: [], dependencies: [] }],
  }));
  put(root, "cosa/budgets.yaml", stringify({ profiles: { economico: {
    version: 1, input_tokens_max: 12000, window_fraction_max: 0.5, effective_window_tokens: null,
    editable_paths_max: 2, attempts_max: 3, minutes_max: 30, usd_max: 2,
  } } }));
  put(root, "cosa/checks.yaml", CHECKS);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "base");
  return root;
}
const read = (root: string, rel: string) => readFileSync(join(root, rel), "utf8");
const untouched = (root: string) => {
  expect(existsSync(join(root, "cosa/packages"))).toBe(false);
  expect(existsSync(join(root, ORACLE))).toBe(false);
  expect(read(root, "cosa/checks.yaml")).toBe(CHECKS);
};

describe("contract.herramienta.nuevo", () => {
  test("arma paquete, oráculo y check con los valores mecánicos exactos", () => {
    const root = repo();
    const r = newPackage(root, "V-7", { capability: "ventas.cobrar", edits: ["src/ventas/cobrar.ts", "src/ventas/b.ts"] });
    expect(r.ok).toBe(true);
    expect(r.lines).toEqual([
      "  nuevo   cosa/packages/V-7.yaml",
      `  nuevo   ${ORACLE}`,
      "  editado cosa/checks.yaml",
      "Borrador listo. Completá los campos marcados con <…> y los casos del oráculo antes de congelar.",
    ]);

    const pkg = parse(read(root, "cosa/packages/V-7.yaml"));
    expect(pkg.id).toBe("V-7");
    expect(pkg.revision).toBe(1);
    expect(pkg.base_commit).toBe(git(root, "rev-parse", "HEAD"));
    expect(pkg.domain).toBe("ventas");
    expect(pkg.capability).toBe("ventas.cobrar");
    expect(pkg.read_first).toEqual(["manifests/ventas.yaml", "contracts/ventas/cobrar.md", ORACLE]);
    expect(pkg.write_allowlist).toEqual(["src/ventas/cobrar.ts", "src/ventas/b.ts"]);
    expect(pkg.acceptance.oracle.check).toBe("paquete.V-7");
    expect(pkg.acceptance.ci_checks).toEqual(["scope", "manifests", "paquete.V-7", "regression", "security"]);
    expect(pkg.acceptance.commands.local).toBe(`bun test ${ORACLE}`);
    expect(pkg.acceptance.commands.ci).toBe("bunx tsc --noEmit && bun run cosa validate && bun run cosa secrets && bun test && bun run cosa scope V-7");
    expect(pkg.budgets).toBe("economico@1");
    expect(pkg.deliver).toEqual(["parche", "comprobaciones ejecutadas", "resultados", "límites alcanzados"]);
    expect(pkg.stop_if).toEqual(["contrato contradictorio", "ruta adicional", "dependencia no autorizada", "límite agotado"]);
    expect(String(pkg.goal)).toMatch(/^<.+>$/);
    expect(String(pkg.contract.input)).toMatch(/^<.+>$/);

    const oracle = read(root, ORACLE);
    expect(oracle.split("\n")[0]).toBe("// ORÁCULO PROTEGIDO de paquete.V-7.");
    expect(oracle).toContain("test.todo(");
    const run = spawnSync("bun", ["test", ORACLE], { cwd: root, encoding: "utf8" });
    expect(run.status).toBe(0);

    const checks = read(root, "cosa/checks.yaml");
    expect(checks.startsWith(CHECKS)).toBe(true);
    expect(parse(checks).checks["paquete.V-7"]).toEqual({ kind: "acceptance", command: `bun test ${ORACLE}`, paths: [ORACLE] });
    expect(git(root, "status", "--porcelain", "--", "cosa/checks.yaml")).toBe("M cosa/checks.yaml");
    expect(git(root, "rev-parse", "--abbrev-ref", "HEAD")).toBe("main");
  });

  test("cada error deja el repositorio sin tocar y dice por qué", () => {
    const cases: [string, { capability: string; edits: string[] }, string][] = [
      ["v-7", { capability: "ventas.cobrar", edits: ["a"] }, "FALLA  Identificador inválido: v-7"],
      ["V-7", { capability: "ventas.nada", edits: ["a"] }, "FALLA  La capacidad ventas.nada no existe"],
      ["V-7", { capability: "ventas.cobrar", edits: [] }, "FALLA  Falta al menos una ruta editable (--edit)"],
      ["V-7", { capability: "ventas.cobrar", edits: ["src/a.ts", ""] }, "FALLA  Ruta editable vacía en --edit"],
      ["V-7", { capability: "ventas.cobrar", edits: ["  "] }, "FALLA  Ruta editable vacía en --edit"],
      ["V-7", { capability: "ventas.cobrar", edits: ["a", "b", "c"] }, "FALLA  3 rutas editables superan el máximo del perfil (2)"],
    ];
    for (const [id, options, line] of cases) {
      const root = repo();
      const r = newPackage(root, id, options);
      expect(r.ok).toBe(false);
      expect(r.lines).toEqual([line]);
      untouched(root);
    }
  });

  test("un dominio con punto pone el oráculo en una carpeta por nivel", () => {
    const root = repo();
    const oracle = "tests/acceptance/ventas/caja/C-1.test.ts";
    const r = newPackage(root, "C-1", { capability: "ventas.caja.abrir", edits: ["src/ventas/caja/abrir.ts"] });
    expect(r.ok).toBe(true);
    expect(r.lines[1]).toBe(`  nuevo   ${oracle}`);
    const pkg = parse(read(root, "cosa/packages/C-1.yaml"));
    expect(pkg.domain).toBe("ventas.caja");
    expect(pkg.read_first).toEqual(["manifests/ventas-caja.yaml", "contracts/ventas/caja/abrir.md", oracle]);
    expect(pkg.acceptance.commands.local).toBe(`bun test ${oracle}`);
    expect(existsSync(join(root, oracle))).toBe(true);
    expect(parse(read(root, "cosa/checks.yaml")).checks["paquete.C-1"].paths).toEqual([oracle]);
  });

  test("no pisa un paquete, un oráculo ni un check existentes", () => {
    const root = repo();
    put(root, "cosa/packages/V-7.yaml", "id: V-7\n");
    const r = newPackage(root, "V-7", { capability: "ventas.cobrar", edits: ["a"] });
    expect(r).toEqual({ ok: false, lines: ["FALLA  El paquete V-7 ya existe"] });
    expect(read(root, "cosa/packages/V-7.yaml")).toBe("id: V-7\n");

    const other = repo();
    put(other, ORACLE, "// mío\n");
    const r2 = newPackage(other, "V-7", { capability: "ventas.cobrar", edits: ["a"] });
    expect(r2).toEqual({ ok: false, lines: ["FALLA  Ya existe el oráculo o el check de V-7"] });
    expect(read(other, ORACLE)).toBe("// mío\n");
    expect(read(other, "cosa/checks.yaml")).toBe(CHECKS);
  });

  test("la CLI crea el borrador, explica el uso y sale con su código", () => {
    const root = repo();
    const cli = (...args: string[]) => spawnSync("bun", [join(REPO, "tools/cosa/cli.ts"), ...args],
      { cwd: root, encoding: "utf8", env: { ...process.env, COSA_ROOT: root } });
    const ok = cli("new", "V-7", "--capability", "ventas.cobrar", "--edit", "src/ventas/cobrar.ts");
    expect(ok.status).toBe(0);
    expect(ok.stdout).toContain("  nuevo   cosa/packages/V-7.yaml");
    expect(existsSync(join(root, "cosa/packages/V-7.yaml"))).toBe(true);
    expect(cli("new", "V-7", "--capability", "ventas.cobrar", "--edit", "x").status).toBe(1);
    const empty = cli("new", "V-9", "--capability", "ventas.cobrar", "--edit");
    expect(empty.status).toBe(1);
    expect(empty.stdout.trim()).toBe("FALLA  Ruta editable vacía en --edit");
    expect(existsSync(join(root, "cosa/packages/V-9.yaml"))).toBe(false);

    // Revisión 3: una opción sin valor no consume el argumento siguiente si empieza con --.
    const USAGE = "Uso: cosa new <ID> --capability <capacidad> --edit <ruta> [--edit <ruta>…]";
    const cases: [string[], string][] = [
      [["--capability", "ventas.cobrar", "--edit", "--edit", "src/a.ts"], "FALLA  Ruta editable vacía en --edit"],
      [["--edit", "--edit", "src/a.ts", "--capability", "ventas.cobrar"], "FALLA  Ruta editable vacía en --edit"],
      [["--capability", "ventas.cobrar", "--edit", "--capability", "ventas.cobrar"], "FALLA  Ruta editable vacía en --edit"],
      [["--edit", "src/a.ts", "--capability", "ventas.cobrar", "--edit"], "FALLA  Ruta editable vacía en --edit"],
      [["--capability", "--edit", "src/a.ts"], USAGE],
      [["--edit", "src/a.ts", "--capability"], USAGE],
    ];
    for (const [rest, line] of cases) {
      const r = cli("new", "V-10", ...rest);
      expect(r.status).toBe(1);
      expect(r.stdout.trim()).toBe(line);
      expect(existsSync(join(root, "cosa/packages/V-10.yaml"))).toBe(false);
      expect(existsSync(join(root, "tests/acceptance/ventas/V-10.test.ts"))).toBe(false);
    }
    const usage = cli("new", "V-8");
    expect(usage.status).toBe(1);
    expect(usage.stdout.trim()).toBe("Uso: cosa new <ID> --capability <capacidad> --edit <ruta> [--edit <ruta>…]");
  });
});
