import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { fontFile } from "../../src/shared/explainer/fonts.ts";

/**
 * WOFF (1.0) -> TrueType/OpenType: the same tables, zlib-compressed. libass
 * (captions) reads TTF/OTF; @fontsource ships WOFF, so the worker unpacks them
 * into a fonts folder for FFmpeg's `fontsdir`. The runner has almost no fonts.
 */
export function woffToSfnt(woff: Buffer): Buffer {
  if (woff.toString("ascii", 0, 4) !== "wOFF") throw new Error("Not a WOFF 1.0 font");
  const flavor = woff.readUInt32BE(4);
  const numTables = woff.readUInt16BE(12);
  const tables: { tag: number; checksum: number; data: Buffer }[] = [];
  for (let i = 0; i < numTables; i++) {
    const e = 44 + i * 20;
    const tag = woff.readUInt32BE(e);
    const offset = woff.readUInt32BE(e + 4);
    const compLength = woff.readUInt32BE(e + 8);
    const origLength = woff.readUInt32BE(e + 12);
    const checksum = woff.readUInt32BE(e + 16);
    const raw = woff.subarray(offset, offset + compLength);
    const data = compLength < origLength ? inflateSync(raw) : Buffer.from(raw);
    if (data.length !== origLength) throw new Error("Corrupt WOFF table");
    tables.push({ tag, checksum, data });
  }
  tables.sort((a, b) => a.tag - b.tag);
  const pow2 = 2 ** Math.floor(Math.log2(numTables));
  const header = Buffer.alloc(12 + numTables * 16);
  header.writeUInt32BE(flavor, 0);
  header.writeUInt16BE(numTables, 4);
  header.writeUInt16BE(pow2 * 16, 6);
  header.writeUInt16BE(Math.log2(pow2), 8);
  header.writeUInt16BE(numTables * 16 - pow2 * 16, 10);
  const parts: Buffer[] = [header];
  let offset = header.length;
  tables.forEach((t, i) => {
    const r = 12 + i * 16;
    header.writeUInt32BE(t.tag, r);
    header.writeUInt32BE(t.checksum, r + 4);
    header.writeUInt32BE(offset, r + 8);
    header.writeUInt32BE(t.data.length, r + 12);
    const padded = Buffer.alloc((t.data.length + 3) & ~3);
    t.data.copy(padded);
    parts.push(padded);
    offset += padded.length;
  });
  return Buffer.concat(parts);
}

/** A TrueType/OpenType font's family name (name ID 1, Windows Unicode), or null. */
export function familyName(sfnt: Buffer): string | null {
  const tables = sfnt.readUInt16BE(4);
  for (let i = 0; i < tables; i++) {
    const rec = 12 + i * 16;
    if (sfnt.toString("ascii", rec, rec + 4) !== "name") continue;
    const t = sfnt.readUInt32BE(rec + 8);
    const strings = t + sfnt.readUInt16BE(t + 4);
    for (let j = 0; j < sfnt.readUInt16BE(t + 2); j++) {
      const r = t + 6 + j * 12;
      if (sfnt.readUInt16BE(r) !== 3 || sfnt.readUInt16BE(r + 6) !== 1) continue;
      const start = strings + sfnt.readUInt16BE(r + 10);
      return Buffer.from(sfnt.subarray(start, start + sfnt.readUInt16BE(r + 8))).swap16().toString("utf16le");
    }
  }
  return null;
}

/**
 * The caption font family libass is told to use. It must be the family name inside the
 * font file: the static @fontsource files call themselves "Inter ExtraBold", and Linux
 * libass (the Actions runner) only matches that exact name, falling back to DejaVu otherwise.
 */
export const CAPTION_FONT = "Inter ExtraBold";

/** Write the caption fonts (Inter ExtraBold, latin and latin-ext) into `dir`. */
export async function writeCaptionFonts(dir: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  for (const subset of ["latin", "latin-ext"] as const) {
    const ttf = woffToSfnt(await readFile(fontFile("inter", subset, 800)));
    await writeFile(path.join(dir, `inter-${subset}-800.ttf`), ttf);
  }
  return dir;
}
