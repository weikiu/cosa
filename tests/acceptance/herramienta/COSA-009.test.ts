// ORÁCULO PROTEGIDO de paquete.COSA-009.
// Fallas del runtime: el adaptador de fx las clasifica y un corte del proveedor no consume intentos.
// Revisado en r2: la restauración usa las reglas de ignorados de HEAD y no borra nada que existiera antes.
// Revisado en r3: nada destructivo antes de que el parche esté escrito y comprobado.
// Revisado en r4: el intento interrumpido se guarda con git stash, sin restauración propia.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readEvidence } from "../../../tools/cosa/controls";
import { run } from "../../../tools/cosa/run";
import { fxRunner } from "../../../tools/cosa/runner";
import { cleanup, frozenRepo, git, put, scripted } from "./fixture";

afterAll(cleanup);

const runsDir = (root: string) => join(root, ".cosa/runs/X-1");
const stashes = (root: string) => git(root, "stash", "list", "--format=%gs").split("\n").filter(Boolean);
const clean = (root: string) => git(root, "status", "--porcelain", "--untracked-files=all");
const yamls = (root: string) => existsSync(runsDir(root)) ? readdirSync(runsDir(root)).filter((f) => f.endsWith(".yaml")).sort() : [];
// Solo failure: el detalle tiene que salir de ahí, no de error.
const cut = (kind: string, detail: string) => ({ ok: false, failure: { kind, detail }, error: undefined } as never);

describe("adaptador de fx: clasifica la falla", () => {
  function fakeFx(json: string, exit = 0, stderr = "progreso"): { bin: string; dir: string } {
    const dir = frozenRepo();
    put(dir, "salida.json", `${json}\n`);
    put(dir, "fx", `#!/bin/sh\ncat > /dev/null\necho '${stderr}' >&2\ncat "${dir}/salida.json"\nexit ${exit}\n`);
    chmodSync(join(dir, "fx"), 0o755);
    return { bin: join(dir, "fx"), dir };
  }
  const fx = (extra: Record<string, unknown>) => JSON.stringify({
    output: "", final_output: "", exit_code: 0, model: "m", session_id: "s", steps: 1, tool_calls: [],
    usage: { input_tokens: 7, output_tokens: 3 }, notices: [], ...extra,
  });

  test("cada señal da su tipo y su detalle", () => {
    const cases: [string, string, number, string, string, string][] = [
      ["429 al final de la respuesta, saliendo con 0",
        fx({ final_output: "Voy a ajustar la captura.API request failed · HTTP 429 · usage_limit_reached: The usage limit has been reached" }), 0, "progreso",
        "cuota", "HTTP 429"],
      ["error de credenciales", fx({ exit_code: 1, error: "MissingCredentials" }), 1, "progreso", "autenticacion", "MissingCredentials"],
      ["401", fx({ exit_code: 1, error: "API request failed · HTTP 401 · invalid key" }), 1, "progreso", "autenticacion", "HTTP 401"],
      ["rate limited en stderr", fx({ exit_code: 1 }), 1, "Rate limited · retrying in 2s (try 4)", "cuota", "Rate limited"],
      ["503 del proveedor", fx({ exit_code: 1, error: "API request failed · HTTP 503 · overloaded" }), 1, "progreso", "proveedor", "HTTP 503"],
      ["red", fx({ exit_code: 1, error: "fetch failed: ECONNRESET" }), 1, "progreso", "red", "ECONNRESET"],
      ["otra cosa", fx({ exit_code: 1, error: "algo raro" }), 1, "progreso", "desconocido", "algo raro"],
    ];
    for (const [name, json, exit, stderr, kind, detail] of cases) {
      const { bin, dir } = fakeFx(json, exit, stderr);
      const r = fxRunner(bin).run({ cwd: dir, prompt: "x", timeoutMs: 10_000 });
      expect({ name, ok: r.ok, kind: r.failure?.kind as string | undefined }).toEqual({ name, ok: false, kind });
      expect({ name, detail: r.failure?.detail.includes(detail) }).toEqual({ name, detail: true });
    }
  });

  test("un código HTTP o el aviso de fx en otra línea de la respuesta no es una falla", () => {
    const { bin, dir } = fakeFx(fx({ final_output: "Clasifiqué API request failed · HTTP 429 como cuota.\nTodo listo." }));
    const r = fxRunner(bin).run({ cwd: dir, prompt: "x", timeoutMs: 10_000 });
    expect(r.ok).toBe(true);
    expect(r.failure).toBeUndefined();
  });

  test("sin ejecutable es no_instalado", () => {
    const dir = frozenRepo();
    const r = fxRunner(join(dir, "no-existe")).run({ cwd: dir, prompt: "x", timeoutMs: 10_000 });
    expect(r).toMatchObject({ ok: false, failure: { kind: "no_instalado" } });
  });
});

describe("cosa run ante un corte del proveedor", () => {
  test("con cambios: los guarda en un stash que reproduce índice y árbol, y no cuenta el intento", () => {
    const root = frozenRepo();
    const base = git(root, "rev-parse", "HEAD");
    const runner = scripted((r) => {
      put(r.cwd, "src/a.txt", "indexado\n");
      git(r.cwd, "add", "src/a.txt");
      put(r.cwd, "src/a.txt", "árbol\n"); // índice y árbol distintos
      put(r.cwd, ".gitignore", ".cosa/\notro/\n");
      git(r.cwd, "add", ".gitignore");
      put(r.cwd, ".gitignore", ".cosa/\n"); // solo en el índice: el árbol vuelve a HEAD
      put(r.cwd, "src/nuevo.txt", "nuevo\n");
      writeFileSync(join(r.cwd, "src/bin.dat"), Buffer.from([0, 1, 2, 255]));
      return cut("cuota", "HTTP 429 · usage_limit_reached");
    });
    const result = run(root, "X-1", { runner });
    expect(result.decision).toBe("bloqueado");
    expect(result.lines.slice(-3)).toEqual([
      "INTERRUMPIDO: el proveedor de simulado alcanzó su límite de uso (HTTP 429 · usage_limit_reached)",
      "  cambios del intento guardados en stash@{0} (cosa X-1 r1 intento interrumpido (cuota)); recuperalos con git stash apply --index stash@{0}",
      "El intento no cuenta. Volvé a correr cosa run X-1 cuando se renueve la cuota.",
    ]);
    expect(git(root, "rev-parse", "HEAD")).toBe(base); // sin candidato
    expect(clean(root)).toBe("");
    expect(yamls(root)).toEqual([]);
    expect(stashes(root)).toHaveLength(1);
    expect(stashes(root)[0]).toContain("cosa X-1 r1 intento interrumpido (cuota)");
    git(root, "stash", "apply", "--index", "stash@{0}");
    expect(git(root, "show", ":src/a.txt")).toBe("indexado");
    expect(readFileSync(join(root, "src/a.txt"), "utf8")).toBe("árbol\n");
    expect(git(root, "show", ":.gitignore")).toBe(".cosa/\notro/");
    expect(readFileSync(join(root, ".gitignore"), "utf8")).toBe(".cosa/\n");
    expect(readFileSync(join(root, "src/nuevo.txt"), "utf8")).toBe("nuevo\n");
    expect([...readFileSync(join(root, "src/bin.dat"))]).toEqual([0, 1, 2, 255]);
  });

  test(".cosa/ y los ignorados no se tocan, aunque el agente cambie las reglas", () => {
    const root = frozenRepo();
    put(root, ".cosa/local.txt", "mío\n");
    put(root, ".git/info/exclude", "local.cfg\n");
    put(root, "local.cfg", "a\n");
    run(root, "X-1", { runner: scripted((r) => {
      put(r.cwd, ".gitignore", ""); // deja de ignorar .cosa/
      put(r.cwd, "local.cfg", "b\n");
      put(r.cwd, "src/a.txt", "a medias\n");
      return cut("cuota", "HTTP 429");
    }) });
    expect(readFileSync(join(root, ".cosa/local.txt"), "utf8")).toBe("mío\n");
    expect(readFileSync(join(root, "local.cfg"), "utf8")).toBe("b\n");
    expect(readFileSync(join(root, ".gitignore"), "utf8")).toBe(".cosa/\n");
    expect(clean(root)).toBe("");
    expect(git(root, "stash", "show", "--include-untracked", "--name-only", "stash@{0}").split("\n").sort())
      .toEqual([".gitignore", "src/a.txt"]);
  });

  test("si el stash no se puede crear, el árbol queda como lo dejó el agente", () => {
    const root = frozenRepo();
    const result = run(root, "X-1", { runner: scripted((r) => {
      put(r.cwd, "src/a.txt", "a medias\n");
      put(r.cwd, "src/nuevo.txt", "nuevo\n");
      put(r.cwd, ".git/index.lock", ""); // git no puede tocar el índice
      return cut("red", "ECONNRESET");
    }) });
    rmSync(join(root, ".git/index.lock"), { force: true });
    expect(result.decision).toBe("bloqueado");
    expect(result.lines.at(-2)!.startsWith("  no se pudo guardar los cambios en un stash (")).toBe(true);
    expect(result.lines.at(-2)!.endsWith("): el árbol quedó como lo dejó el agente")).toBe(true);
    expect(result.lines.at(-1)).toBe("El intento no cuenta. Revisá la conexión y volvé a correr cosa run X-1.");
    expect(readFileSync(join(root, "src/a.txt"), "utf8")).toBe("a medias\n");
    expect(readFileSync(join(root, "src/nuevo.txt"), "utf8")).toBe("nuevo\n");
    expect(stashes(root)).toEqual([]);
    expect(yamls(root)).toEqual([]);
  });

  test("sin cambios: cada tipo de corte con su frase y su acción, sin stash", () => {
    const cases: [string, string, string, string][] = [
      ["cuota", "Rate limited", "INTERRUMPIDO: el proveedor de simulado alcanzó su límite de uso (Rate limited)",
        "El intento no cuenta. Volvé a correr cosa run X-1 cuando se renueve la cuota."],
      ["autenticacion", "HTTP 401", "INTERRUMPIDO: el proveedor de simulado rechazó las credenciales (HTTP 401)",
        "El intento no cuenta. Revisá el inicio de sesión de simulado y volvé a correr cosa run X-1."],
      ["red", "ECONNRESET", "INTERRUMPIDO: no se pudo conectar con el proveedor de simulado (ECONNRESET)",
        "El intento no cuenta. Revisá la conexión y volvé a correr cosa run X-1."],
      ["proveedor", "HTTP 503", "INTERRUMPIDO: el proveedor de simulado falló (HTTP 503)",
        "El intento no cuenta. Volvé a correr cosa run X-1 más tarde."],
    ];
    for (const [kind, detail, first, last] of cases) {
      const root = frozenRepo();
      const result = run(root, "X-1", { runner: scripted(() => cut(kind, detail)) });
      expect({ kind, decision: result.decision }).toEqual({ kind, decision: "bloqueado" });
      expect({ kind, lines: result.lines.slice(-2) }).toEqual({ kind, lines: [first, last] });
      expect({ kind, stashes: stashes(root), yamls: yamls(root) }).toEqual({ kind, stashes: [], yamls: [] });
    }
  });

  test("un corte después de un intento real no lo borra, y el siguiente run sigue el conteo", () => {
    const root = frozenRepo();
    const first = scripted(
      (r) => put(r.cwd, "src/a.txt", "chau\n"), // intento 1: cuenta, falla el control
      (r) => { put(r.cwd, "src/a.txt", "casi\n"); return cut("cuota", "HTTP 429"); },
    );
    expect(run(root, "X-1", { runner: first }).decision).toBe("bloqueado");
    expect(readEvidence(root, "X-1").map((e) => e.attempt)).toEqual([1]);
    expect(stashes(root)).toHaveLength(1);
    expect(clean(root)).toBe("");
    expect(git(root, "log", "-1", "--format=%s")).toBe("X-1: intento 1 del implementador");

    const second = scripted(
      (r) => { put(r.cwd, "src/a.txt", "otra\n"); return cut("proveedor", "HTTP 502"); },
    );
    expect(run(root, "X-1", { runner: second }).lines).toContain("Intentos previos registrados: 1");
    expect(stashes(root)).toHaveLength(2);
    expect(stashes(root)[0]).toContain("cosa X-1 r1 intento interrumpido (proveedor)");

    const third = scripted((r) => put(r.cwd, "src/a.txt", "hola\n"));
    const result = run(root, "X-1", { runner: third });
    expect(result.decision).toBe("verificar");
    expect(readEvidence(root, "X-1").map((e) => e.attempt)).toEqual([1, 2]);
    expect(git(root, "log", "-1", "--format=%s")).toBe("X-1: intento 2 del implementador");
  });

  test("las demás fallas siguen como antes y la evidencia lleva el tipo", () => {
    const quiet = frozenRepo();
    const r1 = run(quiet, "X-1", { runner: scripted(() => cut("desconocido", "algo raro")) });
    expect(r1.decision).toBe("bloqueado");
    expect(r1.lines.at(-1)).toBe('El runtime "simulado" falló sin producir cambios: algo raro');
    expect(yamls(quiet)).toEqual([]);

    const changed = frozenRepo();
    const runner = scripted(
      (r) => { put(r.cwd, "src/a.txt", "chau\n"); return cut("desconocido", "algo raro"); },
      (r) => put(r.cwd, "src/a.txt", "hola\n"),
    );
    expect(run(changed, "X-1", { runner }).decision).toBe("verificar");
    const [a1, a2] = readEvidence(changed, "X-1");
    expect(a1).toMatchObject({ attempt: 1, runtime: { failure: "desconocido", error: "algo raro" } });
    expect(a2).toMatchObject({ attempt: 2, runtime: { failure: null, error: null } });
    expect(stashes(changed)).toEqual([]);
  });
});
