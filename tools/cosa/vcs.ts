// Frontera con el control de versiones. COSA necesita de él pocas operaciones:
// fijar una revisión inmutable, ordenar las revisiones posteriores a una base,
// saber qué rutas cambiaron entre dos revisiones y leer un archivo en una revisión.
// Cualquier sistema que las ofrezca sirve; `gitVcs` es la implementación incluida.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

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

interface InterruptedAttempt {
  patch: Buffer;
  /** Invocar solo después de guardar y comprobar el parche. */
  restore(): void;
}

/** Operaciones adicionales para guardar y deshacer un intento interrumpido. */
export interface RunVcs extends Vcs {
  /** Registra las rutas y exclusiones previas; la captura posterior no modifica el árbol. */
  snapshotInterruption(): () => InterruptedAttempt;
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
    snapshotInterruption() {
      const head = this.resolve("HEAD");
      if (!head) throw new Error("No se pudo fijar HEAD.");
      const execute = (args: string[], env = process.env, input?: string, allowed = [0]) => {
        const r = spawnSync("git", args, { cwd: root, env, input, maxBuffer: Infinity });
        if (r.status === null || !allowed.includes(r.status)) {
          throw new Error(r.stderr?.toString().trim() || r.error?.message || `Falló git ${args[0]}.`);
        }
        return r.stdout;
      };
      const list = (args: string[], env?: NodeJS.ProcessEnv) => {
        const bytes = execute(args, env);
        const text = bytes.toString();
        if (!Buffer.from(text).equals(bytes)) throw new Error("Git devolvió una ruta que no se puede representar en UTF-8.");
        return nulFields(text);
      };
      const untracked = ["ls-files", "--others", "-z", "--", "."];
      const existing = new Set(list(untracked));
      const exclude = execute(["rev-parse", "--git-path", "info/exclude"]).toString().replace(/\n$/, "");
      const configured = execute(["config", "--path", "--get", "core.excludesFile"], undefined, undefined, [0, 1])
        .toString().replace(/\n$/, "");
      const global = configured || join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "git/ignore");
      const readExclude = (path: string) => {
        try { return readFileSync(resolve(root, path)); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          return Buffer.alloc(0);
        }
      };
      const localRules = readExclude(exclude);
      const globalRules = readExclude(global);
      return () => {
        if (this.resolve("HEAD") !== head) throw new Error("HEAD cambió durante el intento.");
        const dir = mkdtempSync(join(tmpdir(), "cosa-patch-"));
        try {
          const env = { ...process.env, GIT_INDEX_FILE: join(dir, "index") };
          execute(["read-tree", head], env);
          // El índice de HEAD hace que las altas del agente sean nuevas aunque las haya indexado.
          const candidates = list(untracked, env).filter((path) => !existing.has(path) && path !== ".cosa" && !path.startsWith(".cosa/"));
          const tracked = list(["ls-files", "--stage", "-z"], env).map((entry) => {
            const tab = entry.indexOf("\t");
            const [mode, oid] = entry.slice(0, tab).split(" ");
            return { path: entry.slice(tab + 1), mode, oid };
          });
          const pathsInput = (paths: string[]) => `${paths.join("\0")}\0`;
          let added = candidates;
          if (candidates.length) {
            // Consultá a Git en un árbol aislado con solo las reglas originales, sin
            // leer .gitignore nuevos ni depender de los cambios locales del agente.
            const metadata = join(dir, "git");
            const worktree = join(dir, "rules");
            const globalFile = join(dir, "exclude");
            mkdirSync(worktree);
            execute(["init", "-q", "--bare", "--template=", metadata]);
            mkdirSync(join(metadata, "info"), { recursive: true });
            writeFileSync(join(metadata, "info/exclude"), localRules);
            writeFileSync(globalFile, globalRules);
            for (const { path, mode, oid } of tracked) {
              if ((path !== ".gitignore" && !path.endsWith("/.gitignore")) || !mode?.startsWith("100")) continue;
              const file = join(worktree, path);
              mkdirSync(dirname(file), { recursive: true });
              writeFileSync(file, execute(["cat-file", "blob", oid!]));
            }
            const ignored = new Set(nulFields(execute([
              "-C", worktree, `--git-dir=${metadata}`, `--work-tree=${worktree}`, "-c", `core.excludesFile=${globalFile}`,
              "check-ignore", "--no-index", "-z", "--stdin",
            ], undefined, pathsInput(candidates), [0, 1]).toString()));
            added = candidates.filter((path) => !ignored.has(path));
          }
          // No se borra recursivamente: si una ruta seguida ahora es un directorio,
          // comprobá que restaurarla no pueda pisar contenido ajeno al intento.
          const removals = new Set(added);
          const canReplace = (path: string): boolean => readdirSync(join(root, path), { withFileTypes: true }).every((entry) => {
            const child = `${path}/${entry.name}`;
            return entry.isDirectory() ? canReplace(child) : removals.has(child);
          });
          const isDirectory = (path: string) => {
            try {
              let file = root;
              for (const component of path.split("/")) {
                file = join(file, component);
                if (!lstatSync(file).isDirectory()) return false;
              }
              return true;
            } catch (error) {
              if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return false;
              throw error;
            }
          };
          if (added.some((path) => path.endsWith("/")) || tracked.some(({ path, mode }) =>
            mode !== "160000" && isDirectory(path) && !canReplace(path))) {
            throw new Error("La restauración podría borrar contenido ajeno al intento.");
          }
          execute(["add", "-u", "--", "."], env);
          if (added.length) execute(["--literal-pathspecs", "add", "-f", "--pathspec-from-file=-", "--pathspec-file-nul"], env, pathsInput(added));
          const patch = execute(["diff", "--cached", "--binary", "--no-ext-diff", "--no-textconv", "--no-color",
            "--no-relative", "--src-prefix=a/", "--dst-prefix=b/", head, "--"], env);
          return {
            patch,
            restore: () => {
              if (this.resolve("HEAD") !== head) throw new Error("HEAD cambió antes de restaurar el intento.");
              for (const path of added) unlinkSync(join(root, path));
              // Restaurá el índice por separado: quitar altas del índice no debe quitar
              // también los archivos ignorados o preexistentes que se hayan indexado.
              execute(["restore", `--source=${head}`, "--staged", "--", "."]);
              execute(["restore", `--source=${head}`, "--worktree", "--", "."]);
            },
          };
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      };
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
