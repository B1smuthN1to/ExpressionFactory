import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createWriteStream } from "node:fs";
import { open, rename, rm, type FileHandle } from "node:fs/promises";
import { finished } from "node:stream/promises";
import { inflateSync, strFromU8, strToU8, Zip, ZipDeflate, ZipPassThrough } from "fflate";
import { approvedSprites, type ApprovedSprite, type ExportMode, type ExportProgress, type Project } from "../shared/project.js";

const CHUNK_BYTES = 4 * 1024 * 1024;
/** Sprites read ahead of the writer, so disk latency overlaps with the archive write. */
const PREFETCH = 8;
/** The only entries an untrusted CHARX gets inflated: card.json and lumiverse_modules.json. */
const MAX_JSON_BYTES = 64 * 1024 * 1024;
const EOCD = 0x06054b50;
const EOCD64 = 0x06064b50;
const EOCD64_LOCATOR = 0x07064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

export interface ArchiveOptions {
  characterId?: string;
  outfitId?: string;
  /** Source CHARX for `charx` mode. Its entries are copied without being decompressed. */
  basePath?: string;
  signal?: AbortSignal;
  onProgress?: (progress: ExportProgress) => void;
}

interface BaseEntry {
  name: string;
  flags: number;
  compression: number;
  crc: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
}

type Planned = { raw: BaseEntry } | { sprite: ApprovedSprite } | { bytes: Uint8Array };

function jsonRecord(bytes: Uint8Array | undefined, fallback: Record<string, unknown> | null = null) {
  if (!bytes && fallback) return fallback;
  const value: unknown = bytes ? JSON.parse(strFromU8(bytes)) : null;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("This CHARX has invalid card or module data.");
  return value as Record<string, unknown>;
}

const copyRecord = <T>(value: unknown): Record<string, T> =>
  Object.assign(Object.create(null), value && typeof value === "object" && !Array.isArray(value) ? value : null);

function safeNumber(value: bigint) {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("This CHARX is too large to edit.");
  return Number(value);
}

async function readAt(handle: FileHandle, offset: number, length: number) {
  const buffer = Buffer.alloc(length);
  let read = 0;
  while (read < length) {
    const { bytesRead } = await handle.read(buffer, read, length - read, offset + read);
    if (bytesRead <= 0) throw new Error("This CHARX is truncated.");
    read += bytesRead;
  }
  return buffer;
}

/** Replaces the 32-bit placeholders with the ZIP64 extra field's 64-bit values. */
function applyZip64(extra: Buffer, entry: BaseEntry) {
  let at = 0;
  while (at + 4 <= extra.length) {
    const length = extra.readUInt16LE(at + 2);
    if (extra.readUInt16LE(at) === 0x0001) {
      let field = at + 4;
      for (const key of ["uncompressedSize", "compressedSize", "localOffset"] as const) {
        if (entry[key] !== 0xffffffff) continue;
        if (field + 8 > extra.length) throw new Error(`This CHARX has a truncated ZIP64 entry (${entry.name}).`);
        entry[key] = safeNumber(extra.readBigUInt64LE(field));
        field += 8;
      }
      return;
    }
    at += 4 + length;
  }
  throw new Error(`This CHARX has a ZIP64 entry without its size fields (${entry.name}).`);
}

async function readDirectory(handle: FileHandle, size: number) {
  const tailLength = Math.min(size, 22 + 0xffff);
  const tail = await readAt(handle, size - tailLength, tailLength);
  let eocd = -1;
  for (let at = tail.length - 22; at >= 0; at--) {
    if (tail.readUInt32LE(at) === EOCD && at + 22 + tail.readUInt16LE(at + 20) === tail.length) { eocd = at; break; }
  }
  if (eocd < 0) throw new Error("This CHARX has no readable archive directory.");
  let directorySize = tail.readUInt32LE(eocd + 12);
  let directoryOffset = tail.readUInt32LE(eocd + 16);
  if (tail.readUInt16LE(eocd + 10) === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    if (eocd < 20) throw new Error("This CHARX has an unreadable ZIP64 directory.");
    const locator = await readAt(handle, size - tailLength + eocd - 20, 20);
    if (locator.readUInt32LE(0) !== EOCD64_LOCATOR) throw new Error("This CHARX has an unreadable ZIP64 directory.");
    const record = await readAt(handle, safeNumber(locator.readBigUInt64LE(8)), 56);
    if (record.readUInt32LE(0) !== EOCD64) throw new Error("This CHARX has an unreadable ZIP64 directory.");
    directorySize = safeNumber(record.readBigUInt64LE(40));
    directoryOffset = safeNumber(record.readBigUInt64LE(48));
  }

  const entries: BaseEntry[] = [];
  const end = directoryOffset + directorySize;
  let position = directoryOffset;
  while (position < end) {
    const page = await readAt(handle, position, Math.min(1 << 20, end - position));
    let cursor = 0;
    while (cursor + 46 <= page.length) {
      if (page.readUInt32LE(cursor) !== CENTRAL) throw new Error("This CHARX has an invalid archive directory.");
      const nameLength = page.readUInt16LE(cursor + 28);
      const extraLength = page.readUInt16LE(cursor + 30);
      const recordLength = 46 + nameLength + extraLength + page.readUInt16LE(cursor + 32);
      if (cursor + recordLength > page.length) break;
      const entry: BaseEntry = {
        name: page.toString("utf8", cursor + 46, cursor + 46 + nameLength),
        flags: page.readUInt16LE(cursor + 8),
        compression: page.readUInt16LE(cursor + 10),
        crc: page.readUInt32LE(cursor + 16),
        compressedSize: page.readUInt32LE(cursor + 20),
        uncompressedSize: page.readUInt32LE(cursor + 24),
        localOffset: page.readUInt32LE(cursor + 42),
      };
      if (entry.compressedSize === 0xffffffff || entry.uncompressedSize === 0xffffffff || entry.localOffset === 0xffffffff) {
        applyZip64(page.subarray(cursor + 46 + nameLength, cursor + 46 + nameLength + extraLength), entry);
      }
      entries.push(entry);
      cursor += recordLength;
    }
    if (cursor === 0) throw new Error("This CHARX has an invalid archive directory.");
    position += cursor;
  }
  return entries;
}

/** Resolves where an entry's data starts, checking the local header against the directory. */
async function dataOffset(handle: FileHandle, entry: BaseEntry) {
  const header = await readAt(handle, entry.localOffset, 30);
  if (header.readUInt32LE(0) !== LOCAL) throw new Error(`This CHARX has an invalid entry header (${entry.name}).`);
  const nameLength = header.readUInt16LE(26);
  const name = (await readAt(handle, entry.localOffset + 30, nameLength)).toString("utf8");
  if (name !== entry.name) throw new Error(`This CHARX has an entry that disagrees with its directory (${entry.name}).`);
  return entry.localOffset + 30 + nameLength + header.readUInt16LE(28);
}

async function readJsonEntry(handle: FileHandle, entry: BaseEntry) {
  if (entry.compressedSize > MAX_JSON_BYTES || entry.uncompressedSize > MAX_JSON_BYTES) {
    throw new Error("This CHARX has an oversized card or module file.");
  }
  const raw = await readAt(handle, await dataOffset(handle, entry), entry.compressedSize);
  const bytes = entry.compression === 0 ? raw : inflateSync(raw);
  if (bytes.length !== entry.uncompressedSize) throw new Error("This CHARX has a corrupt card or module file.");
  return bytes;
}

/** Carries an entry's stored bytes through unchanged, keeping the source CRC, size and method. */
class RawEntry extends ZipPassThrough {
  constructor(name: string, entry: BaseEntry) {
    super(name);
    this.crc = entry.crc;
    this.size = entry.uncompressedSize;
    this.compression = entry.compression;
  }

  /** `push` would recompute the CRC and size over data that is already in its final form. */
  pushRaw(chunk: Uint8Array, final: boolean) {
    this.process(chunk as Uint8Array<ArrayBuffer>, final);
  }
}

/**
 * Writes an export to `path`. Sprites stream to disk one chunk at a time and a source CHARX is
 * copied without decompression, so memory stays at the read-ahead window regardless of pack size.
 * Nothing appears at `path` unless the whole archive is written.
 */
export async function writeArchive(
  path: string, project: Project, mode: ExportMode, loadPng: (id: string) => Promise<Uint8Array>,
  options: ArchiveOptions = {},
) {
  const { characterId, outfitId, basePath, signal, onProgress } = options;
  if (mode === "group" && !characterId) throw new Error("Choose a character group first.");
  if (mode === "charx" && !basePath) throw new Error("Choose an existing Lumiverse CHARX.");
  const sprites = mode === "group" ? approvedSprites(project, characterId, outfitId) : approvedSprites(project);
  if (!sprites.length) throw new Error("Approve at least one sprite before exporting.");
  if (mode === "charx" && new Set(project.characters.map((character) => character.name)).size !== project.characters.length) {
    throw new Error("Each character needs a unique display name for CHARX export.");
  }
  const cancelled = () => { if (signal?.aborted) throw new Error("Export cancelled."); };

  const base = basePath ? await open(basePath, "r") : null;
  const temporary = path + "." + randomUUID() + ".tmp";
  const stream = createWriteStream(temporary, { flags: "wx", mode: 0o644 });
  let failure: Error | null = null;
  let closed = false;
  let bytes = 0;
  stream.on("error", (error) => { failure ??= error; });
  stream.on("close", () => { closed = true; });
  const zip = new Zip((error, chunk) => {
    if (error) { failure ??= error; return; }
    try {
      stream.write(chunk);
      bytes += chunk.length;
    } catch (writeError) {
      failure ??= writeError as Error;
    }
  });

  try {
    // The descriptor has to exist before the cleanup below can remove it.
    await once(stream, "open");

    // A replaced entry keeps its original position, as an overwritten object key would.
    const plan = new Map<string, Planned>();
    let modules: Record<string, unknown> | null = null;
    if (base) {
      const { size } = await base.stat();
      for (const entry of await readDirectory(base, size)) {
        if (entry.name.startsWith("/") || entry.name.includes("\\") || entry.name.split("/").includes("..") || entry.name === "__proto__") {
          throw new Error("This CHARX has an invalid archive path.");
        }
        if ((entry.flags & 0x1) !== 0) throw new Error("This CHARX has an encrypted entry.");
        if (entry.compression !== 0 && entry.compression !== 8) throw new Error("This CHARX uses an unsupported compression method.");
        plan.set(entry.name, { raw: entry });
      }
      const card = plan.get("card.json");
      if (!card || !("raw" in card)) throw new Error("This CHARX has invalid card or module data.");
      jsonRecord(await readJsonEntry(base, card.raw));
      const stored = plan.get("lumiverse_modules.json");
      modules = jsonRecord(stored && "raw" in stored ? await readJsonEntry(base, stored.raw) : undefined, { version: 1 });
    }
    const groups = copyRecord<Record<string, string>>(
      copyRecord<unknown>(modules?.expression_groups).groups,
    );
    for (const sprite of sprites) {
      const name = modules ? "assets/expression-factory/" + sprite.filename : sprite.filename;
      if (modules) {
        const labels = copyRecord<string>(groups[sprite.character.name]);
        labels[sprite.outfit.slug + "-" + sprite.emotion.slug] = name;
        groups[sprite.character.name] = labels;
      }
      plan.set(name, { sprite });
    }
    if (modules) {
      modules.expression_groups = { groups };
      plan.set("lumiverse_modules.json", { bytes: strToU8(JSON.stringify(modules, null, 2)) });
    }

    const items = [...plan];
    const started = new Map<number, Promise<{ bytes: Uint8Array } | { error: unknown }>>();
    const start = (index: number) => {
      const item = items[index][1];
      if ("sprite" in item && !started.has(index)) {
        started.set(index, loadPng(item.sprite.candidate.id).then((bytes) => ({ bytes }), (error: unknown) => ({ error })));
      }
    };
    let next = 0;
    for (let index = 0; index < items.length; index++) {
      while (next < Math.min(items.length, index + PREFETCH)) start(next++);
      cancelled();
      const [name, item] = items[index];
      if ("raw" in item) {
        const file = new RawEntry(name, item.raw);
        zip.add(file);
        if (item.raw.compressedSize === 0) {
          file.pushRaw(new Uint8Array(0), true);
        } else {
          const dataStart = await dataOffset(base!, item.raw);
          let copied = 0;
          while (copied < item.raw.compressedSize) {
            cancelled();
            const wanted = Math.min(CHUNK_BYTES, item.raw.compressedSize - copied);
            // A fresh buffer per chunk: the write queue may still hold the previous one.
            const chunk = Buffer.allocUnsafe(wanted);
            const { bytesRead } = await base!.read(chunk, 0, wanted, dataStart + copied);
            if (bytesRead <= 0) throw new Error("This CHARX is truncated.");
            copied += bytesRead;
            file.pushRaw(chunk.subarray(0, bytesRead), copied === item.raw.compressedSize);
            if (stream.writableNeedDrain) await once(stream, "drain");
          }
        }
      } else if ("sprite" in item) {
        const pending = started.get(index)!;
        started.delete(index);
        const result = await pending;
        if ("error" in result) throw result.error;
        const file = new ZipPassThrough(name);
        zip.add(file);
        if (result.bytes.length === 0) {
          file.push(result.bytes, true);
        } else {
          for (let offset = 0; offset < result.bytes.length; offset += CHUNK_BYTES) {
            cancelled();
            const end = Math.min(result.bytes.length, offset + CHUNK_BYTES);
            file.push(result.bytes.subarray(offset, end), end === result.bytes.length);
            if (stream.writableNeedDrain) await once(stream, "drain");
          }
        }
      } else {
        const file = new ZipDeflate(name);
        zip.add(file);
        file.push(item.bytes, true);
        if (stream.writableNeedDrain) await once(stream, "drain");
      }
      if (failure) throw failure;
      onProgress?.({ completed: index + 1, total: items.length, bytes });
    }
    zip.end();
    if (failure) throw failure;
    stream.end();
    await finished(stream);
    if (failure) throw failure;
    await rename(temporary, path);
  } finally {
    await base?.close().catch(() => {});
    stream.destroy();
    if (!closed) await once(stream, "close").catch(() => {});
    await rm(temporary, { force: true });
  }
}
