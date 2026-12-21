// ORÁCULO PROTEGIDO de contract.herramienta.evidencia.
// cosa evidence copia la evidencia de .cosa/runs/<ID>/ a cosa/evidence/<ID>/ y comprueba que sea idéntica.
// Revisado en r2: el paquete tiene que existir con el nombre exacto (volúmenes que no distinguen mayúsculas).
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyEvidence } from "../../../tools/cosa/evidence";

const REPO = join(import.meta.dir, "../../..");
const temps: string[] = [];
afterAll(() => temps.splice(0).forEach((t) => rmSync(t, { recursive: true, force: true })));

const RUNS = ".cosa/runs/V-1";
const DEST = "cosa/evidence/V-1";
const BIN = Buffer.from([0x72, 0x31, 0x0a, 0xc3, 0xb1, 0x00, 0xff, 0x0a]); // bytes no UTF-8 y sin normalizar

function repo(files: Record<string, string | Buffer> = { "r1-implementador-01.yaml": "a: 1\n", "r1-verificador-01.yaml": BIN }): string {
  const root = mkdtempSync(join(tmpdir(), "cosa-evidence-"));
  temps.push(root);
  mkdirSync(join(root, "cosa/packages"), { recursive: true });
  writeFileSync(join(root, "cosa/packages/V-1.yaml"), "id: V-1\n");
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(root, RUNS), { recursive: true });
    writeFileSync(join(root, RUNS, name), body);
  }
  return root;
}

/** Fotografía de un árbol: ruta relativa → bytes en hex, o "dir"/"link". */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string) => {
    for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) out[r] = "link";
      else if (e.isDirectory()) { out[r] = "dir"; walk(r); }
      else out[r] = readFileSync(join(dir, r)).toString("hex");
    }
  };
  if (existsSync(dir)) walk("");
  return out;
}

describe("contract.herramienta.evidencia", () => {
  test("copia cada registro con los mismos bytes y lo informa en orden", () => {
    const root = repo();
    const runsBefore = snapshot(join(root, ".cosa"));
    const r = copyEvidence(root, "V-1");
    expect(r).toEqual({ ok: true, lines: [
      "  nuevo   cosa/evidence/V-1/r1-implementador-01.yaml",
      "  nuevo   cosa/evidence/V-1/r1-verificador-01.yaml",
      "Evidencia de V-1: 2 registros copiados, idénticos a .cosa/runs/V-1/.",
    ] });
    expect(readdirSync(join(root, DEST)).sort()).toEqual(["r1-implementador-01.yaml", "r1-verificador-01.yaml"]);
    expect(readFileSync(join(root, DEST, "r1-verificador-01.yaml")).equals(BIN)).toBe(true);
    expect(readFileSync(join(root, DEST, "r1-implementador-01.yaml"), "utf8")).toBe("a: 1\n");
    expect(snapshot(join(root, ".cosa"))).toEqual(runsBefore); // .cosa/ intacto
  });

  test("ignora lo que no es .yaml y solo escribe dentro de cosa/evidence/<ID>/", () => {
    const root = repo({ "r1-implementador-01.yaml": "a\n", "notas.txt": "x\n", "r1-interrumpido-01.patch": "p\n" });
    mkdirSync(join(root, "cosa/evidence/OTRO"), { recursive: true });
    writeFileSync(join(root, "cosa/evidence/OTRO/x.yaml"), "otro\n");
    const r = copyEvidence(root, "V-1");
    expect(r.ok).toBe(true);
    expect(r.lines.at(-1)).toBe("Evidencia de V-1: 1 registros copiados, idénticos a .cosa/runs/V-1/.");
    expect(snapshot(join(root, "cosa/evidence"))).toEqual({
      OTRO: "dir", "OTRO/x.yaml": Buffer.from("otro\n").toString("hex"),
      "V-1": "dir", "V-1/r1-implementador-01.yaml": Buffer.from("a\n").toString("hex"),
    });
  });

  test("sin evidencia falla sin escribir nada", () => {
    for (const root of [repo({}), repo({ "notas.txt": "x\n" })]) {
      expect(copyEvidence(root, "V-1")).toEqual({ ok: false, lines: ["FALLA  No hay evidencia de V-1 en .cosa/runs/V-1/"] });
      expect(existsSync(join(root, "cosa/evidence"))).toBe(false);
    }
  });

  test("el paquete tiene que existir con el nombre exacto, aunque el volumen no distinga mayúsculas", () => {
    const root = repo();
    // Evidencia de un ID sin paquete.
    mkdirSync(join(root, ".cosa/runs/V-2"), { recursive: true });
    writeFileSync(join(root, ".cosa/runs/V-2/r1-a.yaml"), "a\n");
    expect(copyEvidence(root, "V-2")).toEqual({ ok: false, lines: ["FALLA  No existe cosa/packages/V-2.yaml"] });
    // Otro uso de mayúsculas: en macOS .cosa/runs/v-1 resuelve a V-1, pero el paquete se llama V-1.
    expect(copyEvidence(root, "v-1")).toEqual({ ok: false, lines: ["FALLA  No existe cosa/packages/v-1.yaml"] });
    expect(existsSync(join(root, "cosa/evidence"))).toBe(false);
  });

  test("un registro que no es un archivo regular falla sin escribir nada", () => {
    const link = repo({ "r1-a.yaml": "a\n", "real.txt": "b\n" });
    symlinkSync(join(link, RUNS, "real.txt"), join(link, RUNS, "r1-b.yaml"));
    const dir = repo({ "r1-a.yaml": "a\n" });
    mkdirSync(join(dir, RUNS, "r0-x.yaml"));
    expect(copyEvidence(link, "V-1")).toEqual({ ok: false, lines: ["FALLA  .cosa/runs/V-1/r1-b.yaml no es un archivo regular"] });
    expect(copyEvidence(dir, "V-1")).toEqual({ ok: false, lines: ["FALLA  .cosa/runs/V-1/r0-x.yaml no es un archivo regular"] });
    expect(existsSync(join(link, "cosa/evidence"))).toBe(false);
    expect(existsSync(join(dir, "cosa/evidence"))).toBe(false);
  });

  test("si el destino ya es idéntico no escribe y lo dice; si difiere falla sin tocarlo", () => {
    const same = repo();
    expect(copyEvidence(same, "V-1").ok).toBe(true);
    const mtime = statSync(join(same, DEST, "r1-implementador-01.yaml")).mtimeMs;
    expect(copyEvidence(same, "V-1")).toEqual({ ok: true, lines: ["Sin cambios  cosa/evidence/V-1/ ya tiene los 2 registros, idénticos."] });
    expect(statSync(join(same, DEST, "r1-implementador-01.yaml")).mtimeMs).toBe(mtime);

    const variants: [string, (root: string) => void][] = [
      ["un byte distinto", (r) => writeFileSync(join(r, DEST, "r1-implementador-01.yaml"), "a: 2\n")],
      ["falta un registro", (r) => rmSync(join(r, DEST, "r1-verificador-01.yaml"))],
      ["sobra un archivo", (r) => writeFileSync(join(r, DEST, "extra.txt"), "x\n")],
      ["el destino es un archivo", (r) => { rmSync(join(r, DEST), { recursive: true }); writeFileSync(join(r, DEST), "x\n"); }],
    ];
    for (const [name, spoil] of variants) {
      const root = repo();
      expect(copyEvidence(root, "V-1").ok).toBe(true);
      spoil(root);
      const before = snapshot(join(root, "cosa"));
      expect({ name, r: copyEvidence(root, "V-1") })
        .toEqual({ name, r: { ok: false, lines: ["FALLA  cosa/evidence/V-1/ ya existe y no coincide con .cosa/runs/V-1/"] } });
      expect({ name, after: snapshot(join(root, "cosa")) }).toEqual({ name, after: before });
    }
  });

  test("CLI: códigos de salida, uso y la línea de ayuda", () => {
    const root = repo();
    const cli = (...args: string[]) => spawnSync("bun", [join(REPO, "tools/cosa/cli.ts"), ...args],
      { cwd: root, encoding: "utf8", env: { ...process.env, COSA_ROOT: root } });
    const none = cli("evidence", "V-9");
    expect(none.status).toBe(1);
    expect(none.stdout.trim()).toBe("FALLA  No existe cosa/packages/V-9.yaml");
    const ok = cli("evidence", "V-1");
    expect(ok.status).toBe(0);
    expect(ok.stdout.trim().split("\n").at(-1)).toBe("Evidencia de V-1: 2 registros copiados, idénticos a .cosa/runs/V-1/.");
    const usage = cli("evidence");
    expect(usage.status).toBe(1);
    expect(usage.stdout.trim()).toBe("Uso: cosa evidence <ID>");
  });
});
