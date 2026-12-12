import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { approvedSprites, type ExportMode, type Project } from "../shared/project.js";

const GROUP_LIMIT = 100 * 1024 * 1024;
export const ARCHIVE_LIMIT = 250 * 1024 * 1024;
type Entries = Record<string, Uint8Array>;

function jsonRecord(bytes: Uint8Array | undefined, fallback: Record<string, unknown> | null = null) {
  if (!bytes && fallback) return fallback;
  const value: unknown = bytes ? JSON.parse(strFromU8(bytes)) : null;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("This CHARX has invalid card or module data.");
  return value as Record<string, unknown>;
}

const copyRecord = <T>(value: unknown): Record<string, T> =>
  Object.assign(Object.create(null), value && typeof value === "object" && !Array.isArray(value) ? value : null);

function openCharx(bytes: Uint8Array) {
  let total = 0;
  if (bytes.length > ARCHIVE_LIMIT) throw new Error("This CHARX is too large to edit.");
  const entries = unzipSync(bytes, {
    filter(file) {
      total += file.originalSize;
      if (total > ARCHIVE_LIMIT) throw new Error("The CHARX expands past the editor’s size limit.");
      if (file.name.startsWith("/") || file.name.includes("\\") || file.name.split("/").includes("..")) {
        throw new Error("This CHARX has an invalid archive path.");
      }
      return file.name !== "__proto__";
    },
  });
  jsonRecord(entries["card.json"]);
  return { entries, total };
}

export async function makeArchive(
  project: Project, mode: ExportMode, loadPng: (id: string) => Promise<Uint8Array>,
  characterId?: string, baseCharx?: Uint8Array, outfitId?: string,
) {
  if (mode === "group" && !characterId) throw new Error("Choose a character group first.");
  if (mode === "charx" && !baseCharx) throw new Error("Choose an existing Lumiverse CHARX.");
  const sprites = mode === "group" ? approvedSprites(project, characterId, outfitId) : approvedSprites(project);
  if (!sprites.length) throw new Error("Approve at least one sprite before exporting.");
  const existing = baseCharx ? openCharx(baseCharx) : null;
  const entries: Entries = Object.assign(Object.create(null), existing?.entries);
  const modules = mode === "charx" ? jsonRecord(entries["lumiverse_modules.json"], { version: 1 }) : null;
  const groups = copyRecord<Record<string, string>>(
    copyRecord<unknown>(modules?.expression_groups).groups,
  );
  let total = existing?.total ?? 0;
  for (const sprite of sprites) {
    const png = await loadPng(sprite.candidate.id);
    total += png.length;
    if (total > (mode === "group" ? GROUP_LIMIT : ARCHIVE_LIMIT)) {
      throw new Error("The selected images exceed the export size limit. Try exporting one character group at a time.");
    }
    let path = sprite.filename;
    if (modules) {
      path = "assets/expression-factory/" + sprite.filename;
      const labels = copyRecord<string>(groups[sprite.character.name]);
      labels[sprite.outfit.slug + "-" + sprite.emotion.slug] = path;
      groups[sprite.character.name] = labels;
    }
    entries[path] = png;
  }
  if (modules) {
    if (new Set(project.characters.map((character) => character.name)).size !== project.characters.length) {
      throw new Error("Each character needs a unique display name for CHARX export.");
    }
    modules.expression_groups = { groups };
    entries["lumiverse_modules.json"] = strToU8(JSON.stringify(modules, null, 2));
  }
  return zipSync(entries, { level: 0 });
}
