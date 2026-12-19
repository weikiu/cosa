import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stringify } from "yaml";
import { PATHS, capabilityIndex, loadManifests, readText, readYaml, type Profile } from "./model";
import { gitVcs, type Vcs } from "./vcs";

export function newPackage(root: string, id: string, options: { capability: string; edits: string[]; vcs?: Vcs }) {
  const packagePath = `${PATHS.packages}/${id}.yaml`;
  const oracle = "tests/acceptance";
  const check = `paquete.${id}`;
  const fail = (line: string) => ({ ok: false, lines: [line] });
  if (existsSync(join(root, packagePath))) return fail(`FALLA  El paquete ${id} ya existe`);
  if (!/^[A-Z][A-Z0-9]*-[0-9]+$/.test(id)) return fail(`FALLA  Identificador inválido: ${id}`);

  const { index, manifests } = loadManifests(root);
  const found = capabilityIndex(manifests).get(options.capability);
  if (!found) return fail(`FALLA  La capacidad ${options.capability} no existe`);
  if (!options.edits.length) return fail("FALLA  Falta al menos una ruta editable (--edit)");
  if (options.edits.some((edit) => !edit.trim())) return fail("FALLA  Ruta editable vacía en --edit");
  const profile = readYaml<{ profiles: { economico: Profile } }>(root, "cosa/budgets.yaml").profiles.economico;
  if (options.edits.length > profile.editable_paths_max) return fail(`FALLA  ${options.edits.length} rutas editables superan el máximo del perfil (${profile.editable_paths_max})`);

  const domain = found.domain.id;
  const domainDir = domain.replaceAll(".", "/");
  const oraclePath = `${oracle}/${domainDir}/${id}.test.ts`;
  const checksPath = PATHS.checks;
  const checksText = readText(root, checksPath);
  const parsedChecks = readYaml<{ checks: Record<string, unknown> }>(root, checksPath);
  if (existsSync(join(root, oraclePath)) || Object.hasOwn(parsedChecks.checks, check)) return fail(`FALLA  Ya existe el oráculo o el check de ${id}`);

  const base = (options.vcs ?? gitVcs(root)).resolve("HEAD");
  if (!base) throw new Error("No se pudo resolver HEAD");
  const contract = found.cap.contract;
  const pkg = {
    id, revision: 1, base_commit: base,
    goal: "<Completar el objetivo>", domain, capability: options.capability,
    read_first: [index.domains.find((d) => d.id === domain)!.manifest, contract, oraclePath],
    write_allowlist: options.edits,
    out_of_scope: "<Completar lo que queda fuera>",
    work_test: { required: false, reason: "<Completar el motivo>" },
    reuse: "<Completar la decisión de reutilización>",
    contract: { input: "<Completar entradas>", output: "<Completar salidas>", errors: "<Completar errores>", effects: "<Completar efectos>" },
    preserve: "<Completar lo que se preserva>",
    allowed_operations: "<Completar las operaciones permitidas>",
    acceptance: {
      oracle: { check },
      ci_checks: ["scope", "manifests", check, "regression", "security"],
      commands: {
        local: `bun test ${oraclePath}`,
        ci: `bunx tsc --noEmit && bun run cosa validate && bun run cosa secrets && bun test && bun run cosa scope ${id}`,
      },
      cases: "<Completar los casos de aceptación>",
    },
    setup: "<Completar preparación>",
    budgets: "economico@1",
    deliver: ["parche", "comprobaciones ejecutadas", "resultados", "límites alcanzados"],
    stop_if: ["contrato contradictorio", "ruta adicional", "dependencia no autorizada", "límite agotado"],
  };
  mkdirSync(join(root, PATHS.packages), { recursive: true });
  mkdirSync(join(root, oraclePath, ".."), { recursive: true });
  writeFileSync(join(root, packagePath), stringify(pkg));
  writeFileSync(join(root, oraclePath), `// ORÁCULO PROTEGIDO de ${check}.\nimport { test } from "bun:test";\n\ntest.todo("Completar casos del oráculo");\n`);
  appendFileSync(join(root, checksPath), `${checksText.endsWith("\n") ? "" : "\n"}  ${check}:\n    kind: acceptance\n    command: "bun test ${oraclePath}"\n    paths: [${oraclePath}]\n`);
  return { ok: true, lines: [`  nuevo   ${packagePath}`, `  nuevo   ${oraclePath}`, "  editado cosa/checks.yaml", "Borrador listo. Completá los campos marcados con <…> y los casos del oráculo antes de congelar."] };
}

