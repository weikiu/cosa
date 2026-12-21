// Frontera con el runtime que ejecuta a un agente. COSA solo necesita lanzar una
// sesión nueva en un directorio con una instrucción y conocer el resultado.
// `fxRunner` es la implementación incluida (https://fx.sh, `fx ask --json`).
import { spawnSync } from "node:child_process";

export interface AgentRequest {
  cwd: string;
  prompt: string;
  model?: string;
  timeoutMs: number;
}

export type FailureKind = "cuota" | "autenticacion" | "proveedor" | "red" | "tiempo" | "no_instalado" | "desconocido";
export interface AgentFailure { kind: FailureKind; detail: string }

export interface AgentRun {
  /** El runtime terminó sin error. No dice nada sobre la calidad del trabajo. */
  ok: boolean;
  /** Respuesta final del agente. */
  output: string;
  model: string;
  session: string;
  steps: number | null;
  toolCalls: number | null;
  /** null cuando el runtime no informa el dato. */
  tokens: { input: number | null; output: number | null };
  /** null cuando el runtime no informa costo. */
  costUsd: number | null;
  /** Opcional para los runners anteriores a la clasificación de fallas. */
  failure?: AgentFailure;
  error?: string;
  durationMs: number;
}

export interface Runner {
  name: string;
  run(request: AgentRequest): AgentRun;
}

interface FxJson {
  output?: string; final_output?: string; exit_code?: number; model?: string; session_id?: string;
  steps?: number; tool_calls?: unknown[]; usage?: { input_tokens: number | null; output_tokens: number | null };
  error?: string;
}

// El orden importa incluso cuando las señales vienen de fuentes distintas.
const failureSignals: [FailureKind, RegExp][] = [
  ["cuota", /\bHTTP\s+429\b|usage_limit_reached|\brate[ -]limit(?:ed)?\b/i],
  ["autenticacion", /\bHTTP\s+40[13]\b|MissingCredentials|\bunauthorized\b/i],
  ["proveedor", /\bHTTP\s+5\d{2}\b|\boverloaded\b|\bDEGRADED\b/i],
  ["red", /ECONNRESET|ENOTFOUND|ECONNREFUSED|\bfetch failed\b|\bnetwork\b/i],
];

function classify(details: string[], fallback: string): AgentFailure {
  for (const [kind, signal] of failureSignals) {
    const detail = details.find((text) => signal.test(text));
    if (detail) return { kind, detail };
  }
  return { kind: "desconocido", detail: details.find(Boolean) || fallback };
}

/** Ejecuta al agente con `fx ask --json`. Cada llamada es una sesión nueva y no se guarda. */
export function fxRunner(binary = process.env.COSA_FX ?? "fx"): Runner {
  return {
    name: "fx",
    run({ cwd, prompt, model, timeoutMs }) {
      const args = ["ask", "--json", "--no-save", "--permission-mode", "auto"];
      if (model) args.push("--model", model);
      const started = Date.now();
      const r = spawnSync(binary, args, {
        cwd, input: prompt, encoding: "utf8", timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024,
      });
      const durationMs = Date.now() - started;
      const empty = { output: "", model: model ?? "", session: "", steps: null, toolCalls: null, tokens: { input: null, output: null }, costUsd: null, durationMs };
      if (r.error) {
        const code = (r.error as NodeJS.ErrnoException).code;
        const failure: AgentFailure = code === "ENOENT"
          ? { kind: "no_instalado", detail: `No se encontró "${binary}". Instalar fx (https://fx.sh) o definir COSA_FX.` }
          : code === "ETIMEDOUT" ? { kind: "tiempo", detail: "Tiempo agotado" }
          : { kind: "desconocido", detail: r.error.message || "No se pudo ejecutar fx" };
        return { ok: false, ...empty, failure, error: failure.detail };
      }
      const stderr = r.status !== 0 ? r.stderr.trim() : "";
      let json: FxJson;
      try {
        json = JSON.parse(r.stdout.trim().split("\n").at(-1) ?? "");
        if (!json || typeof json !== "object" || Array.isArray(json)) throw new Error();
      } catch {
        const text = (r.stderr.trim() || r.stdout.trim()).slice(-300);
        const failure = classify([stderr], `Salida no reconocida de fx${text ? `: ${text}` : ""}`);
        return { ok: false, ...empty, failure, error: failure.detail };
      }
      const output = json.final_output || json.output || "";
      const lastLine = (json.final_output ?? output).trimEnd().split("\n").at(-1) ?? "";
      const marker = lastLine.indexOf("API request failed");
      const finalError = marker === -1 ? "" : lastLine.slice(marker);
      const jsonError = json.error?.trim() ?? "";
      const ok = r.status === 0 && (json.exit_code ?? 0) === 0 && !jsonError && !finalError;
      const failure = ok ? undefined : classify([jsonError, finalError, stderr],
        output.trim() || `fx terminó con ${r.signal ? `la señal ${r.signal}` : `código ${r.status || json.exit_code || 0}`}`);
      return {
        ok,
        output,
        model: json.model || model || "",
        session: json.session_id ?? "",
        steps: json.steps ?? null,
        toolCalls: json.tool_calls?.length ?? null,
        tokens: { input: json.usage?.input_tokens ?? null, output: json.usage?.output_tokens ?? null },
        costUsd: null, // fx ask no informa costo
        failure,
        error: failure?.detail,
        durationMs,
      };
    },
  };
}

interface OpencodeEvent {
  type?: string;
  sessionID?: string;
  part?: { text?: string; tokens?: { input?: number; output?: number; cache?: { read?: number } }; cost?: number };
  error?: { name?: string; data?: { statusCode?: number; message?: string } };
}

/** Ejecuta una sesión nueva de opencode y traduce sus eventos al resultado común. */
export function opencodeRunner(binary = process.env.COSA_OPENCODE ?? "opencode"): Runner {
  return {
    name: "opencode",
    run({ cwd, prompt, model, timeoutMs }) {
      const started = Date.now();
      const result: AgentRun = {
        ok: false, output: "", model: model ?? "", session: "", steps: 0, toolCalls: 0,
        tokens: { input: null, output: null }, costUsd: null, durationMs: 0,
      };
      const finish = (failure?: AgentFailure): AgentRun => ({
        ...result, ok: !failure, failure, error: failure?.detail, durationMs: Date.now() - started,
      });
      if (!model) return finish({ kind: "desconocido", detail: "opencode necesita un modelo, por ejemplo openrouter/qwen/qwen3-coder" });

      const config = {
        permission: { edit: "allow", bash: "allow", external_directory: "deny" },
        ...(model.startsWith("ollama/") ? { provider: { ollama: {
          npm: "@ai-sdk/openai-compatible",
          options: { baseURL: process.env.COSA_OLLAMA_URL ?? "http://localhost:11434/v1" },
          models: { [model.slice("ollama/".length)]: {} },
        } } } : {}),
      };
      const r = spawnSync(binary, ["run", "--format", "json", "-m", model, prompt], {
        cwd, env: { ...process.env, OPENCODE_CONFIG_CONTENT: JSON.stringify(config) },
        stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024,
      });

      const errors: string[] = [];
      let steps = 0, toolCalls = 0, input = 0, output = 0;
      for (const line of (r.stdout ?? "").split("\n")) {
        let event: OpencodeEvent | null;
        try { event = JSON.parse(line); } catch { continue; }
        if (!event || typeof event !== "object") continue;
        if (!result.session && typeof event.sessionID === "string") result.session = event.sessionID;
        const part = event.part;
        switch (event.type) {
          case "text":
            if (typeof part?.text === "string") result.output = part.text;
            break;
          case "tool_use": toolCalls++; break;
          case "step_finish":
            steps++;
            input += (part?.tokens?.input ?? 0) + (part?.tokens?.cache?.read ?? 0);
            output += part?.tokens?.output ?? 0;
            if (typeof part?.cost === "number") result.costUsd = (result.costUsd ?? 0) + part.cost;
            break;
          case "error": {
            const data = event.error?.data;
            const message = data?.message?.trim() || event.error?.name?.trim() || "";
            errors.push(data?.statusCode == null ? message : `HTTP ${data.statusCode}${message ? ` · ${message}` : ""}`);
            break;
          }
        }
      }
      result.steps = steps;
      result.toolCalls = toolCalls;
      if (steps) result.tokens = { input, output };

      if (r.error) {
        const code = (r.error as NodeJS.ErrnoException).code;
        if (code === "ENOENT") return finish({ kind: "no_instalado",
          detail: `No se encontró "${binary}". Instalar opencode (npm install -g opencode-ai) o definir COSA_OPENCODE.` });
        if (code === "ETIMEDOUT") return finish({ kind: "tiempo", detail: "Tiempo agotado" });
      }
      if (!r.error && r.status === 0 && !errors.length) return finish();
      const stderr = (r.stderr ?? "").trim();
      const fallback = r.error?.message || `opencode terminó con ${r.signal ? `la señal ${r.signal}` : `código ${r.status}`}`;
      const failure = classify([...errors, stderr], fallback);
      if (failure.kind === "desconocido" && !errors.some(Boolean) && stderr) failure.detail = stderr.slice(-300);
      return finish(failure);
    },
  };
}
