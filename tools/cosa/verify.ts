// Capacidad: herramienta.verificar_candidato — verificación independiente (secciones 5 y 7).
// Parte de un checkout limpio del candidato, corre los controles con la herramienta de la
// revisión de congelamiento (no la del candidato) y pide un dictamen a un agente en sesión nueva.
import { existsSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { controlsSummary, environment, readEvidence, runControls, writeEvidence } from "./controls";
import { PATHS, isFile, readYaml, type Package, type Result } from "./model";
import { fxRunner, type Runner } from "./runner";
import { gitVcs, type Vcs } from "./vcs";

export interface VerifyOptions {
  head?: string;
  model?: string;
  runner?: Runner;
  vcs?: Vcs;
  /** Solo controles automáticos; la aprobación independiente la da una persona. */
  noAgent?: boolean;
  log?: (line: string) => void;
}

export type Verdict = "favorable" | "desfavorable" | "pendiente";
export interface VerifyResult extends Result { verdict: Verdict }

function verifierPrompt(pkg: Package, freeze: string, candidate: string, controls: ReturnType<typeof runControls>): string {
  return [
    `Sos el VERIFICADOR independiente del paquete ${pkg.id} (revisión ${pkg.revision}). Esta es una sesión nueva sobre un checkout limpio del candidato ${candidate}.`,
    `1. Leé cosa/roles/verificador.md y seguilo.`,
    `2. Leé cosa/packages/${pkg.id}.yaml, el contrato de la capacidad y el parche: git diff ${freeze} ${candidate}`,
    `3. Los controles automáticos ya se ejecutaron aparte. Tu trabajo es lo que ellos no ven: que las pruebas ejerzan el punto de entrada real, que se preserven las invariantes del contrato y lo listado en preserve, y que el parche no tenga supuestos sin cubrir.`,
    `4. Podés ejecutar comandos de lectura y pruebas. NO modifiques ningún archivo.`,
    `Resultados de los controles:`,
    ...controls.map((control) => `- ${control.id}: ${control.result}`),
    `Si no hay CI publicado para el commit, los controles que ejecuta ` + '`cosa verify`' + ` valen como su resultado.`,
    `Terminá tu respuesta con una única línea final, exactamente en este formato:`,
    `DICTAMEN: favorable | desfavorable | pendiente`,
    `Usá "desfavorable" solo si un control falla o si encontrás un defecto material, según la sección Dictamen de cosa/roles/verificador.md. Los bordes no materiales van en una sección "Bordes no materiales" de tu respuesta, con su reproducción, y no cambian el dictamen.`,
  ].join("\n");
}

export function parseVerdict(output: string): Verdict {
  const m = [...output.matchAll(/^\s*DICTAMEN:\s*(favorable|desfavorable|pendiente)\s*$/gim)].at(-1);
  return m ? (m[1]!.toLowerCase() as Verdict) : "pendiente";
}

export function verify(root: string, id: string | undefined, opts: VerifyOptions = {}): VerifyResult {
  const lines: string[] = [];
  const say = (line: string) => { lines.push(line); opts.log?.(line); };
  const stop = (verdict: Verdict, line: string): VerifyResult => { say(line); return { ok: verdict === "favorable", verdict, lines }; };

  if (!id) return stop("pendiente", "Uso: cosa verify <ID-de-paquete> [--head <ref>] [--model <id>] [--no-agent]");
  const pkgPath = `${PATHS.packages}/${id}.yaml`;
  if (!isFile(root, pkgPath)) return stop("pendiente", `No existe ${pkgPath}`);
  const vcs = opts.vcs ?? gitVcs(root);
  const runner = opts.runner ?? fxRunner();

  const base = vcs.resolve(readYaml<Package>(root, pkgPath).base_commit);
  const candidate = vcs.resolve(opts.head ?? "HEAD");
  if (!base || !candidate) return stop("pendiente", "No se pudo resolver la base o el candidato.");
  const revisions = vcs.revisionsAfter(base, candidate);
  if (!revisions?.length) return stop("pendiente", "El candidato no desciende de un paquete congelado.");
  const freeze = revisions[0]!;
  if (candidate === freeze) {
    return stop("pendiente", `No hay candidato para verificar: ${id} está congelado y todavía no tiene parche.`);
  }
  const frozenText = vcs.readAt(freeze, pkgPath);
  if (!frozenText) return stop("pendiente", `La revisión de congelamiento no contiene ${pkgPath}`);
  const pkg = parse(frozenText) as Package; // manda el paquete congelado

  // Dos checkouts limpios: el candidato a evaluar y la revisión de congelamiento, de donde
  // sale la herramienta. Así un parche que debilite los controles no se evalúa a sí mismo.
  const work = mkdtempSync(join(tmpdir(), `cosa-verify-${id}-`));
  const candidateDir = join(work, "candidato");
  const trustedDir = join(work, "congelamiento");
  const started = Date.now();
  try {
    if (!vcs.materialize(candidate, candidateDir) || !vcs.materialize(freeze, trustedDir)) {
      return stop("pendiente", "No se pudieron crear los checkouts limpios.");
    }
    for (const dir of [candidateDir, trustedDir]) {
      if (existsSync(join(root, "node_modules")) && !existsSync(join(dir, "node_modules"))) {
        symlinkSync(join(root, "node_modules"), join(dir, "node_modules"), "dir");
      }
    }
    say(`${pkg.id} r${pkg.revision} · congelamiento ${freeze.slice(0, 10)} · candidato ${candidate.slice(0, 10)}`);

    const controls = runControls(candidateDir, pkg, { trustedRoot: trustedDir });
    for (const c of controls) say(`  ${c.result.padEnd(15)} ${c.id}`);
    const failed = controls.filter((c) => c.result === "fallido");
    const unstable = controls.filter((c) => c.result === "infraestructura");

    let agentVerdict: Verdict = "pendiente";
    let agent: ReturnType<Runner["run"]> | undefined;
    let runtimeError: string | null = null;
    let note = "";
    if (failed.length) {
      note = `Controles fallidos: ${failed.map((f) => f.id).join(", ")}`;
    } else if (opts.noAgent) {
      note = "Controles automáticos aprobados. Falta la aprobación independiente de una persona.";
    } else {
      agent = runner.run({ cwd: candidateDir, prompt: verifierPrompt(pkg, freeze, candidate, controls), model: opts.model, timeoutMs: 30 * 60_000 });
      if (!agent.ok) {
        runtimeError = agent.failure?.detail ?? agent.error ?? null;
        note = `El runtime "${runner.name}" falló: ${runtimeError ?? "error desconocido"}`;
      } else if (!vcs.isClean(candidateDir)) note = "El verificador modificó el checkout; su dictamen no se toma.";
      else agentVerdict = parseVerdict(agent.output);
    }

    const verdict: Verdict = failed.length ? "desfavorable"
      : unstable.length ? "pendiente"
      : agentVerdict;
    const attempt = readEvidence(root, pkg.id).filter((e) => e.role === "verificador" && e.revision === pkg.revision).length + 1;
    const file = writeEvidence(root, {
      package: pkg.id, revision: pkg.revision, attempt, role: "verificador",
      model: agent?.model ?? "", session: agent?.session || `checkout limpio ${candidateDir}`,
      base_commit: base, candidate_commit: candidate,
      context_opened: [], runtime: agent ? {
        name: runner.name, steps: agent.steps, tool_calls: agent.toolCalls,
        error: runtimeError, failure: agent.ok ? null : agent.failure?.kind ?? null,
      } : null,
      commands: controls.map((c) => c.command), environment: environment(),
      controls: controlsSummary(controls),
      verified_scope: `Controles ${pkg.acceptance.ci_checks.join(", ")} con la herramienta de ${freeze.slice(0, 10)}${agent ? " y revisión del parche por agente" : ""}`,
      verdict,
      duration_minutes: Math.round((Date.now() - started) / 600) / 100,
      tokens: agent?.tokens ?? { input: null, output: null }, cost_usd: agent?.costUsd ?? null,
      limits_reached: [], next_decision: verdict === "favorable" ? "integrar" : verdict === "desfavorable" ? "reparar" : "escalar",
      summary: (agent?.output ?? note).slice(0, 4000),
    });
    if (note) say(`  ${note}`);
    say(`  evidencia ${file.replace(`${root}/`, "")}`);
    return stop(verdict, `\nDICTAMEN ${verdict.toUpperCase()} para el candidato ${candidate}`);
  } finally {
    vcs.dispose(candidateDir);
    vcs.dispose(trustedDir);
    rmSync(work, { recursive: true, force: true });
  }
}
