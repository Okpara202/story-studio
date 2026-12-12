import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CAPTION_FONT, familyName, writeCaptionFonts } from "./fonts.ts";

// Linux libass matches the font's own family name only; a mismatch silently draws captions in DejaVu.
test("caption fonts carry the family name the captions ask for", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "caption-fonts-"));
  try {
    await writeCaptionFonts(dir);
    const files = await readdir(dir);
    assert.equal(files.length, 2);
    for (const f of files) assert.equal(familyName(await readFile(path.join(dir, f))), CAPTION_FONT, f);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
