import { constants, copyFileSync, lstatSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Result } from "./model";

function fail(message: string): Result {
  return { ok: false, lines: [`FALLA  ${message}`] };
}

function recordNames(source: string): string[] {
  try {
    return readdirSync(source).filter((name) => name.endsWith(".yaml")).sort();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return [];
    throw error;
  }
}

function sameBytes(a: string, b: string): boolean {
  return readFileSync(a).equals(readFileSync(b));
}

export function copyEvidence(root: string, id: string): Result {
  const sourceLabel = `.cosa/runs/${id}`;
  const destLabel = `cosa/evidence/${id}`;
  const noRecords = () => fail(`No hay evidencia de ${id} en ${sourceLabel}/`);

  // El ID tiene que nombrar una sola carpeta para no salir del destino autorizado.
  if (!id || id === "." || id === ".." || /[/\\\0]/.test(id)) return noRecords();
  const source = join(root, sourceLabel);
  const dest = join(root, destLabel);
  const names = recordNames(source);
  if (names.length === 0) return noRecords();

  for (const name of names) {
    if (!lstatSync(join(source, name), { throwIfNoEntry: false })?.isFile()) {
      return fail(`${sourceLabel}/${name} no es un archivo regular`);
    }
  }

  const conflict = () => fail(`${destLabel}/ ya existe y no coincide con ${sourceLabel}/`);
  // No seguir enlaces en los padres del destino: podrían redirigir la copia.
  const parent = join(root, "cosa/evidence");
  for (const path of [join(root, "cosa"), parent]) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) return conflict();
  }

  const existing = lstatSync(dest, { throwIfNoEntry: false });
  if (existing) {
    if (!existing.isDirectory()) return conflict();
    const entries = readdirSync(dest, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    if (entries.length !== names.length || !entries.every((entry, i) =>
      entry.isFile() && entry.name === names[i] && sameBytes(join(dest, entry.name), join(source, entry.name)))) {
      return conflict();
    }
    return { ok: true, lines: [`Sin cambios  ${destLabel}/ ya tiene los ${names.length} registros, idénticos.`] };
  }

  mkdirSync(parent, { recursive: true });
  mkdirSync(dest);
  for (const name of names) {
    copyFileSync(join(source, name), join(dest, name), constants.COPYFILE_EXCL);
  }

  const lines = names.map((name) => `  nuevo   ${destLabel}/${name}`);
  for (const name of names) {
    if (!sameBytes(join(dest, name), join(source, name))) {
      return { ok: false, lines: [...lines, `FALLA  ${destLabel}/${name} no quedó idéntico a su origen`] };
    }
  }
  return { ok: true, lines: [...lines, `Evidencia de ${id}: ${names.length} registros copiados, idénticos a ${sourceLabel}/.`] };
}
