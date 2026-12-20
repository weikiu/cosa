// Capacidad: herramienta.ejecutar_paquete — ciclo implementar → controlar → reparar o escalar
// (secciones 4, 5 y 8). Lanza al implementador con un runtime de agentes y hace cumplir
// los límites de intentos y tiempo del perfil de presupuesto.
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { controlsSummary, environment, readEvidence, runControls, runsDir, writeEvidence, type ControlResult } from "./controls";
import { PATHS, isFile, readYaml, type Package, type Profile, type Result } from "./model";
import { fxRunner, type AgentFailure, type AgentRun, type FailureKind, type Runner } from "./runner";
import { scope } from "./scope";
import { gitVcs, type RunVcs, type Vcs } from "./vcs";

export interface RunOptions {
  model?: string;
  runner?: Runner;
  vcs?: Vcs;
  log?: (line: string) => void;
}

export type Decision = "verificar" | "escalar" | "bloqueado";
export interface RunResult extends Result { decision: Decision }

function implementerPrompt(pkg: Package, failures: ControlResult[]): string {
  const base = [
    `Sos el IMPLEMENTADOR del paquete ${pkg.id} (revisión ${pkg.revision}) en este repositorio COSA.`,
    `1. Leé cosa/roles/implementador.md y seguilo al pie de la letra.`,
    `2. Leé cosa/packages/${pkg.id}.yaml completo: define objetivo, contrato, rutas editables y criterios de aceptación.`,
    `3. Editá únicamente las rutas de write_allowlist. No toques el oráculo, el paquete ni las políticas.`,
    `4. Antes de terminar corré: ${pkg.acceptance.commands.local}`,
    `5. No hagas commits: el orquestador registra tu parche.`,
    `Terminá con un resumen breve: qué cambiaste, qué comprobaste y qué incógnitas quedan.`,
    `Si se cumple alguna condición de stop_if, detenete y explicala en lugar de improvisar.`,
  ];
  if (failures.length === 0) return base.join("\n");
  const evidence = failures.map((f) =>
    `### Control fallido: ${f.id}\nComando: ${f.command}\nSalida (final):\n${f.tail}`).join("\n\n");
  return [
    ...base, "",
    "Este es un intento de REPARACIÓN. Tu parche anterior ya está registrado en el árbol de trabajo.",
    "Corregí solo lo necesario para que estos controles aprueben, sin ampliar el alcance:", "", evidence,
  ].join("\n");
}

function interruption(kind: FailureKind, runtime: string, id: string): [reason: string, action: string] | undefined {
  switch (kind) {
    case "cuota": return [`el proveedor de ${runtime} alcanzó su límite de uso`, `Volvé a correr cosa run ${id} cuando se renueve la cuota.`];
    case "autenticacion": return [`el proveedor de ${runtime} rechazó las credenciales`, `Revisá el inicio de sesión de ${runtime} y volvé a correr cosa run ${id}.`];
    case "red": return [`no se pudo conectar con el proveedor de ${runtime}`, `Revisá la conexión y volvé a correr cosa run ${id}.`];
    case "proveedor": return [`el proveedor de ${runtime} falló`, `Volvé a correr cosa run ${id} más tarde.`];
  }
}

function canRestore(vcs: Vcs): vcs is RunVcs {
  return "snapshotInterruption" in vcs && typeof vcs.snapshotInterruption === "function";
}

function saveInterruptedPatch(root: string, pkg: Package, runtime: string, agent: AgentRun, failure: AgentFailure, patch: Buffer): string {
  const dir = runsDir(root, pkg.id);
  // La restauración no debe alcanzar el parche a través de un directorio enlazado.
  for (const parent of [join(root, ".cosa"), join(root, ".cosa", "runs"), dir]) {
    try { mkdirSync(parent); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    if (!lstatSync(parent).isDirectory()) throw new Error(`No es un directorio: ${relative(root, parent)}.`);
  }
  const metadata = {
    runtime, model: agent.model, kind: failure.kind, detail: failure.detail,
    tokens: agent.tokens, minutes: agent.durationMs / 60_000,
  };
  const header = Object.entries(metadata).map(([key, value]) => `# ${key}: ${JSON.stringify(value)}\n`).join("");
  const content = Buffer.concat([Buffer.from(header), patch]);
  for (let n = 1; ; n++) {
    const file = join(dir, `r${pkg.revision}-interrumpido-${String(n).padStart(2, "0")}.patch`);
    try { writeFileSync(file, content, { flag: "wx", mode: 0o600 }); }
    catch (error) {
      // Una creación exclusiva detecta cualquier entrada, incluidos los enlaces rotos.
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw error;
    }
    if (!lstatSync(file).isFile() || !readFileSync(file).equals(content)) {
      throw new Error("No se pudo comprobar el contenido del parche escrito.");
    }
    return relative(root, file);
  }
}

export function run(root: string, id: string | undefined, opts: RunOptions = {}): RunResult {
  const lines: string[] = [];
  const say = (line: string) => { lines.push(line); opts.log?.(line); };
  const stop = (decision: Decision, line: string): RunResult => { say(line); return { ok: decision === "verificar", decision, lines }; };

  if (!id) return stop("bloqueado", "Uso: cosa run <ID-de-paquete> [--model <id>]");
  const pkgPath = `${PATHS.packages}/${id}.yaml`;
  if (!isFile(root, pkgPath)) return stop("bloqueado", `No existe ${pkgPath}`);
  const pkg = readYaml<Package>(root, pkgPath);
  const vcs = opts.vcs ?? gitVcs(root);
  const runner = opts.runner ?? fxRunner();

  const [profileName, profileVersion] = pkg.budgets.split("@");
  const profile = readYaml<{ profiles: Record<string, Profile> }>(root, PATHS.budgets).profiles[profileName!];
  if (!profile || String(profile.version) !== profileVersion) return stop("bloqueado", `El perfil ${pkg.budgets} no existe en ${PATHS.budgets}`);

  // Precondiciones: árbol limpio y paquete congelado sin infracciones previas.
  if (!vcs.isClean()) return stop("bloqueado", "El árbol de trabajo tiene cambios sin registrar. Registralos o descartalos antes de ejecutar.");
  const before = scope(root, id, "HEAD", vcs);
  if (!before.ok) return stop("bloqueado", `El paquete no está listo para ejecutarse:\n${before.lines.join("\n")}`);

  // El presupuesto es del paquete, no de esta invocación: cuenta lo ya consumido.
  const previous = readEvidence(root, id).filter((e) => e.role === "implementador" && e.revision === pkg.revision);
  let attempt = previous.length;
  let spentMs = previous.reduce((sum, e) => sum + e.duration_minutes * 60_000, 0);
  const budgetMs = profile.minutes_max * 60_000;
  let failures: ControlResult[] = [];
  let lastSignature = "";

  say(`${pkg.id} r${pkg.revision} · perfil ${pkg.budgets} · runtime ${runner.name}${opts.model ? ` · modelo ${opts.model}` : ""}`);
  if (attempt) say(`Intentos previos registrados: ${attempt}`);

  while (attempt < profile.attempts_max) {
    if (spentMs >= budgetMs) return stop("escalar", `ESCALAR: se agotó el tiempo del perfil (${profile.minutes_max} min).`);
    say(`\nIntento ${attempt + 1}/${profile.attempts_max}${failures.length ? " (reparación)" : ""}`);

    let capture: ReturnType<RunVcs["snapshotInterruption"]> | undefined;
    try {
      if (canRestore(vcs)) capture = vcs.snapshotInterruption();
    } catch (error) {
      return stop("bloqueado", `No se pudo registrar el estado anterior al intento: ${String(error)}`);
    }
    const agent = runner.run({ cwd: root, prompt: implementerPrompt(pkg, failures), model: opts.model, timeoutMs: budgetMs - spentMs });
    const failure = agent.ok ? undefined : agent.failure;
    const detail = agent.ok ? null : failure?.detail ?? agent.error ?? null;
    const cut = failure && interruption(failure.kind, runner.name, pkg.id);
    if (cut) {
      const [reason, action] = cut;
      say(`INTERRUMPIDO: ${reason} (${failure.detail})`);
      if (capture) {
        let restore: (() => void) | undefined;
        let saved: string | undefined;
        try {
          const interrupted = capture();
          if (interrupted.patch.length) {
            saved = saveInterruptedPatch(root, pkg, runner.name, agent, failure, interrupted.patch);
            restore = () => interrupted.restore();
          }
        } catch (error) {
          say(`  no se pudo guardar el parche (${String(error)}): el árbol quedó como lo dejó el agente`);
        }
        if (restore) {
          try { restore(); }
          catch (error) { say(`  no se pudo restaurar el árbol: ${String(error)}`); }
          say(`  parche a medias guardado en ${saved}`);
        }
      } else if (!vcs.isClean()) {
        say("  El control de versiones no permite guardar y restaurar el intento interrumpido.");
      }
      return stop("bloqueado", `El intento no cuenta. ${action}`);
    }
    const changed = !vcs.isClean();
    if (!agent.ok && !changed) {
      // El runtime no llegó a trabajar: no es un intento del implementador.
      return stop("bloqueado", `El runtime "${runner.name}" falló sin producir cambios: ${detail ?? "error desconocido"}`);
    }
    attempt++;
    const candidate = changed ? vcs.commitAll(`${pkg.id}: intento ${attempt} del implementador`) : vcs.resolve("HEAD")!;
    say(`  candidato ${candidate.slice(0, 10)}${changed ? "" : " (sin cambios)"}`);

    const started = Date.now();
    const controls = runControls(root, pkg);
    const durationMs = agent.durationMs + (Date.now() - started);
    spentMs += durationMs;
    for (const c of controls) say(`  ${c.result.padEnd(15)} ${c.id}`);

    failures = controls.filter((c) => c.result !== "aprobado");
    const signature = failures.map((f) => f.id).sort().join(",");
    const repeated = failures.length > 0 && signature === lastSignature;
    const limits: string[] = [];
    if (attempt >= profile.attempts_max && failures.length) limits.push("intentos");
    if (spentMs >= budgetMs && failures.length) limits.push("tiempo");
    const next = failures.length === 0 ? "verificar" : repeated || limits.length ? "escalar" : "reparar";

    const file = writeEvidence(root, {
      package: pkg.id, revision: pkg.revision, attempt, role: "implementador",
      model: agent.model, session: agent.session,
      base_commit: pkg.base_commit, candidate_commit: candidate,
      context_opened: [], runtime: {
        name: runner.name, steps: agent.steps, tool_calls: agent.toolCalls, error: detail, failure: failure?.kind ?? null,
      },
      commands: controls.map((c) => c.command), environment: environment(),
      controls: controlsSummary(controls),
      duration_minutes: Math.round(durationMs / 600) / 100,
      tokens: agent.tokens, cost_usd: agent.costUsd,
      limits_reached: limits, next_decision: next,
      summary: agent.output.slice(0, 4000),
    });
    say(`  evidencia ${file.replace(`${root}/`, "")}`);

    if (next === "verificar") return stop("verificar", `\nTodos los controles aprobados. Siguiente paso: cosa verify ${pkg.id}`);
    if (repeated) return stop("escalar", `\nESCALAR: la misma causa (${signature}) se repitió después de una reparación.`);
    lastSignature = signature;
  }
  return stop("escalar", `\nESCALAR: se agotaron los ${profile.attempts_max} intentos del perfil. El candidato queda sin integrar.`);
}
