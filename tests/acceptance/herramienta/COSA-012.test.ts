// ORÁCULO PROTEGIDO de paquete.COSA-012.
// Runtime opencode: invocación, lectura de eventos, clasificación de fallas, CLI y evidencia.
// Usa un opencode simulado: no hay red ni costo.
// Revisado en r2: la evidencia de verify también lleva runtime.failure.
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readEvidence } from "../../../tools/cosa/controls";
import { opencodeRunner } from "../../../tools/cosa/runner";
import { cleanup, frozenRepo, git, put } from "./fixture";

afterAll(cleanup);

const REPO = join(import.meta.dir, "../../..");
const PERMISSION = { edit: "allow", bash: "allow", external_directory: "deny" };

type Ev = Record<string, unknown>;
const step = (input: number, output: number, cacheRead: number, cost?: number): Ev =>
  ({ type: "step_finish", sessionID: "ses_1", part: { type: "step-finish", tokens: { input, output, reasoning: 0, cache: { read: cacheRead, write: 0 } }, ...(cost === undefined ? {} : { cost }) } });
const tool = (name: string): Ev => ({ type: "tool_use", sessionID: "ses_1", part: { type: "tool", tool: name } });
const text = (t: string): Ev => ({ type: "text", sessionID: "ses_1", part: { type: "text", text: t } });
const error = (data: Record<string, unknown>, name = "APIError"): Ev => ({ type: "error", sessionID: "ses_1", error: { name, data } });
const OK_EVENTS = [
  { type: "step_start", sessionID: "ses_1", part: { type: "step-start" } },
  tool("read"), step(100, 5, 0, 0.003),
  tool("edit"), step(10, 7, 90, 0.001),
  text("Primero."), text("Listo, corregido."),
];

/** opencode simulado: registra argumentos, configuración y entrada; opcionalmente edita; emite eventos. */
function fake(opts: { events?: (Ev | string)[]; exit?: number; stderr?: string; edit?: string; sleep?: number } = {}) {
  const dir = frozenRepo();
  const log = join(dir, "registro-fake");
  put(dir, "registro-fake/eventos.jsonl", (opts.events ?? OK_EVENTS).map((e) => typeof e === "string" ? e : JSON.stringify(e)).join("\n") + "\n");
  put(dir, "registro-fake/stderr.txt", opts.stderr ?? "");
  put(dir, "opencode", [
    "#!/bin/sh",
    `for a in "$@"; do printf '%s\\0' "$a"; done > "${log}/args"`,
    `printf '%s' "$OPENCODE_CONFIG_CONTENT" > "${log}/config"`,
    `cat > "${log}/stdin"`,
    opts.sleep ? `sleep ${opts.sleep}` : "",
    opts.edit ? `printf 'hola\\n' > "${opts.edit}"` : "",
    `cat "${log}/eventos.jsonl"`,
    `cat "${log}/stderr.txt" >&2`,
    `exit ${opts.exit ?? 0}`,
  ].join("\n") + "\n");
  chmodSync(join(dir, "opencode"), 0o755);
  return {
    dir, bin: join(dir, "opencode"),
    args: () => readFileSync(join(log, "args"), "utf8").split("\0").slice(0, -1),
    config: () => JSON.parse(readFileSync(join(log, "config"), "utf8")),
    stdin: () => readFileSync(join(log, "stdin"), "utf8"),
    ran: () => existsSync(join(log, "args")),
  };
}
const go = (f: ReturnType<typeof fake>, model: string | undefined = "openrouter/qwen/qwen3-coder", timeoutMs = 20_000) =>
  opencodeRunner(f.bin).run({ cwd: f.dir, prompt: "Corregí el bug.\nSegunda línea", model, timeoutMs });

describe("runtime opencode: invocación", () => {
  test("argumentos exactos, entrada cerrada y permisos por entorno", () => {
    const f = fake();
    const r = go(f);
    expect(opencodeRunner(f.bin).name).toBe("opencode");
    expect(r.ok).toBe(true);
    expect(f.args()).toEqual(["run", "--format", "json", "-m", "openrouter/qwen/qwen3-coder", "Corregí el bug.\nSegunda línea"]);
    expect(f.stdin()).toBe("");
    expect(f.config()).toEqual({ permission: PERMISSION });
  });

  test("con ollama/ suma el proveedor local, con COSA_OLLAMA_URL si está definida", () => {
    const prev = process.env.COSA_OLLAMA_URL;
    try {
      delete process.env.COSA_OLLAMA_URL;
      const a = fake();
      go(a, "ollama/qwen3-coder:30b");
      expect(a.config()).toEqual({ permission: PERMISSION, provider: { ollama: {
        npm: "@ai-sdk/openai-compatible", options: { baseURL: "http://localhost:11434/v1" }, models: { "qwen3-coder:30b": {} },
      } } });
      process.env.COSA_OLLAMA_URL = "http://otra:9999/v1";
      const b = fake();
      go(b, "ollama/qwen3:8b");
      expect(b.config().provider.ollama.options.baseURL).toBe("http://otra:9999/v1");
      expect(b.config().provider.ollama.models).toEqual({ "qwen3:8b": {} });
    } finally {
      if (prev === undefined) delete process.env.COSA_OLLAMA_URL; else process.env.COSA_OLLAMA_URL = prev;
    }
  });

  test("sin modelo no ejecuta nada", () => {
    const f = fake();
    const r = opencodeRunner(f.bin).run({ cwd: f.dir, prompt: "x", timeoutMs: 5_000 });
    expect(f.ran()).toBe(false);
    expect(r).toMatchObject({ ok: false, failure: { kind: "desconocido", detail: "opencode necesita un modelo, por ejemplo openrouter/qwen/qwen3-coder" } });
  });
});

describe("runtime opencode: lectura de eventos", () => {
  test("suma tokens y costo, cuenta pasos y herramientas, toma el último texto", () => {
    const r = go(fake({ events: ["progreso que no es JSON", ...OK_EVENTS] }));
    expect(r).toMatchObject({
      ok: true, output: "Listo, corregido.", session: "ses_1", model: "openrouter/qwen/qwen3-coder",
      steps: 2, toolCalls: 2, tokens: { input: 200, output: 12 },
    });
    expect(r.costUsd).toBeCloseTo(0.004, 10);
    expect(r.failure).toBeUndefined();
  });

  test("sin pasos, tokens y costo son null; sin costo numérico, costo null", () => {
    const none = go(fake({ events: [text("hola")] }));
    expect(none).toMatchObject({ ok: true, output: "hola", steps: 0, toolCalls: 0, tokens: { input: null, output: null }, costUsd: null });
    const free = go(fake({ events: [step(10, 1, 0), text("x")] }));
    expect(free).toMatchObject({ tokens: { input: 10, output: 1 }, costUsd: null });
  });
});

describe("runtime opencode: fallas", () => {
  test("cada error da su tipo y su detalle", () => {
    const cases: [string, Parameters<typeof fake>[0], string, string][] = [
      ["429 con statusCode", { events: [error({ message: "Too many requests", statusCode: 429 })], exit: 1 }, "cuota", "HTTP 429 · Too many requests"],
      ["rate-limited sin código", { events: [error({ message: "z-ai/glm:free is temporarily rate-limited upstream." })], exit: 1 }, "cuota", "temporarily rate-limited upstream"],
      ["401", { events: [error({ message: "No auth credentials found", statusCode: 401 })], exit: 1 }, "autenticacion", "HTTP 401"],
      ["modelo degradado", { events: [error({ message: "Function id 'x': DEGRADED function cannot be invoked", statusCode: 400 })], exit: 1 }, "proveedor", "DEGRADED"],
      ["502", { events: [error({ message: "Bad gateway", statusCode: 502 })], exit: 1 }, "proveedor", "HTTP 502"],
      ["red", { events: [error({ message: "connect ECONNREFUSED 127.0.0.1:11434" })], exit: 1 }, "red", "ECONNREFUSED"],
      ["otra cosa", { events: [error({ message: "Unexpected server error." }, "UnknownError")], exit: 1 }, "desconocido", "Unexpected server error."],
      ["sin mensaje usa el nombre", { events: [error({}, "ProviderInitError")], exit: 1 }, "desconocido", "ProviderInitError"],
      ["error aunque salga con 0", { events: [...OK_EVENTS, error({ message: "Rate limit exceeded" })], exit: 0 }, "cuota", "Rate limit exceeded"],
      ["solo stderr", { events: [], exit: 1, stderr: "boom: algo se rompió" }, "desconocido", "boom: algo se rompió"],
      ["stderr con señal", { events: [], exit: 1, stderr: "fetch failed" }, "red", "fetch failed"],
      ["sin nada", { events: [], exit: 3 }, "desconocido", "opencode terminó con código 3"],
    ];
    for (const [name, opts, kind, detail] of cases) {
      const r = go(fake(opts));
      expect({ name, ok: r.ok, kind: r.failure?.kind as string | undefined }).toEqual({ name, ok: false, kind });
      expect({ name, detail: r.failure?.detail.includes(detail), error: r.error === r.failure?.detail }).toEqual({ name, detail: true, error: true });
    }
  });

  test("la primera fila de la tabla que coincide gana, en el orden de los eventos y después stderr", () => {
    const r = go(fake({ events: [error({ message: "red caída: ECONNRESET" }), error({ message: "x", statusCode: 429 })], exit: 1 }));
    expect(r.failure?.kind as string).toBe("cuota");
    expect(r.failure?.detail).toBe("HTTP 429 · x");
    // Misma fila en un evento y en stderr: gana el evento.
    const both = go(fake({ events: [error({ message: "límite", statusCode: 429 })], exit: 1, stderr: "Rate limited · reintentando" }));
    expect(both.failure?.detail).toBe("HTTP 429 · límite");
  });

  test("la entrada estándar llega cerrada aunque la del proceso que llama siga abierta", async () => {
    const f = fake();
    put(f.dir, "llamar.ts", `import { opencodeRunner } from "${join(REPO, "tools/cosa/runner")}";
const r = opencodeRunner("${f.bin}").run({ cwd: "${f.dir}", prompt: "x", model: "openrouter/m", timeoutMs: 3000 });
console.log(JSON.stringify({ ok: r.ok, kind: r.failure?.kind ?? null }));
process.exit(0);
`);
    const child = Bun.spawn(["bun", join(f.dir, "llamar.ts")], { stdin: "pipe", stdout: "pipe" }); // stdin abierto, nunca se cierra
    const out = await new Response(child.stdout).text();
    await child.exited;
    expect(JSON.parse(out.trim())).toEqual({ ok: true, kind: null });
  }, 20_000);

  test("sin ejecutable es no_instalado; tiempo agotado es tiempo", () => {
    const f = fake();
    const missing = opencodeRunner(join(f.dir, "no-existe")).run({ cwd: f.dir, prompt: "x", model: "openrouter/m", timeoutMs: 5_000 });
    expect(missing).toMatchObject({ ok: false, failure: { kind: "no_instalado",
      detail: `No se encontró "${join(f.dir, "no-existe")}". Instalar opencode (npm install -g opencode-ai) o definir COSA_OPENCODE.` } });
    const slow = go(fake({ sleep: 5 }), "openrouter/m", 500);
    expect(slow.failure?.kind as string).toBe("tiempo");
  });
});

describe("CLI con --runtime", () => {
  const cli = (root: string, env: Record<string, string>, ...args: string[]) => spawnSync("bun", [join(REPO, "tools/cosa/cli.ts"), ...args],
    { cwd: root, encoding: "utf8", env: { ...process.env, COSA_ROOT: root, ...env }, timeout: 60_000 });

  test("cosa run con opencode registra runtime, modelo, tokens y costo, y no la clave", () => {
    const f = fake();
    const root = frozenRepo();
    put(f.dir, "opencode", readFileSync(f.bin, "utf8").replace(`cat "${join(f.dir, "registro-fake")}/eventos.jsonl"`,
      `printf 'hola\\n' > src/a.txt\ncat "${join(f.dir, "registro-fake")}/eventos.jsonl"`));
    const r = cli(root, { COSA_OPENCODE: f.bin, OPENROUTER_API_KEY: "sk-or-clave-de-prueba" }, "run", "X-1", "--runtime", "opencode", "--model", "openrouter/qwen/qwen3-coder");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("runtime opencode");
    const [e] = readEvidence(root, "X-1");
    expect(e).toMatchObject({ role: "implementador", model: "openrouter/qwen/qwen3-coder", runtime: { name: "opencode", steps: 2, tool_calls: 2 }, tokens: { input: 200, output: 12 } });
    expect((e as unknown as { cost_usd: number }).cost_usd).toBeCloseTo(0.004, 10);
    const runs = join(root, ".cosa/runs/X-1");
    for (const file of readdirSync(runs)) expect(readFileSync(join(runs, file), "utf8")).not.toContain("sk-or-clave-de-prueba");
  });

  test("cosa verify con opencode toma el dictamen y registra el runtime", () => {
    const root = frozenRepo();
    put(root, "src/a.txt", "hola\n");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "parche");
    const f = fake({ events: [step(50, 5, 0, 0.002), text("Revisé el parche.\nDICTAMEN: favorable")] });
    const r = cli(root, { COSA_OPENCODE: f.bin }, "verify", "X-1", "--runtime", "opencode", "--model", "ollama/qwen3-coder:30b");
    expect(r.status).toBe(0);
    expect(f.args().slice(0, 5)).toEqual(["run", "--format", "json", "-m", "ollama/qwen3-coder:30b"]);
    const e = readEvidence(root, "X-1").at(-1)!;
    expect(e).toMatchObject({ role: "verificador", verdict: "favorable", runtime: { name: "opencode", failure: null, error: null } });
    expect((e as unknown as { cost_usd: number }).cost_usd).toBeCloseTo(0.002, 10);
  });

  test("cosa verify con opencode cortado por el proveedor: pendiente y el tipo de falla en la evidencia", () => {
    const root = frozenRepo();
    put(root, "src/a.txt", "hola\n");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "parche");
    const f = fake({ events: [error({ message: "Too many requests", statusCode: 429 })], exit: 1 });
    const r = cli(root, { COSA_OPENCODE: f.bin }, "verify", "X-1", "--runtime", "opencode", "--model", "openrouter/qwen/qwen3-coder");
    expect(r.status).toBe(2);
    const e = readEvidence(root, "X-1").at(-1)!;
    expect(e).toMatchObject({ role: "verificador", verdict: "pendiente",
      runtime: { name: "opencode", failure: "cuota", error: "HTTP 429 · Too many requests" } });
  });

  test("runtime desconocido u opencode sin modelo: código 1, una línea y sin efectos", () => {
    for (const cmd of ["run", "verify"]) {
      const root = frozenRepo();
      const head = git(root, "rev-parse", "HEAD");
      const bad = cli(root, {}, cmd, "X-1", "--runtime", "claude");
      expect({ cmd, status: bad.status, out: bad.stdout.trim() }).toEqual({ cmd, status: 1, out: 'Runtime desconocido "claude": usá fx u opencode' });
      const noModel = cli(root, {}, cmd, "X-1", "--runtime", "opencode");
      expect({ cmd, status: noModel.status, out: noModel.stdout.trim() }).toEqual({ cmd, status: 1, out: "--runtime opencode necesita --model <proveedor/modelo>" });
      expect(existsSync(join(root, ".cosa"))).toBe(false);
      expect(git(root, "rev-parse", "HEAD")).toBe(head);
    }
  });
});
