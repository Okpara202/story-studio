import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { easeOutBack, h, loadFonts, renderLayer, toSvg } from "./raster.ts";

test("the Naira sign is drawn from latin-ext, not as a missing-glyph box", async () => {
  const fonts = await loadFonts();
  const ext = fonts.filter((f) => f.name === "Inter Ext");
  const naira = h({ fontSize: 100, fontWeight: 800 }, "₦");
  // Rendering with every font must match rendering with the font that really has the glyph.
  assert.equal(await toSvg(naira, 200, 200), await toSvg(naira, 200, 200, ext));
});

test("layers are trimmed to their visible box and placed where they were drawn", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "svs-raster-"));
  try {
    const node = h({ width: 400, height: 300, position: "relative" }, h({ position: "absolute", left: 50, top: 80, width: 100, height: 40, backgroundColor: "#fff" }));
    const placed = await renderLayer(node, { w: 400, h: 300 }, path.join(dir, "a.png"));
    assert.deepEqual(placed && { x: placed.x, y: placed.y, w: placed.w, h: placed.h }, { x: 50, y: 80, w: 100, h: 40 });
    const empty = await renderLayer(h({ width: 400, height: 300 }), { w: 400, h: 300 }, path.join(dir, "b.png"));
    assert.equal(empty, null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("pop easing overshoots, then lands exactly on full size", () => {
  assert.equal(easeOutBack(1), 1);
  assert.ok(Math.max(...[0.6, 0.7, 0.8, 0.9].map(easeOutBack)) > 1);
});
