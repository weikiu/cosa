// ORÁCULO PROTEGIDO de contract.herramienta.congelar.
// cosa freeze congela un paquete listo y, ante cualquier regla incumplida, no toca nada.
// Revisado en COSA-008 r2: operación del control de versiones en curso y rutas literales.
// Revisado en COSA-008 r3: un paquete ignorado no es un cambio para congelar.
// Revisado en COSA-008 r4: lo comprobado es lo registrado (oráculo que escribe, hooks).
// Revisado en COSA-008 r5: el commit no ejecuta hooks; la entrada incluye su tipo.
// Revisado en COSA-008 r6: el oráculo no mueve HEAD ni la rama; las rutas no siguen enlaces.
// Revisado en COSA-008 r9: el estado tras el oráculo es HEAD sin resolver y todas las referencias.
// Revisado en COSA-008 r8: la rama se identifica por su referencia completa, aunque haya una etiqueta homónima.
// Revisado en COSA-008 r7: tras el oráculo se recomprueba todo el estado del control de versiones; el paquete es un archivo regular.
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freezePackage } from "../../../tools/cosa/freeze";
import { scope } from "../../../tools/cosa/scope";
import { gitVcs } from "../../../tools/cosa/vcs";
import { REPO, git, put } from "./fixture";
import { CONTRACT, ORACLE, PKG, baseRepo, cleanupFreeze, plan } from "./freeze-fixture";

afterAll(cleanupFreeze);

const branch = (root: string) => git(root, "rev-parse", "--abbrev-ref", "HEAD");
const pending = (root: string) => git(root, "status", "--porcelain", "-uall");
/** Estado observable que una falla no puede cambiar. */
const snapshot = (root: string) => ({
  head: git(root, "rev-parse", "HEAD"), branch: branch(root), pending: pending(root),
  branches: git(root, "branch", "--list", "--format=%(refname:short)"),
});

describe("contract.herramienta.congelar", () => {
  test("congela en cosa/<ID>: un commit sobre la base con todo lo planificado", () => {
    const root = baseRepo();
    const base = plan(root);
    const r = freezePackage(root, "V-7");
    const head = git(root, "rev-parse", "HEAD");
    expect(r.ok).toBe(true);
    expect(r.lines).toEqual([
      "  rama    cosa/V-7",
      `  commit  ${head}`,
      "Paquete V-7 r1 congelado. Siguiente paso: cosa run V-7",
    ]);
    expect(branch(root)).toBe("cosa/V-7");
    expect(git(root, "rev-parse", "HEAD^")).toBe(base);
    expect(git(root, "rev-list", "--count", `${base}..HEAD`)).toBe("1");
    expect(git(root, "log", "-1", "--format=%s")).toBe("V-7 r1: congelar paquete, contrato y oráculo");
    expect(git(root, "diff", "--name-only", base, "HEAD").split("\n").sort())
      .toEqual([CONTRACT, "cosa/checks.yaml", PKG, ORACLE].sort());
    expect(pending(root)).toBe("");
    expect(git(root, "rev-parse", "main")).toBe(base);
    expect(scope(root, "V-7").lines.at(-1)).toBe("Paquete congelado, sin parche de implementación todavía.");
  });

  test("un texto que solo contiene <…> no es un marcador; un valor entero entre <> sí", () => {
    const ok = baseRepo();
    plan(ok); // el goal del paquete contiene "cosa new <ID> --edit <ruta>"
    expect(freezePackage(ok, "V-7").ok).toBe(true);

    const root = baseRepo();
    plan(root, {
      goal: "<Un comportamiento verificable>",
      contract: { input: "<entradas>", output: "1", errors: "ninguno", effects: "<efectos>" },
      out_of_scope: ["algo", "<lo que no se toca>"],
    });
    const before = snapshot(root);
    const r = freezePackage(root, "V-7");
    expect(r).toEqual({ ok: false, lines: ["FALLA  Quedan campos sin completar: goal, out_of_scope.1, contract.input, contract.effects"] });
    expect(snapshot(root)).toEqual(before);
  });

  test("cada regla incumplida corta con su línea y deja todo como estaba", () => {
    const cases: [string, (root: string) => void, string][] = [
      ["sin paquete", () => {}, "FALLA  No existe cosa/packages/V-7.yaml"],
      ["estructura", (root) => { plan(root, { capability: "ventas.inexistente" }); },
        "FALLA  La estructura no es conforme"],
      ["base vieja", (root) => {
        put(root, "src/ventas/otro.ts", "export {};\n");
        git(root, "add", "-A"); git(root, "commit", "-q", "-m", "otro");
        plan(root, { base_commit: git(root, "rev-parse", "HEAD^") });
      }, "FALLA  base_commit no es HEAD: el congelamiento tiene que ser el primer commit después de la base"],
      ["fusión en curso", (root) => {
        // Una rama que solo agrega otro contrato; la fusión queda abierta sin conflictos.
        git(root, "switch", "-q", "-c", "otra");
        put(root, "contracts/ventas/otro.md", "# otro\n");
        git(root, "add", "-A"); git(root, "commit", "-q", "-m", "otra");
        git(root, "switch", "-q", "main");
        git(root, "merge", "-q", "--no-ff", "--no-commit", "otra");
        plan(root);
      }, "FALLA  Hay una operación del control de versiones en curso: terminala o cancelala antes de congelar"],
      ["cherry-pick con conflicto", (root) => {
        git(root, "switch", "-q", "-c", "otra");
        put(root, CONTRACT, "# ventas.cobrar\n\nDevuelve 3.\n");
        git(root, "add", "-A"); git(root, "commit", "-q", "-m", "otra");
        git(root, "switch", "-q", "main");
        put(root, CONTRACT, "# ventas.cobrar\n\nDevuelve 4.\n");
        git(root, "add", "-A"); git(root, "commit", "-q", "-m", "main");
        git(root, "cherry-pick", "otra"); // conflicto en el contrato: queda en curso
        plan(root);
      }, "FALLA  Hay una operación del control de versiones en curso: terminala o cancelala antes de congelar"],
      ["paquete ignorado por .git/info/exclude", (root) => {
        put(root, ".git/info/exclude", "cosa/packages/V-7.yaml\n");
        plan(root);
      }, "FALLA  cosa/packages/V-7.yaml no tiene cambios para congelar"],
      ["paquete ignorado por .gitignore", (root) => {
        put(root, ".gitignore", ".cosa/\ncosa/packages/*.yaml\n");
        git(root, "add", "-A"); git(root, "commit", "-q", "-m", "ignorar paquetes");
        plan(root);
      }, "FALLA  cosa/packages/V-7.yaml no tiene cambios para congelar"],
      ["fuera de freeze_allow", (root) => {
        plan(root);
        put(root, "src/ventas/cobrar.ts", "export const cobrar = () => 1;\n");
        // La política del árbol de trabajo amplía freeze_allow a src/**: no cuenta, manda la de HEAD.
        put(root, "cosa/policy.yaml", "protected: []\nfreeze_allow: ['cosa/**', 'tests/acceptance/**', 'contracts/**', 'src/**']\n");
      }, "FALLA  Cambios fuera de freeze_allow: cosa/policy.yaml, src/ventas/cobrar.ts"],
      ["oráculo que ya pasa", (root) => { plan(root, {}, "true"); },
        "FALLA  El oráculo paquete.V-7 ya pasa: no exige ningún cambio"],
      ["rama ajena", (root) => { git(root, "branch", "cosa/V-7"); plan(root); },
        "FALLA  La rama cosa/V-7 ya existe y no es la actual"],
      ["paquete que es un enlace a un YAML válido ignorado", (root) => {
        plan(root);
        put(root, ".git/info/exclude", "fuera/\n");
        put(root, "fuera/V-7.yaml", readFileSync(join(root, PKG), "utf8"));
        rmSync(join(root, PKG));
        symlinkSync(join(root, "fuera/V-7.yaml"), join(root, PKG));
      }, "FALLA  cosa/packages/V-7.yaml no es un archivo regular"],
    ];
    for (const [name, setup, line] of cases) {
      const root = baseRepo();
      setup(root);
      const before = snapshot(root);
      const r = freezePackage(root, "V-7");
      expect({ name, ok: r.ok, lines: r.lines.length }).toEqual({ name, ok: false, lines: 1 });
      expect({ name, line: r.lines[0]!.startsWith(line) }).toEqual({ name, line: true });
      expect({ name, state: snapshot(root) }).toEqual({ name, state: before });
    }
  });

  test("un oráculo que modifica el árbol de trabajo corta sin rama ni commit y dice qué cambió", () => {
    const cases: [string, string, string][] = [
      ["reescribe el paquete", "printf 'revision: 999\\n' > cosa/packages/V-7.yaml; exit 1", "cosa/packages/V-7.yaml"],
      ["crea un archivo permitido", "printf x > tests/acceptance/ventas/snap.txt; exit 1", "tests/acceptance/ventas/snap.txt"],
      ["cambia y borra", `printf x >> ${CONTRACT}; rm ${ORACLE}; exit 1`, `${CONTRACT}, ${ORACLE}`],
      ["modifica y además pasa", `printf x >> ${CONTRACT}; exit 0`, CONTRACT],
      // Mismo texto, otra entrada: un enlace en lugar del archivo, o el permiso de ejecución.
      ["cambia el archivo por un enlace con el mismo texto",
        `t=$(mktemp); cp ${CONTRACT} "$t"; rm ${CONTRACT}; ln -s "$t" ${CONTRACT}; exit 1`, CONTRACT],
      ["agrega permiso de ejecución", `chmod +x ${CONTRACT}; exit 1`, CONTRACT],
      // Una carpeta cambiada por un enlace: la ruta que pasaba por ella deja de existir.
      ["cambia la carpeta por un enlace a una copia",
        `t=$(mktemp -d); cp -R contracts/ventas/. "$t"; rm -r contracts/ventas; ln -s "$t" contracts/ventas; exit 1`,
        `contracts/ventas, ${CONTRACT}`],
    ];
    for (const [name, command, paths] of cases) {
      const root = baseRepo();
      plan(root, {}, command);
      const { pending: _, ...before } = snapshot(root);
      const r = freezePackage(root, "V-7");
      const { pending: __, ...after } = snapshot(root);
      expect({ name, r }).toEqual({ name, r: { ok: false, lines: [`FALLA  El oráculo paquete.V-7 modificó el árbol de trabajo: ${paths}`] } });
      expect({ name, after }).toEqual({ name, after: before });
    }
  });

  test("un oráculo que mueve HEAD, cambia de rama o deja una operación en curso corta sin crear la rama ni registrar el congelamiento", () => {
    const line = "FALLA  El oráculo paquete.V-7 cambió el estado del control de versiones: revisalo antes de congelar";
    const cases: [string, string, string][] = [
      ["commit vacío y falla", "git commit -q --allow-empty -m del-oraculo; exit 1", "del-oraculo"],
      ["commit vacío y pasa", "git commit -q --allow-empty -m del-oraculo; exit 0", "del-oraculo"],
      ["registra los cambios y falla", "git add -A && git commit -q -m del-oraculo; exit 1", "del-oraculo"],
      ["cambia de rama y falla", "git switch -q -c otra; exit 1", "base"],
      // Una fusión con un commit vacío: ni HEAD ni las entradas cambian, pero queda en curso.
      // HEAD pasa a una referencia simbólica que llega a main: mismo commit, otra referencia directa.
      ["apunta HEAD a un alias de main",
        "git symbolic-ref refs/heads/alias refs/heads/main && git symbolic-ref HEAD refs/heads/alias; exit 1", "base"],
      ["crea una rama", "git branch -q otra; exit 1", "base"],
      ["crea una etiqueta", "git tag otra; exit 1", "base"],
      ["mueve otra rama", "git branch -q otra && git update-ref refs/heads/otra $(git commit-tree -p HEAD -m x 'HEAD^{tree}'); exit 1", "base"],
      ["deja una fusión abierta",
        "git update-ref refs/heads/otra $(git commit-tree -p HEAD -m vacio 'HEAD^{tree}') && git merge -q --no-ff --no-commit otra; exit 1",
        "base"],
    ];
    for (const [name, command, subject] of cases) {
      const root = baseRepo();
      plan(root, {}, command);
      const r = freezePackage(root, "V-7");
      expect({ name, r }).toEqual({ name, r: { ok: false, lines: [line] } });
      // Lo que dejó el oráculo queda como está; freeze no agrega rama ni commit.
      expect({ name, freezeBranch: git(root, "branch", "--list", "cosa/V-7") }).toEqual({ name, freezeBranch: "" });
      expect({ name, subject: git(root, "log", "-1", "--format=%s") }).toEqual({ name, subject });
    }
  });

  test("con referencias simbólicas previas, cambiar a dónde apuntan sin cambiar el commit también corta", () => {
    const line = "FALLA  El oráculo paquete.V-7 cambió el estado del control de versiones: revisalo antes de congelar";
    const cases: [string, string][] = [
      ["HEAD pasa a un alias que ya existía", "git symbolic-ref HEAD refs/heads/alias; exit 1"],
      ["el alias pasa a otra rama en el mismo commit", "git symbolic-ref refs/heads/alias refs/heads/gemela; exit 1"],
    ];
    for (const [name, command] of cases) {
      const root = baseRepo();
      git(root, "branch", "gemela");
      git(root, "symbolic-ref", "refs/heads/alias", "refs/heads/main");
      plan(root, {}, command);
      const r = freezePackage(root, "V-7");
      expect({ name, r }).toEqual({ name, r: { ok: false, lines: [line] } });
      expect({ name, freezeBranch: git(root, "branch", "--list", "cosa/V-7") }).toEqual({ name, freezeBranch: "" });
      expect({ name, subject: git(root, "log", "-1", "--format=%s") }).toEqual({ name, subject: "base" });
    }
  });

  test("una carpeta cambiada por un enlace se congela como enlace, sin seguirlo", () => {
    const root = baseRepo();
    const base = plan(root);
    const copy = mkdtempSync(join(tmpdir(), "cosa-freeze-enlace-"));
    cpSync(join(root, "contracts/ventas"), copy, { recursive: true });
    rmSync(join(root, "contracts/ventas"), { recursive: true });
    symlinkSync(copy, join(root, "contracts/ventas"));
    const r = freezePackage(root, "V-7");
    rmSync(copy, { recursive: true, force: true });
    expect(r.ok).toBe(true);
    expect(r.lines.at(-1)).toBe("Paquete V-7 r1 congelado. Siguiente paso: cosa run V-7");
    expect(git(root, "rev-parse", "HEAD^")).toBe(base);
    expect(git(root, "ls-tree", "HEAD", "contracts/ventas").split(/\s+/)[0]).toBe("120000");
    expect(git(root, "ls-tree", "HEAD", CONTRACT)).toBe("");
  });

  test("el commit no ejecuta hooks: lo registrado y el mensaje son los comprobados", () => {
    // Cada hook intenta alterar el commit y deja una marca fuera del árbol si llega a correr.
    const hooks: [string, string][] = [
      ["pre-commit", `printf x >> ${CONTRACT} && git add ${CONTRACT} && printf x > contracts/ventas/extra.md && git add contracts/ventas/extra.md`],
      ["pre-commit", `t=$(mktemp) && cp ${CONTRACT} "$t" && rm ${CONTRACT} && ln -s "$t" ${CONTRACT} && git add ${CONTRACT}`],
      ["prepare-commit-msg", `printf 'mensaje alternativo\\n' > "$1"`],
      ["commit-msg", `printf 'mensaje alternativo\\n' > "$1"`],
    ];
    for (const where of ["hooks del repositorio", "core.hooksPath"]) {
      for (const [hook, script] of hooks) {
        const name = `${where}: ${hook}: ${script.slice(0, 30)}`;
        const root = baseRepo();
        plan(root);
        const dir = where === "core.hooksPath" ? join(root, ".git/otros-hooks") : join(root, ".git/hooks");
        if (where === "core.hooksPath") git(root, "config", "core.hooksPath", dir);
        const marker = join(root, ".git", `corrió-${hook}`);
        put(root, join(dir, hook).slice(root.length + 1), `#!/bin/sh\ntouch '${marker}'\n${script}\n`);
        chmodSync(join(dir, hook), 0o755);
        const planned = git(root, "hash-object", CONTRACT);
        const r = freezePackage(root, "V-7");
        expect({ name, ok: r.ok }).toEqual({ name, ok: true });
        expect({ name, ran: existsSync(marker) }).toEqual({ name, ran: false });
        expect({ name, msg: git(root, "log", "-1", "--format=%B") }).toEqual({ name, msg: "V-7 r1: congelar paquete, contrato y oráculo" });
        expect({ name, entry: git(root, "ls-tree", "HEAD", CONTRACT).split(/\s+/).slice(0, 3).join(" ") })
          .toEqual({ name, entry: `100644 blob ${planned}` });
        expect({ name, extra: git(root, "ls-tree", "HEAD", "contracts/ventas/extra.md") }).toEqual({ name, extra: "" });
      }
    }
  });

  test("la estructura no conforme informa la cantidad de errores", () => {
    const root = baseRepo();
    plan(root, { capability: "ventas.inexistente" });
    const r = freezePackage(root, "V-7");
    expect(r.lines[0]).toMatch(/^FALLA {2}La estructura no es conforme \([1-9][0-9]* error\(es\)\): corré cosa validate$/);
  });

  test("las rutas son literales: acentos, ñ y espacios se congelan y scope las acepta", () => {
    const root = baseRepo();
    const base = plan(root);
    const raras = ["contracts/ventas/cotización.md", "contracts/ventas/año y señal.md", "tests/acceptance/ventas/caso ñandú.ts"];
    for (const p of raras) put(root, p, "x\n");
    const r = freezePackage(root, "V-7");
    expect(r.ok).toBe(true);
    const head = git(root, "rev-parse", "HEAD");
    expect(scope(root, "V-7").lines.at(-1)).toBe("Paquete congelado, sin parche de implementación todavía.");
    const vcs = gitVcs(root);
    for (const p of raras) {
      expect({ p, changed: vcs.changedPaths(base, head).includes(p) }).toEqual({ p, changed: true });
      expect({ p, tracked: (vcs.trackedFiles() ?? []).includes(p) }).toEqual({ p, tracked: true });
    }
    // Una ruta con acento fuera de freeze_allow se informa literal.
    const other = baseRepo();
    plan(other);
    put(other, "src/ventas/cobranza señal.ts", "export {};\n");
    expect(freezePackage(other, "V-7").lines).toEqual(["FALLA  Cambios fuera de freeze_allow: src/ventas/cobranza señal.ts"]);
  });

  test("scope acepta un parche en una ruta permitida con acento", () => {
    const root = baseRepo();
    plan(root, { write_allowlist: ["src/ventas/cobrar.ts", "src/ventas/cotización.ts"] });
    expect(freezePackage(root, "V-7").ok).toBe(true);
    put(root, "src/ventas/cotización.ts", "export const c = 1;\n");
    put(root, "src/ventas/cobrar.ts", "export const cobrar = () => 1;\n");
    git(root, "add", "-A"); git(root, "commit", "-q", "-m", "candidato");
    const r = scope(root, "V-7");
    expect(r.ok).toBe(true);
    expect(r.lines.join("\n")).toContain("src/ventas/cotización.ts");
    expect(r.lines.join("\n")).not.toContain("\\");
  });

  test("una revisión 2 se congela en la rama actual cosa/<ID>, sobre el candidato anterior", () => {
    const root = baseRepo();
    plan(root);
    expect(freezePackage(root, "V-7").ok).toBe(true);
    put(root, "src/ventas/cobrar.ts", "export const cobrar = () => 2;\n");
    git(root, "add", "-A"); git(root, "commit", "-q", "-m", "candidato r1");
    const candidate = git(root, "rev-parse", "HEAD");
    const text = git(root, "show", `HEAD:${PKG}`)
      .replace(/^revision: 1$/m, "revision: 2").replace(/base_commit: \S+/, `base_commit: ${candidate}`);
    put(root, PKG, text);
    put(root, CONTRACT, "# ventas.cobrar\n\nDevuelve 1, nunca 2.\n");
    const r = freezePackage(root, "V-7");
    expect(r.ok).toBe(true);
    expect(r.lines.at(-1)).toBe("Paquete V-7 r2 congelado. Siguiente paso: cosa run V-7");
    expect(branch(root)).toBe("cosa/V-7");
    expect(git(root, "rev-parse", "HEAD^")).toBe(candidate);
    expect(git(root, "log", "-1", "--format=%s")).toBe("V-7 r2: congelar paquete, contrato y oráculo");
    expect(pending(root)).toBe("");
  });

  test("una etiqueta con el nombre de la rama no cambia nada: congela en la rama, r1 y r2", () => {
    const root = baseRepo();
    git(root, "tag", "cosa/V-7"); // etiqueta homónima antes de que exista la rama
    plan(root);
    const r1 = freezePackage(root, "V-7");
    expect(r1.ok).toBe(true);
    expect(git(root, "symbolic-ref", "HEAD")).toBe("refs/heads/cosa/V-7");
    expect(git(root, "rev-parse", "refs/heads/cosa/V-7")).toBe(git(root, "rev-parse", "HEAD"));
    expect(r1.lines[0]).toBe("  rama    cosa/V-7");
    put(root, "src/ventas/cobrar.ts", "export const cobrar = () => 2;\n");
    git(root, "add", "-A"); git(root, "commit", "-q", "-m", "candidato r1");
    const candidate = git(root, "rev-parse", "HEAD");
    put(root, PKG, git(root, "show", `HEAD:${PKG}`)
      .replace(/^revision: 1$/m, "revision: 2").replace(/base_commit: \S+/, `base_commit: ${candidate}`));
    put(root, CONTRACT, "# ventas.cobrar\n\nDevuelve 1, nunca 2.\n");
    const r2 = freezePackage(root, "V-7");
    expect(r2).toEqual({ ok: true, lines: [
      "  rama    cosa/V-7",
      `  commit  ${git(root, "rev-parse", "HEAD")}`,
      "Paquete V-7 r2 congelado. Siguiente paso: cosa run V-7",
    ] });
    expect(git(root, "symbolic-ref", "HEAD")).toBe("refs/heads/cosa/V-7");
    expect(git(root, "rev-parse", "HEAD^")).toBe(candidate);
    expect(git(root, "rev-parse", "refs/tags/cosa/V-7")).toBe(git(root, "rev-parse", "main"));
  });

  test("una etiqueta homónima no hace pasar por existente una rama que no existe, ni al revés", () => {
    const root = baseRepo();
    git(root, "tag", "cosa/V-7");
    git(root, "branch", "otra-cosa");
    git(root, "branch", "cosa/V-7", "otra-cosa"); // existe y no es la actual
    plan(root);
    expect(freezePackage(root, "V-7")).toEqual({ ok: false, lines: ["FALLA  La rama cosa/V-7 ya existe y no es la actual"] });
  });

  test("la CLI congela, explica el uso y sale con su código", () => {
    const root = baseRepo();
    const cli = (...args: string[]) => spawnSync("bun", [join(REPO, "tools/cosa/cli.ts"), ...args],
      { cwd: root, encoding: "utf8", env: { ...process.env, COSA_ROOT: root } });
    const none = cli("freeze", "V-7");
    expect(none.status).toBe(1);
    expect(none.stdout.trim()).toBe("FALLA  No existe cosa/packages/V-7.yaml");
    plan(root);
    const ok = cli("freeze", "V-7");
    expect(ok.status).toBe(0);
    expect(ok.stdout).toContain("Paquete V-7 r1 congelado.");
    const usage = cli("freeze");
    expect(usage.status).toBe(1);
    expect(usage.stdout.trim()).toBe("Uso: cosa freeze <ID>");
  });
});
