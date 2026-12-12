import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import satori from "satori";
import sharp from "sharp";
import { loadFonts, type SatoriFont } from "../../src/shared/explainer/fonts.ts";
import type { El } from "../../src/shared/explainer/el.ts";

export { h, img, type El } from "../../src/shared/explainer/el.ts";
export { loadFonts } from "../../src/shared/explainer/fonts.ts";

/**
 * Layout -> PNG. Satori lays out a small element tree (flexbox, like CSS) and
 * outputs SVG with text as outlines, so no system fonts are needed; sharp
 * rasterises it. Works the same on Windows and on the Linux runner.
 */

export async function toSvg(node: El, width: number, height: number, fontList?: SatoriFont[]): Promise<string> {
  return satori(node as never, { width, height, fonts: fontList ?? (await loadFonts()) });
}

export async function toPng(node: El, width: number, height: number): Promise<Buffer> {
  return sharp(Buffer.from(await toSvg(node, width, height))).png().toBuffer();
}

export interface Placed {
  file: string;
  /** Where the trimmed image sits in the frame. */
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Render a full-frame transparent layer, trim it to its visible pixels and save it.
 * Returns null when the layer is empty.
 */
export async function renderLayer(node: El, frame: { w: number; h: number }, file: string): Promise<Placed | null> {
  const full = await toPng(node, frame.w, frame.h);
  // Nothing visible (trim would leave a fully transparent image as it is).
  const { channels } = await sharp(full).ensureAlpha().stats();
  if (channels[3].max === 0) return null;
  const { data, info } = await sharp(full).trim({ threshold: 0 }).png().toBuffer({ resolveWithObject: true });
  if (!info.width || !info.height) return null;
  await writeFile(file, data);
  return {
    file,
    x: -(info.trimOffsetLeft ?? 0),
    y: -(info.trimOffsetTop ?? 0),
    w: info.width,
    h: info.height,
  };
}

/** easeOutBack: overshoots a little, then settles. p in 0..1. */
export function easeOutBack(p: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
}

export const POP_FRAMES = 10;
export const POP_FROM = 0.6;

/**
 * Frames for a "pop": the image grows from 60% with a small overshoot, each
 * frame centred on one fixed-size canvas so FFmpeg sees a constant size.
 * Returns the canvas placement and the frame file pattern.
 */
export async function renderPop(layer: Placed, dir: string, name: string): Promise<{ pattern: string; place: Placed }> {
  const maxScale = Math.max(...Array.from({ length: POP_FRAMES }, (_, i) => POP_FROM + (1 - POP_FROM) * easeOutBack((i + 1) / POP_FRAMES)));
  const cw = Math.ceil(layer.w * maxScale) + 2;
  const ch = Math.ceil(layer.h * maxScale) + 2;
  const src = await readFile(layer.file);
  for (let i = 0; i < POP_FRAMES; i++) {
    const s = POP_FROM + (1 - POP_FROM) * easeOutBack((i + 1) / POP_FRAMES);
    const w = Math.max(1, Math.round(layer.w * s));
    const hgt = Math.max(1, Math.round(layer.h * s));
    const scaled = await sharp(src).resize(w, hgt).png().toBuffer();
    await sharp({ create: { width: cw, height: ch, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: scaled, left: Math.round((cw - w) / 2), top: Math.round((ch - hgt) / 2) }])
      .png()
      .toFile(path.join(dir, `${name}-${String(i).padStart(2, "0")}.png`));
  }
  return {
    pattern: `${name}-%02d.png`,
    place: { file: layer.file, x: Math.round(layer.x - (cw - layer.w) / 2), y: Math.round(layer.y - (ch - layer.h) / 2), w: cw, h: ch },
  };
}
