import { parse, parseDocument } from "yaml";
import { runControls } from "./controls";
import { matchesAny, PATHS, type Package, type Policy, type Result } from "./model";
import { validate } from "./validate";
import { gitVcs, readWorktreeEntry, type FileSnapshot, type FreezeVcs, type ReferenceSnapshot } from "./vcs";

function sameReferences(before: ReferenceSnapshot, after: ReferenceSnapshot | undefined): boolean {
  if (!after || before.head !== after.head || before.refs.size !== after.refs.size) return false;
  return [...before.refs].every(([ref, value]) => after.refs.get(ref) === value);
}

function differingPaths(expected: FileSnapshot, actual: FileSnapshot): string[] {
  return [...new Set([...expected.keys(), ...actual.keys()])].filter((path) => {
    if (!expected.has(path) || !actual.has(path)) return true;
    const before = expected.get(path);
    const after = actual.get(path);
    return before === undefined || after === undefined
      ? before !== after
      : before.mode !== after.mode || !before.content.equals(after.content);
  }).sort();
}

/** Map conserva el orden del YAML incluso cuando una clave es numérica. */
function markers(value: unknown, path: string[] = [], ancestors = new Set<object>()): string[] {
  if (typeof value === "string") {
    return value.startsWith("<") && value.endsWith(">") ? [path.join(".")] : [];
  }
  if (!(value instanceof Map) && !Array.isArray(value)) return [];
  if (ancestors.has(value)) return [];
  ancestors.add(value);
  const paths = Array.from(value.entries(), ([key, child]) => markers(child, [...path, String(key)], ancestors)).flat();
  ancestors.delete(value);
  return paths;
}

export function freezePackage(root: string, id: string, { vcs = gitVcs(root) }: { vcs?: FreezeVcs } = {}): Result {
  const fail = (message: string): Result => ({ ok: false, lines: [`FALLA  ${message}`] });
  const pkgPath = `${PATHS.packages}/${id}.yaml`;
  const packageEntry = readWorktreeEntry(root, pkgPath);
  if (packageEntry === undefined) return fail(`No existe ${pkgPath}`);
  if (typeof packageEntry === "string" || packageEntry.mode === "120000") {
    return fail(`${pkgPath} no es un archivo regular`);
  }

  const doc = parseDocument(packageEntry.content.toString("utf8"));
  if (doc.errors.length === 0) {
    const missing = markers(doc.toJS({ mapAsMap: true }));
    if (missing.length) return fail(`Quedan campos sin completar: ${missing.join(", ")}`);
  }
  const errors = validate(root).filter((f) => f.level === "error").length;
  if (errors) return fail(`La estructura no es conforme (${errors} error(es)): corré cosa validate`);

  const pkg = doc.toJS() as Package;
  const head = vcs.resolve("HEAD");
  if (!head || vcs.resolve(pkg.base_commit) !== head) {
    return fail("base_commit no es HEAD: el congelamiento tiene que ser el primer commit después de la base");
  }

  if (vcs.hasOperationInProgress()) {
    return fail("Hay una operación del control de versiones en curso: terminala o cancelala antes de congelar");
  }

  const pending = vcs.pendingSnapshot();
  if (!pending) return fail("No se pudo comprobar freeze_allow en HEAD");
  if (!pending.has(pkgPath)) return fail(`${pkgPath} no tiene cambios para congelar`);
  const pendingPackage = pending.get(pkgPath);
  if (pendingPackage?.mode !== packageEntry.mode || !pendingPackage.content.equals(packageEntry.content)) {
    return fail(`${pkgPath} cambió durante la comprobación: revisalo antes de congelar`);
  }

  const policyText = vcs.readAt(head, PATHS.policy);
  if (policyText === undefined) return fail("No se pudo comprobar freeze_allow en HEAD");
  const policy = parse(policyText) as Policy;
  const outside = [...pending.keys()].filter((path) => !matchesAny(policy.freeze_allow, path)).sort();
  if (outside.length) return fail(`Cambios fuera de freeze_allow: ${outside.join(", ")}`);

  const beforeOracle = vcs.referenceSnapshot();
  if (!beforeOracle) return fail("No se pudo comprobar el estado del control de versiones antes de congelar");
  const check = pkg.acceptance.oracle.check;
  const [oracle] = runControls(root, { ...pkg, acceptance: { ...pkg.acceptance, ci_checks: [check] } });
  if (!sameReferences(beforeOracle, vcs.referenceSnapshot()) || vcs.resolve("HEAD") !== head || vcs.hasOperationInProgress()) {
    return fail(`El oráculo ${check} cambió el estado del control de versiones: revisalo antes de congelar`);
  }
  const afterOracle = vcs.pendingSnapshot();
  if (!afterOracle) return fail(`No se pudieron comprobar los cambios después del oráculo ${check}`);
  const oracleChanges = differingPaths(pending, afterOracle);
  if (oracleChanges.length) return fail(`El oráculo ${check} modificó el árbol de trabajo: ${oracleChanges.join(", ")}`);
  if (oracle?.result === "aprobado") return fail(`El oráculo ${check} ya pasa: no exige ningún cambio`);
  if (oracle?.result !== "fallido") return fail(`No se pudo ejecutar el oráculo ${check}`);

  const branch = `cosa/${id}`;
  const branchRef = `refs/heads/${branch}`;
  const onBranch = beforeOracle.head === `ref: ${branchRef}`;
  if (!onBranch && beforeOracle.refs.has(branchRef)) return fail(`La rama ${branch} ya existe y no es la actual`);

  if (!onBranch && !vcs.createAndSwitchBranch(branch)) return fail(`No se pudo crear la rama ${branch}`);
  const message = `${id} r${pkg.revision}: congelar paquete, contrato y oráculo`;
  const commit = vcs.commitFreeze(message);
  const failedCommit = () => fail(`No se pudo registrar el congelamiento de ${id}`);
  if (!commit || commit === head || vcs.resolve(`${commit}^1`) !== head || vcs.resolve(`${commit}^2`)) {
    return failedCommit();
  }
  const recorded = vcs.recordedSnapshot(head, commit);
  if (!recorded) return failedCommit();
  const commitChanges = differingPaths(pending, recorded);
  if (commitChanges.length || vcs.recordedMessage(commit) !== `${message}\n`) {
    const differences = commitChanges.join(", ") || "mensaje";
    return fail(`El commit ${commit} no coincide con lo comprobado: ${differences}; revisalo antes de seguir`);
  }
  if (recorded.get(pkgPath) === undefined || !vcs.isClean()) return failedCommit();
  return { ok: true, lines: [
    `  rama    ${branch}`,
    `  commit  ${commit}`,
    `Paquete ${id} r${pkg.revision} congelado. Siguiente paso: cosa run ${id}`,
  ] };
}
