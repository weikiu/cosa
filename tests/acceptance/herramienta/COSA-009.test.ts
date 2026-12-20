// ORÁCULO PROTEGIDO de paquete.COSA-009.
// Fallas del runtime: el adaptador de fx las clasifica y un corte del proveedor no consume intentos.
// Revisado en r2: la restauración usa las reglas de ignorados de HEAD y no borra nada que existiera antes.
// Revisado en r3: nada destructivo antes de que el parche esté escrito y comprobado.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readEvidence } from "../../../tools/cosa/controls";
import { run } from "../../../tools/cosa/run";
import { fxRunner } from "../../../tools/cosa/runner";
import { cleanup, frozenRepo, git, put, scripted } from "./fixture";

afterAll(cleanup);

const runsDir = (root: string) => join(root, ".cosa/runs/X-1");
const patches = (root: string) => existsSync(runsDir(root)) ? readdirSync(runsDir(root)).filter((f) => f.endsWith(".patch")).sort() : [];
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
  test("con cambios: guarda el parche, deja el árbol en HEAD, no cuenta el intento y dice qué hacer", () => {
    const root = frozenRepo();
    const head = git(root, "rev-parse", "HEAD");
    const runner = scripted((r) => {
      put(r.cwd, "src/a.txt", "a medias\n");
      put(r.cwd, "src/nuevo.txt", "nuevo\n");
      writeFileSync(join(r.cwd, "src/bin.dat"), Buffer.from([0, 1, 2, 255]));
      return cut("cuota", "HTTP 429 · usage_limit_reached");
    });
    const result = run(root, "X-1", { runner });
    expect(result.decision).toBe("bloqueado");
    expect(result.lines.slice(-3)).toEqual([
      "INTERRUMPIDO: el proveedor de simulado alcanzó su límite de uso (HTTP 429 · usage_limit_reached)",
      "  parche a medias guardado en .cosa/runs/X-1/r1-interrumpido-01.patch",
      "El intento no cuenta. Volvé a correr cosa run X-1 cuando se renueve la cuota.",
    ]);
    expect(git(root, "rev-parse", "HEAD")).toBe(head); // sin candidato
    expect(git(root, "status", "--porcelain", "--untracked-files=all")).toBe(""); // árbol como en HEAD
    expect(yamls(root)).toEqual([]); // sin registro que cuente
    expect(patches(root)).toEqual(["r1-interrumpido-01.patch"]);
    const text = readFileSync(join(runsDir(root), "r1-interrumpido-01.patch"), "utf8");
    expect(text.split("\n")[0]!.startsWith("# ")).toBe(true);
    expect(text).toContain("cuota");
    expect(text).toContain("HTTP 429 · usage_limit_reached");
    git(root, "apply", join(runsDir(root), "r1-interrumpido-01.patch"));
    expect(readFileSync(join(root, "src/a.txt"), "utf8")).toBe("a medias\n");
    expect(readFileSync(join(root, "src/nuevo.txt"), "utf8")).toBe("nuevo\n");
    expect([...readFileSync(join(root, "src/bin.dat"))]).toEqual([0, 1, 2, 255]);
  });

  test("la restauración decide con las reglas de ignorados de HEAD y no borra lo que ya existía", () => {
    // El agente quita la regla que ignora .cosa/: lo local y el parche siguen ahí.
    const a = frozenRepo();
    put(a, ".cosa/local.txt", "mío\n");
    const ra = run(a, "X-1", { runner: scripted((r) => {
      put(r.cwd, ".gitignore", "");
      put(r.cwd, "src/a.txt", "a medias\n");
      return cut("cuota", "HTTP 429");
    }) });
    expect(ra.lines.at(-2)).toBe("  parche a medias guardado en .cosa/runs/X-1/r1-interrumpido-01.patch");
    expect(readFileSync(join(a, ".cosa/local.txt"), "utf8")).toBe("mío\n");
    expect(patches(a)).toEqual(["r1-interrumpido-01.patch"]);
    expect(readFileSync(join(a, ".gitignore"), "utf8")).toBe(".cosa/\n");
    expect(git(a, "status", "--porcelain", "--untracked-files=all")).toBe("");
    const pa = readFileSync(join(runsDir(a), "r1-interrumpido-01.patch"), "utf8");
    expect(pa).not.toContain("local.txt");

    // El agente ignora su propio archivo nuevo: igual es un cambio, se guarda y se quita.
    const b = frozenRepo();
    run(b, "X-1", { runner: scripted((r) => {
      put(r.cwd, ".gitignore", ".cosa/\nsrc/oculto.txt\n");
      put(r.cwd, "src/oculto.txt", "x\n");
      return cut("cuota", "HTTP 429");
    }) });
    expect(existsSync(join(b, "src/oculto.txt"))).toBe(false);
    expect(git(b, "status", "--porcelain", "--untracked-files=all")).toBe("");
    git(b, "apply", join(runsDir(b), "r1-interrumpido-01.patch"));
    expect(readFileSync(join(b, "src/oculto.txt"), "utf8")).toBe("x\n");

    // Un archivo ignorado (exclude local) que ya existía y el agente modificó: no se toca ni va al parche.
    // Un archivo nuevo que las reglas de HEAD ignoran tampoco se borra.
    const c = frozenRepo();
    put(c, ".git/info/exclude", "local.cfg\n*.log\n");
    put(c, "local.cfg", "a\n");
    run(c, "X-1", { runner: scripted((r) => {
      put(r.cwd, "local.cfg", "b\n");
      put(r.cwd, "traza.log", "t\n");
      put(r.cwd, "src/a.txt", "a medias\n");
      return cut("cuota", "HTTP 429");
    }) });
    expect(readFileSync(join(c, "local.cfg"), "utf8")).toBe("b\n");
    expect(readFileSync(join(c, "traza.log"), "utf8")).toBe("t\n");
    const pc = readFileSync(join(runsDir(c), "r1-interrumpido-01.patch"), "utf8");
    expect(pc).not.toContain("local.cfg");
    expect(pc).not.toContain("traza.log");
    expect(pc).toContain("src/a.txt");

    // El agente deja de ignorar un archivo local editando .git/info/exclude, que nada restaura:
    // el archivo ya existía antes del intento, así que no se borra ni va al parche.
    const d = frozenRepo();
    put(d, ".git/info/exclude", "local.cfg\n");
    put(d, "local.cfg", "mío\n");
    run(d, "X-1", { runner: scripted((r) => {
      put(r.cwd, ".git/info/exclude", "");
      put(r.cwd, "src/a.txt", "a medias\n");
      return cut("cuota", "HTTP 429");
    }) });
    expect(readFileSync(join(d, "local.cfg"), "utf8")).toBe("mío\n");
    expect(readFileSync(join(runsDir(d), "r1-interrumpido-01.patch"), "utf8")).not.toContain("local.cfg");
  });

  test("el parche se guarda antes de tocar el árbol: nombre ocupado por un enlace roto y carpeta sin permiso", () => {
    const agent = () => scripted((r) => {
      put(r.cwd, "src/a.txt", "a medias\n");
      put(r.cwd, "src/nuevo.txt", "nuevo\n");
      return cut("cuota", "HTTP 429");
    });

    // Un enlace roto ocupa el nombre: el parche va al siguiente libre y el enlace queda.
    const a = frozenRepo();
    mkdirSync(runsDir(a), { recursive: true });
    symlinkSync(join(a, "no-existe"), join(runsDir(a), "r1-interrumpido-01.patch"));
    const ra = run(a, "X-1", { runner: agent() });
    expect(ra.lines.at(-2)).toBe("  parche a medias guardado en .cosa/runs/X-1/r1-interrumpido-02.patch");
    expect(lstatSync(join(runsDir(a), "r1-interrumpido-01.patch")).isSymbolicLink()).toBe(true);
    expect(lstatSync(join(runsDir(a), "r1-interrumpido-02.patch")).isFile()).toBe(true);
    expect(git(a, "status", "--porcelain", "--untracked-files=all")).toBe("");
    git(a, "apply", join(runsDir(a), "r1-interrumpido-02.patch"));
    expect(readFileSync(join(a, "src/a.txt"), "utf8")).toBe("a medias\n");
    expect(readFileSync(join(a, "src/nuevo.txt"), "utf8")).toBe("nuevo\n");

    // Si no se puede escribir el parche, el árbol queda como lo dejó el agente.
    const b = frozenRepo();
    mkdirSync(runsDir(b), { recursive: true });
    chmodSync(runsDir(b), 0o500);
    try {
      const rb = run(b, "X-1", { runner: agent() });
      expect(rb.decision).toBe("bloqueado");
      expect(rb.lines.at(-2)!.startsWith("  no se pudo guardar el parche (")).toBe(true);
      expect(rb.lines.at(-2)!.endsWith("): el árbol quedó como lo dejó el agente")).toBe(true);
      expect(rb.lines.at(-1)).toBe("El intento no cuenta. Volvé a correr cosa run X-1 cuando se renueve la cuota.");
      expect(readFileSync(join(b, "src/a.txt"), "utf8")).toBe("a medias\n");
      expect(readFileSync(join(b, "src/nuevo.txt"), "utf8")).toBe("nuevo\n");
      expect(yamls(b)).toEqual([]);
    } finally {
      chmodSync(runsDir(b), 0o755);
    }
    expect(patches(b)).toEqual([]);
  });

  test("sin cambios: cada tipo de corte con su frase y su acción, sin parche", () => {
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
      expect({ kind, patches: patches(root), yamls: yamls(root) }).toEqual({ kind, patches: [], yamls: [] });
    }
  });

  test("un corte después de un intento real no lo borra, y el siguiente run sigue la numeración", () => {
    const root = frozenRepo();
    const first = scripted(
      (r) => put(r.cwd, "src/a.txt", "chau\n"), // intento 1: cuenta, falla el control
      (r) => { put(r.cwd, "src/a.txt", "casi\n"); return cut("cuota", "HTTP 429"); },
    );
    expect(run(root, "X-1", { runner: first }).decision).toBe("bloqueado");
    expect(readEvidence(root, "X-1").map((e) => e.attempt)).toEqual([1]);
    expect(patches(root)).toEqual(["r1-interrumpido-01.patch"]);
    expect(git(root, "log", "-1", "--format=%s")).toBe("X-1: intento 1 del implementador");

    const second = scripted(
      (r) => { put(r.cwd, "src/a.txt", "otra\n"); return cut("proveedor", "HTTP 502"); },
    );
    expect(run(root, "X-1", { runner: second }).lines).toContain("Intentos previos registrados: 1");
    expect(patches(root)).toEqual(["r1-interrumpido-01.patch", "r1-interrumpido-02.patch"]);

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
    expect(patches(changed)).toEqual([]);
  });
});
