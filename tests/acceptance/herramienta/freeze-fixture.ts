// Repositorio git que pasa `cosa validate`, con un paquete V-7 listo para congelar.
// Parte del oráculo protegido de contract.herramienta.congelar.
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stringify } from "yaml";
import { REPO, git, put } from "./fixture";

const temps: string[] = [];
export const cleanupFreeze = () => temps.splice(0).forEach((t) => rmSync(t, { recursive: true, force: true }));

export const PKG = "cosa/packages/V-7.yaml";
export const ORACLE = "tests/acceptance/ventas/V-7.test.ts";
export const CONTRACT = "contracts/ventas/cobrar.md";

/** Repositorio base en `main`, limpio, con un dominio `ventas` y su capacidad `ventas.cobrar`. */
export function baseRepo(): string {
  const root = mkdtempSync(join(tmpdir(), "cosa-freeze-"));
  temps.push(root);
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.name", "prueba");
  git(root, "config", "user.email", "prueba@cosa.invalid");
  git(root, "config", "commit.gpgsign", "false");
  cpSync(join(REPO, "cosa/schemas"), join(root, "cosa/schemas"), { recursive: true });
  put(root, ".gitignore", ".cosa/\n");
  put(root, "cosa/index.yaml", stringify({ cosa: "0.1", system: "prueba", domains: [
    { id: "ventas", responsibility: "Vender", manifest: "manifests/ventas.yaml" },
  ] }));
  put(root, "manifests/ventas.yaml", stringify({
    id: "ventas", parent: null, owner: "equipo", purpose: "Vender", excludes: [], roots: ["src/ventas"],
    capabilities: [{ id: "ventas.cobrar", summary: "Cobra", visibility: "public", entrypoint: "src/ventas/cobrar.ts",
      contract: CONTRACT, checks: ["contract.ventas.cobrar"], dependencies: [] }],
  }));
  put(root, "src/ventas/cobrar.ts", "export const cobrar = () => 0;\n");
  put(root, CONTRACT, "# ventas.cobrar\n\nDevuelve 0.\n");
  put(root, "cosa/checks.yaml", stringify({ checks: {
    "contract.ventas.cobrar": { kind: "acceptance", command: "true" },
  } }));
  put(root, "cosa/policy.yaml", stringify({
    protected: ["cosa/packages/**", "tests/acceptance/**", "cosa/checks.yaml", "cosa/policy.yaml"],
    freeze_allow: ["cosa/packages/**", "tests/acceptance/**", "cosa/checks.yaml", "contracts/**"],
  }));
  put(root, "cosa/budgets.yaml", stringify({ profiles: { economico: {
    version: 1, input_tokens_max: 12000, window_fraction_max: 0.5, effective_window_tokens: null,
    editable_paths_max: 5, attempts_max: 3, minutes_max: 30, usd_max: 2,
  } } }));
  put(root, "cosa/exceptions.yaml", stringify({ exceptions: [] }));
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "base");
  return root;
}

/** Paquete V-7 completo, con base en `base`. `over` reemplaza campos de primer nivel. */
export function packageText(base: string, over: Record<string, unknown> = {}): string {
  return stringify({
    id: "V-7", revision: 1, base_commit: base,
    goal: "Que cosa new <ID> --edit <ruta> no tenga nada que ver: cobrar devuelve 1",
    domain: "ventas", capability: "ventas.cobrar",
    read_first: ["manifests/ventas.yaml", CONTRACT, ORACLE],
    write_allowlist: ["src/ventas/cobrar.ts"],
    work_test: { required: false, reason: "Alcanza con el oráculo" },
    out_of_scope: ["todo lo demás"],
    reuse: { decision: "extender", searched: { terms: ["cobrar"], domains: ["ventas"] },
      candidates: [{ capability: "ventas.cobrar", verdict: "usar", reason: "Es la capacidad" }], note: "Cambiar el valor" },
    contract: { input: "nada", output: "1", errors: "ninguno", effects: "ninguno" },
    setup: ["true"],
    preserve: ["la firma de cobrar"],
    allowed_operations: ["editar src/ventas/cobrar.ts"],
    acceptance: { oracle: { check: "paquete.V-7" }, cases: [{ situación: "llamar a cobrar", devuelve: 1 }],
      ci_checks: ["paquete.V-7"], commands: { local: "grep -q 1 src/ventas/cobrar.ts", ci: "grep -q 1 src/ventas/cobrar.ts" } },
    deliver: ["parche"], budgets: "economico@1", stop_if: ["límite agotado"],
    ...over,
  });
}

/** Deja en el árbol de trabajo, sin registrar, lo que planificó quien congela: paquete, oráculo,
 *  check (que falla porque cobrar todavía devuelve 0) y un cambio de contrato. */
export function plan(root: string, over: Record<string, unknown> = {}, oracleCommand = "grep -q 'cobrar = () => 1' src/ventas/cobrar.ts"): string {
  const base = git(root, "rev-parse", "HEAD");
  put(root, PKG, packageText(base, over));
  put(root, ORACLE, "// ORÁCULO PROTEGIDO de paquete.V-7.\nimport { test } from \"bun:test\";\ntest.todo(\"cobrar devuelve 1\");\n");
  put(root, "cosa/checks.yaml", stringify({ checks: {
    "contract.ventas.cobrar": { kind: "acceptance", command: "true" },
    "paquete.V-7": { kind: "acceptance", command: oracleCommand, paths: [ORACLE] },
  } }));
  put(root, CONTRACT, "# ventas.cobrar\n\nDevuelve 1.\n");
  return base;
}
