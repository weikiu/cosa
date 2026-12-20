// Frontera con el control de versiones. COSA necesita de él pocas operaciones:
// fijar una revisión inmutable, ordenar las revisiones posteriores a una base,
// saber qué rutas cambiaron entre dos revisiones y leer un archivo en una revisión.
// Cualquier sistema que las ofrezca sirve; `gitVcs` es la implementación incluida.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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

type FileEntry = { mode: "100644" | "100755" | "120000"; content: Buffer };
/** Tipo y contenido binario por ruta cambiada; undefined representa un borrado. */
export type FileSnapshot = ReadonlyMap<string, FileEntry | undefined>;

/** Lee la entrada del árbol de trabajo sin seguir enlaces en ningún tramo. */
export function readWorktreeEntry(root: string, path: string): FileEntry | "directory" | "other" | undefined {
  try {
    // lstat solo evita seguir el último tramo: verificá antes cada directorio padre.
    let parent = root;
    for (const part of path.split("/").slice(0, -1)) {
      parent = join(parent, part);
      if (!lstatSync(parent).isDirectory()) return undefined;
    }
    const file = join(root, path);
    const stat = lstatSync(file);
    if (stat.isSymbolicLink()) return { mode: "120000", content: readlinkSync(file, { encoding: "buffer" }) };
    if (stat.isFile()) return { mode: stat.mode & 0o100 ? "100755" : "100644", content: readFileSync(file) };
    return stat.isDirectory() ? "directory" : "other";
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    throw error;
  }
}

export type ReferenceSnapshot = {
  /** `ref: <destino inmediato>` o el identificador de objeto si HEAD está separado. */
  head: string;
  refs: ReadonlyMap<string, string>;
};

function readGitRef(path: string): string {
  // Git admite también enlaces de filesystem con destino refs/... como referencias simbólicas.
  if (lstatSync(path).isSymbolicLink()) {
    const target = readlinkSync(path);
    if (target.startsWith("refs/")) return `ref: ${target}`;
  }
  return readFileSync(path, "utf8").trimEnd().replace(/^ref:\s*/, "ref: ");
}

function readFilesReferences(commonDir: string, gitDir: string): ReferenceSnapshot | undefined {
  const refs = new Map<string, string>();
  const perWorktree = (ref: string) => /^refs\/(bisect|rewritten|worktree)\//.test(ref);
  try {
    // Las referencias sueltas prevalecen sobre packed-refs; las líneas ^ son
    // objetos pelados de etiquetas anotadas, no referencias adicionales.
    const packed = join(commonDir, "packed-refs");
    if (existsSync(packed)) {
      for (const line of readFileSync(packed, "utf8").split("\n")) {
        if (!line || line.startsWith("#") || line.startsWith("^")) continue;
        const [oid, ref] = line.split(" ");
        if (!oid || !ref) return undefined;
        if (commonDir === gitDir || !perWorktree(ref)) refs.set(ref, oid);
      }
    }

    function readLoose(dir: string, prefix: string, include: (ref: string) => boolean): void {
      for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
        if (entry.name.startsWith(".") || entry.name.endsWith(".lock")) continue;
        const ref = `${prefix}/${entry.name}`;
        if (entry.isDirectory()) readLoose(dir, ref, include);
        else if (include(ref)) refs.set(ref, readGitRef(join(dir, ref)));
      }
    }

    if (existsSync(join(commonDir, "refs"))) readLoose(commonDir, "refs", (ref) => commonDir === gitDir || !perWorktree(ref));
    if (commonDir !== gitDir && existsSync(join(gitDir, "refs"))) readLoose(gitDir, "refs", perWorktree);
    return { head: readGitRef(join(gitDir, "HEAD")), refs };
  } catch {
    return undefined;
  }
}

// Solo para los pasos de congelamiento que pueden disparar hooks.
const withoutHooks = ["-c", "core.hooksPath=/dev/null"];

/** Operaciones adicionales para congelar un paquete, sin exigirlas a los demás consumidores. */
export interface FreezeVcs extends Vcs {
  /** Referencia completa a la que apunta HEAD directamente, o undefined si está separado. */
  currentBranch(): string | undefined;
  /** HEAD y referencias con sus valores inmediatos, sin resolver cadenas. */
  referenceSnapshot(): ReferenceSnapshot | undefined;
  /** Comprueba la referencia completa de una rama. */
  branchExists(ref: string): boolean;
  /** Crea una rama con este nombre desde HEAD y pasa a ella. */
  createAndSwitchBranch(branch: string): boolean;
  /** Hay una operación a medio terminar o archivos sin resolver. */
  hasOperationInProgress(): boolean;
  /** Rutas con cambios respecto de HEAD, incluidas las que no tienen seguimiento. */
  pendingPaths(): string[] | undefined;
  pendingSnapshot(): FileSnapshot | undefined;
  recordedSnapshot(from: string, to: string): FileSnapshot | undefined;
  commitFreeze(message: string): string | undefined;
  recordedMessage(commit: string): string | undefined;
}

/** Operaciones adicionales para guardar y deshacer un intento interrumpido. */
export interface RunVcs extends Vcs {
  /** Parche aplicable sobre HEAD, con archivos nuevos y binarios, sin tocar el índice real. */
  worktreePatch(): Buffer | undefined;
  /** Restaura el índice y el árbol a HEAD sin quitar archivos ignorados. */
  restoreWorktree(): boolean;
}

export function gitVcs(root: string): FreezeVcs & RunVcs {
  const git = (args: string[]) => {
    const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    return { ok: r.status === 0, out: r.stdout ?? "" };
  };
  const lines = (s: string) => s.split("\n").filter(Boolean);
  const nulFields = (s: string) => s.split("\0").filter(Boolean);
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
      const fields = nulFields(git(["diff", "--name-status", "-M", "-z", from, to]).out);
      for (let i = 0; i < fields.length;) {
        const status = fields[i++]!;
        paths.add(fields[i++]!);
        if (status.startsWith("R") || status.startsWith("C")) paths.add(fields[i++]!);
      }
      return [...paths].sort();
    },
    readAt(revision, path) {
      const r = git(["show", `${revision}:${path}`]);
      return r.ok ? r.out : undefined;
    },
    trackedFiles() {
      const r = git(["ls-files", "-z"]);
      return r.ok && r.out ? nulFields(r.out) : undefined;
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
    worktreePatch() {
      const dir = mkdtempSync(join(tmpdir(), "cosa-patch-"));
      try {
        // Un índice temporal agrega los archivos nuevos sin modificar lo que dejó el runtime.
        const env = { ...process.env, GIT_INDEX_FILE: join(dir, "index") };
        const snapshot = (args: string[]) => spawnSync("git", args, { cwd: root, env, maxBuffer: Infinity });
        if (snapshot(["read-tree", "HEAD"]).status !== 0 || snapshot(["add", "-A"]).status !== 0) return undefined;
        const diff = snapshot(["diff", "--cached", "--binary", "--no-ext-diff", "--no-textconv", "--no-color",
          "--no-relative", "--src-prefix=a/", "--dst-prefix=b/", "HEAD", "--"]);
        return diff.status === 0 ? diff.stdout : undefined;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    restoreWorktree() {
      // Primero se desindexan las altas para que clean pueda aplicar las reglas de ignorados.
      return git(["restore", "--source=HEAD", "--staged", "--", "."]).ok
        && git(["clean", "-fd", "--", "."]).ok
        && git(["restore", "--source=HEAD", "--worktree", "--", "."]).ok
        && this.isClean();
    },
    currentBranch() {
      const r = git(["symbolic-ref", "--quiet", "--no-recurse", "HEAD"]);
      return r.ok ? r.out.trim() : undefined;
    },
    referenceSnapshot() {
      const format = git(["rev-parse", "--show-ref-format"]);
      // Git anteriores a --show-ref-format imprimen la opción tal cual y usan files.
      // for-each-ref omite referencias que no resuelven: no sirve como sustituto.
      if (!format.ok || !["files", "--show-ref-format"].includes(format.out.trim())) return undefined;
      const common = git(["rev-parse", "--path-format=absolute", "--git-common-dir"]);
      const dir = git(["rev-parse", "--absolute-git-dir"]);
      if (!common.ok || !dir.ok) return undefined;
      return readFilesReferences(common.out.replace(/\n$/, ""), dir.out.replace(/\n$/, ""));
    },
    branchExists(ref) {
      return git(["show-ref", "--verify", "--quiet", ref]).ok;
    },
    createAndSwitchBranch(branch) {
      return git([...withoutHooks, "switch", "-c", branch]).ok;
    },
    commitFreeze(message) {
      if (!git([...withoutHooks, "add", "-A"]).ok) return undefined;
      if (!git([...withoutHooks, "commit", "-q", "--cleanup=verbatim", "-m", message]).ok) return undefined;
      return this.resolve("HEAD");
    },
    recordedMessage(commit) {
      const raw = git(["cat-file", "commit", commit]);
      const start = raw.out.indexOf("\n\n");
      return raw.ok && start !== -1 ? raw.out.slice(start + 2) : undefined;
    },
    hasOperationInProgress() {
      // Git resuelve estos marcadores en el directorio del worktree actual.
      const markers = ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply", "sequencer", "BISECT_START"];
      const dir = git(["rev-parse", "--absolute-git-dir"]);
      if (!dir.ok || markers.some((marker) => existsSync(join(dir.out.replace(/\n$/, ""), marker)))) return true;
      const unmerged = git(["ls-files", "--unmerged", "-z"]);
      return !unmerged.ok || unmerged.out !== "";
    },
    pendingPaths() {
      const diff = git(["diff", "--name-only", "--no-renames", "-z", "HEAD", "--"]);
      const untracked = git(["ls-files", "--others", "--exclude-standard", "-z"]);
      if (!diff.ok || !untracked.ok) return undefined;
      return [...new Set((diff.out + untracked.out).split("\0").filter(Boolean))].sort();
    },
    pendingSnapshot() {
      const paths = this.pendingPaths();
      if (!paths) return undefined;
      const snapshot = new Map<string, FileEntry | undefined>();
      for (const path of paths) {
        try {
          const entry = readWorktreeEntry(root, path);
          if (entry === "other" || (entry === "directory" && path.endsWith("/"))) return undefined;
          snapshot.set(path, entry === "directory" ? undefined : entry);
        } catch {
          return undefined;
        }
      }
      return snapshot;
    },
    recordedSnapshot(from, to) {
      const diff = git(["diff", "--raw", "--no-abbrev", "--no-renames", "-z", from, to, "--"]);
      if (!diff.ok) return undefined;
      const fields = nulFields(diff.out);
      const snapshot = new Map<string, FileEntry | undefined>();
      for (let i = 0; i < fields.length; i += 2) {
        // --raw entrega un encabezado con modos y objetos, seguido de la ruta literal.
        const [, mode, , object] = fields[i]!.split(" ");
        const path = fields[i + 1]!;
        if (mode === "000000") snapshot.set(path, undefined);
        else {
          if (mode !== "100644" && mode !== "100755" && mode !== "120000") return undefined;
          const blob = spawnSync("git", ["cat-file", "blob", object!], { cwd: root, maxBuffer: Infinity });
          if (blob.status !== 0) return undefined;
          snapshot.set(path, { mode, content: blob.stdout });
        }
      }
      return snapshot;
    },
    materialize(revision, dir) {
      return git(["worktree", "add", "-q", "--detach", dir, revision]).ok;
    },
    dispose(dir) {
      git(["worktree", "remove", "--force", dir]);
    },
  };
}
