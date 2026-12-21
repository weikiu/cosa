#!/usr/bin/env bun
import { context, find, tree } from "./discover";
import { impact } from "./impact";
import { newPackage } from "./new";
import { freezePackage } from "./freeze";
import type { Result } from "./model";
import { scope, scopePrincipal } from "./scope";
import { run } from "./run";
import { opencodeRunner } from "./runner";
import { secrets } from "./secrets";
import { verify } from "./verify";
import { copyEvidence } from "./evidence";
import { validate } from "./validate";

const root = process.env.COSA_ROOT ?? process.cwd();
const [cmd, ...args] = process.argv.slice(2);

const HELP = `cosa — herramienta de la semilla COSA v0.1

  cosa tree                       Árbol lógico de dominios y capacidades
  cosa find <términos>            Candidatos a reutilizar antes de crear una capacidad
  cosa context <paquete|capacidad> Qué leer, en qué orden y cuánto pesa frente al presupuesto
  cosa impact <capacidad>         Consumidores directos y transitivos de una capacidad
  cosa new <ID> --capability <capacidad> --edit <ruta>
                                  Borrador de paquete, oráculo y check para planificar
  cosa freeze <ID>                Congela un paquete listo en la rama cosa/<ID>
  cosa validate                   Control "Estructura": esquemas, referencias, cruces y ciclos
  cosa scope <paquete> [--head R] Control "Alcance": parche dentro de write_allowlist
  cosa secrets                    Control "Seguridad" mínimo: secretos evidentes
  cosa run <paquete> [--runtime R] [--model M]
                                  Lanza al implementador (fx u opencode) y repara o escala según el presupuesto
  cosa verify <paquete> [--head R] [--runtime R] [--model M] [--no-agent]
                                  Verificación independiente en checkout limpio, con dictamen
  cosa evidence <ID>              Copia la evidencia de .cosa/runs/<ID>/ a cosa/evidence/<ID>/`;

/** Valor de una opción `--nombre valor`, y los argumentos posicionales restantes. */
function option(name: string): string | undefined {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  return args.splice(i, 2)[1];
}
function options(name: string): string[] {
  const values: string[] = [];
  for (let i = args.indexOf(name); i >= 0; i = args.indexOf(name)) values.push(args.splice(i, 2)[1] ?? "");
  return values;
}
/** `new` trata otra opción como ausencia de valor y no la consume. */
function newOption(name: string): string | undefined {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const value = args[i + 1];
  if (value === undefined || value.startsWith("--")) {
    args.splice(i, 1);
    return undefined;
  }
  args.splice(i, 2);
  return value;
}
function newOptions(name: string): string[] {
  const values: string[] = [];
  for (let i = args.indexOf(name); i >= 0; i = args.indexOf(name)) {
    const value = args[i + 1];
    if (value === undefined || value.startsWith("--")) {
      args.splice(i, 1);
      values.push("");
    } else {
      args.splice(i, 2);
      values.push(value);
    }
  }
  return values;
}
function flag(name: string): boolean {
  const i = args.indexOf(name);
  if (i >= 0) args.splice(i, 1);
  return i >= 0;
}

function finish(r: Result): never {
  console.log(r.lines.join("\n"));
  process.exit(r.ok ? 0 : 1);
}

function agentOptions() {
  const runtime = args.includes("--runtime") ? newOption("--runtime") ?? "" : "fx";
  if (runtime !== "fx" && runtime !== "opencode") {
    finish({ ok: false, lines: [`Runtime desconocido "${runtime}": usá fx u opencode`] });
  }
  const model = runtime === "opencode" ? newOption("--model") : option("--model");
  if (runtime === "opencode" && !model) {
    finish({ ok: false, lines: ["--runtime opencode necesita --model <proveedor/modelo>"] });
  }
  return { model, runner: runtime === "opencode" ? opencodeRunner() : undefined };
}

switch (cmd) {
  case "tree": finish(tree(root));
  case "find": finish(find(root, args));
  case "impact": finish(args[0] ? impact(root, args[0]) : { ok: false, lines: ["Uso: cosa impact <capacidad>"] });
  case "new": {
    const id = args.shift();
    const capability = newOption("--capability");
    const edits = newOptions("--edit");
    if (!id || !capability) {
      console.log("Uso: cosa new <ID> --capability <capacidad> --edit <ruta> [--edit <ruta>…]");
      process.exit(1);
    }
    finish(newPackage(root, id, { capability, edits }));
  }
  case "freeze": finish(args[0] ? freezePackage(root, args[0]) : { ok: false, lines: ["Uso: cosa freeze <ID>"] });
  case "context": finish(args[0] ? context(root, args[0]) : { ok: false, lines: ["Uso: cosa context <paquete|capacidad>"] });
  case "secrets": finish(secrets(root));
  case "scope": {
    const principal = flag("--principal");
    const base = option("--base");
    const head = option("--head");
    const governanceApproved = flag("--gobierno-aprobado");
    finish(principal
      ? (base
        ? scopePrincipal(root, base, head, { governanceApproved })
        : { ok: false, lines: ["Uso: cosa scope --principal --base <ref> [--head <ref>] [--gobierno-aprobado]"] })
      : scope(root, args[0], head));
  }
  case "run": {
    const agent = agentOptions();
    const r = run(root, args[0], { ...agent, log: console.log });
    process.exit(r.decision === "verificar" ? 0 : r.decision === "escalar" ? 2 : 1);
  }
  case "verify": {
    const head = option("--head");
    const agent = agentOptions();
    const noAgent = flag("--no-agent");
    const r = verify(root, args[0], { ...agent, head, noAgent, log: console.log });
    process.exit(r.verdict === "favorable" ? 0 : r.verdict === "pendiente" ? 2 : 1);
  }
  case "evidence": finish(args[0] ? copyEvidence(root, args[0]) : { ok: false, lines: ["Uso: cosa evidence <ID>"] });
  case "validate": {
    const findings = validate(root);
    for (const f of findings) console.log(`${f.level === "error" ? "ERROR" : "aviso"}  [${f.rule}] ${f.where}: ${f.message}`);
    const errors = findings.filter((f) => f.level === "error").length;
    console.log(errors ? `\n${errors} error(es). La estructura no es conforme.` : `Estructura conforme${findings.length ? ` (${findings.length} aviso(s))` : ""}.`);
    process.exit(errors ? 1 : 0);
  }
  default:
    console.log(HELP);
    process.exit(cmd && cmd !== "help" ? 1 : 0);
}
