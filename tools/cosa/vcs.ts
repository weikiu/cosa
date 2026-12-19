// Frontera con el control de versiones. COSA necesita de él pocas operaciones:
// fijar una revisión inmutable, ordenar las revisiones posteriores a una base,
// saber qué rutas cambiaron entre dos revisiones y leer un archivo en una revisión.
// Cualquier sistema que las ofrezca sirve; `gitVcs` es la implementación incluida.
import { spawnSync } from "node:child_process";

export interface Vcs {
  /** Identificador inmutable de la revisión a la que apunta `ref`, o undefined si no existe. */
  resolve(ref: string): string | undefined;
  /** Revisiones posteriores a `base` hasta `head`, de la más antigua a la más nueva.
   *  undefined si `base` no es ancestro de `head`. */
  revisionsAfter(base: string, head: string): string[] | undefined;
  /** Rutas que difieren entre dos revisiones. En un renombre cuentan origen y destino. */
  changedPaths(from: string, to: string): string[];
  /** Contenido de `path` en `revision`, o undefined si no existe ahí. */
  readAt(revision: string, path: string): string | undefined;
  /** Archivos versionados en el árbol de trabajo, o undefined si no hay repositorio. */
  trackedFiles(): string[] | undefined;
  /** El árbol de trabajo (o el checkout en `dir`) no tiene cambios sin registrar. */
  isClean(dir?: string): boolean;
  /** Registra todos los cambios del árbol de trabajo como una revisión nueva y la devuelve. */
  commitAll(message: string): string;
  /** Deja en `dir` un checkout limpio de `revision`, con acceso al historial. */
  materialize(revision: string, dir: string): boolean;
  /** Elimina un checkout creado con `materialize`. */
  dispose(dir: string): void;
}

/** Operaciones adicionales para congelar un paquete, sin exigirlas a los demás consumidores. */
export interface FreezeVcs extends Vcs {
  currentBranch(): string | undefined;
  branchExists(branch: string): boolean;
  createAndSwitchBranch(branch: string): boolean;
  /** Rutas con cambios respecto de HEAD, incluidas las que no tienen seguimiento. */
  pendingPaths(): string[] | undefined;
}

export function gitVcs(root: string): FreezeVcs {
  const git = (args: string[]) => {
    const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    return { ok: r.status === 0, out: r.stdout ?? "" };
  };
  const lines = (s: string) => s.split("\n").filter(Boolean);
  return {
    resolve(ref) {
      const r = git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
      return r.ok ? r.out.trim() : undefined;
    },
    revisionsAfter(base, head) {
      if (!git(["merge-base", "--is-ancestor", base, head]).ok) return undefined;
      return lines(git(["rev-list", "--reverse", "--ancestry-path", `${base}..${head}`]).out);
    },
    changedPaths(from, to) {
      const paths = new Set<string>();
      for (const row of lines(git(["diff", "--name-status", "-M", from, to]).out)) {
        row.split("\t").slice(1).forEach((p) => paths.add(p));
      }
      return [...paths].sort();
    },
    readAt(revision, path) {
      const r = git(["show", `${revision}:${path}`]);
      return r.ok ? r.out : undefined;
    },
    trackedFiles() {
      const r = git(["ls-files"]);
      return r.ok && r.out.trim() ? lines(r.out) : undefined;
    },
    isClean(dir) {
      const r = dir ? git(["-C", dir, "status", "--porcelain"]) : git(["status", "--porcelain"]);
      return r.ok && r.out.trim() === "";
    },
    commitAll(message) {
      git(["add", "-A"]);
      git(["commit", "-q", "-m", message]);
      return git(["rev-parse", "HEAD"]).out.trim();
    },
    currentBranch() {
      const r = git(["symbolic-ref", "--quiet", "--short", "HEAD"]);
      return r.ok ? r.out.trim() : undefined;
    },
    branchExists(branch) {
      return git(["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]).ok;
    },
    createAndSwitchBranch(branch) {
      return git(["switch", "-c", branch]).ok;
    },
    pendingPaths() {
      const diff = git(["diff", "--name-only", "--no-renames", "-z", "HEAD", "--"]);
      const untracked = git(["ls-files", "--others", "--exclude-standard", "-z"]);
      if (!diff.ok || !untracked.ok) return undefined;
      return [...new Set((diff.out + untracked.out).split("\0").filter(Boolean))].sort();
    },
    materialize(revision, dir) {
      return git(["worktree", "add", "-q", "--detach", dir, revision]).ok;
    },
    dispose(dir) {
      git(["worktree", "remove", "--force", dir]);
    },
  };
}
