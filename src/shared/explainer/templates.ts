import { firstSentence, OUTRO_NARRATION } from "./parse.ts";
import type { Brand } from "./brand.ts";
import type { CodeToken } from "./highlight.ts";
import type { ExplainerScene, Pillar } from "./types.ts";
import { PILLAR_LABELS } from "./types.ts";
import { CODE_FAMILY, h, img, TEXT_FAMILY, type El } from "./el.ts";

/**
 * Scene templates. Each scene is a few layers (one element each); the renderer
 * animates every layer in on its own cue, so things build up on screen as the
 * narrator mentions them instead of appearing as one still.
 *
 * Layout is for 1080x1920 and keeps to the safe zones the short-video apps
 * share: nothing in the top ~10% or right ~12%, and the band above the bottom
 * ~22% is left for captions. (The 1:1 version is cut from this layout.)
 *
 * Plain functions over plain objects: the worker draws them into video layers
 * and the app draws them as preview images.
 */

export type Anim = "fade" | "slideUp" | "slideRight" | "pop" | "drop";

export interface LayerSpec {
  id: string;
  node: El;
  anim: Anim;
  /** Seconds after the segment starts. */
  delay: number;
  /** "drop": pixels travelled downwards into place. */
  travel?: number;
  /** Seconds on screen; default: until the segment ends. */
  life?: number;
}

export interface Look {
  w: number;
  h: number;
  brand: Brand;
  accent: string;
  /** Logo as a data: URL, or null. */
  logo?: string | null;
}

/** Extra inputs a scene may get: reveal times (seconds from the segment start) and coloured code. */
export interface SceneExtras {
  cues?: number[];
  code?: CodeToken[][];
}

export const FRAME = { w: 1080, h: 1920 };
/** Content area: left margin 80, right margin 130 (app buttons), below the brand line, above the caption band. */
export const BOX = { left: 80, width: 870, top: 300, bottom: 1250 };

const plain = (s: string) => s.replace(/\*/g, "");

/** Full-frame transparent canvas holding one absolutely positioned element. */
function at(look: Look, pos: Record<string, unknown>, child: El): El {
  return h({ width: look.w, height: look.h, position: "relative" }, h({ position: "absolute", ...pos }, child));
}

const text = (look: Look, size: number, weight: number, s: string, extra: Record<string, unknown> = {}) =>
  h({ fontFamily: TEXT_FAMILY, color: look.brand.colors.text, fontSize: size, fontWeight: weight, lineHeight: 1.12, letterSpacing: -1, ...extra }, s);

/** Font size that keeps a headline to about four lines in the content width. */
function headlineSize(s: string): number {
  const n = s.length;
  return n <= 30 ? 112 : n <= 55 ? 96 : n <= 85 ? 80 : n <= 120 ? 66 : 56;
}

/** Size for a label in a box of `width` px, wrapping to at most two lines. */
function fitSize(s: string, width: number, max: number, min: number): number {
  // Inter bold averages ~0.56 em per character.
  const oneLine = width / (Math.max(1, s.length) * 0.56);
  const twoLines = (width * 2) / (Math.max(1, s.length) * 0.6);
  return Math.round(Math.max(min, Math.min(max, oneLine >= min * 1.15 ? oneLine : twoLines)));
}

const accentBar = (look: Look, top: number) =>
  at(look, { left: BOX.left, top }, h({ width: 120, height: 12, borderRadius: 6, backgroundColor: look.accent }));

const border = (look: Look) => look.brand.colors.grid.replace(/0\.0\d+\)/, "0.16)");

// ---- Whole-video layers

/** Static background, taller than the frame by one grid cell so it can drift and loop seamlessly. */
export const GRID = 96;
export function background(look: Look): El {
  const lines: El[] = [];
  for (let x = 0; x <= look.w; x += GRID) lines.push(h({ position: "absolute", left: x, top: 0, width: 2, height: look.h + GRID, backgroundColor: look.brand.colors.grid }));
  for (let y = 0; y <= look.h + GRID; y += GRID) lines.push(h({ position: "absolute", left: 0, top: y, width: look.w, height: 2, backgroundColor: look.brand.colors.grid }));
  return h(
    { width: look.w, height: look.h + GRID, position: "relative", backgroundColor: look.brand.colors.background },
    // A soft glow in the pillar colour, top right.
    h({
      position: "absolute",
      left: 280,
      top: -520,
      width: 1300,
      height: 1300,
      backgroundImage: `radial-gradient(circle at center, ${look.accent} 0%, transparent 65%)`,
      opacity: 0.14,
    }),
    ...lines,
  );
}

/** Logo, brand name, pillar and handle, top left, under the platforms' top bar. */
export function chrome(look: Look, pillar: Pillar | null): El {
  return at(
    look,
    { left: BOX.left, top: 196, width: BOX.width },
    h(
      { alignItems: "center", gap: 18, fontFamily: TEXT_FAMILY },
      look.logo && img(look.logo, 44, 44, { borderRadius: 10, objectFit: "contain" }),
      h({ fontSize: 30, fontWeight: 900, letterSpacing: 3, color: look.brand.colors.text }, look.brand.name.toUpperCase()),
      pillar && h({ width: 8, height: 8, borderRadius: 4, backgroundColor: look.accent }),
      pillar && h({ fontSize: 30, fontWeight: 600, letterSpacing: 2, color: look.accent }, PILLAR_LABELS[pillar].toUpperCase()),
    ),
  );
}

/** The @handle, small, bottom left of the content area. */
export function watermark(look: Look): El | null {
  if (!look.brand.handle) return null;
  return at(look, { left: BOX.left, top: 252 }, text(look, 28, 600, look.brand.handle, { color: look.brand.colors.muted, letterSpacing: 0 }));
}

/** Thin bar along the top that fills over the whole video. */
export function progressBar(look: Look): El {
  return h({ width: look.w, height: 10, backgroundColor: look.accent });
}

// ---- Segments

export function hookLayers(look: Look, hook: string): LayerSpec[] {
  const s = plain(hook);
  return [
    { id: "hook-bar", node: accentBar(look, 700), anim: "slideRight", delay: 0.05 },
    { id: "hook-text", node: at(look, { left: BOX.left, top: 750, width: BOX.width }, text(look, headlineSize(s), 900, s)), anim: "slideUp", delay: 0.12 },
  ];
}

/**
 * What a scene reveals one by one, in order, and whether those labels can be
 * found in the narration. The renderer turns this into cue times.
 */
export function revealPlan(scene: ExplainerScene): { labels: string[]; spoken: boolean } | null {
  switch (scene.type) {
    case "diagram":
      return { labels: scene.nodes ?? [], spoken: true };
    case "list":
      return { labels: scene.items ?? [], spoken: true };
    case "compare": {
      const order: string[] = [];
      const l = scene.leftItems ?? [];
      const r = scene.rightItems ?? [];
      for (let i = 0; i < Math.max(l.length, r.length); i++) {
        if (l[i] !== undefined) order.push(l[i]);
        if (r[i] !== undefined) order.push(r[i]);
      }
      return { labels: order, spoken: true };
    }
    case "code":
      return { labels: (scene.code ?? "").split("\n"), spoken: false };
    default:
      return null;
  }
}

export function sceneLayers(look: Look, scene: ExplainerScene, extras: SceneExtras = {}): LayerSpec[] {
  const id = (k: string) => `s${String(scene.index).padStart(2, "0")}-${k}`;
  const label = (s: string, top: number) =>
    at(look, { left: BOX.left, top }, h({ fontFamily: TEXT_FAMILY, fontSize: 34, fontWeight: 800, letterSpacing: 4, color: look.accent }, s));
  const plan = revealPlan(scene);
  const n = plan?.labels.length ?? 0;
  // Without narration timings (previews), reveal at an even pace.
  const step = Math.min(1.1, Math.max(0.45, (scene.estimateSec - 1.2) / Math.max(1, n)));
  const cue = (i: number) => extras.cues?.[i] ?? 0.25 + i * step;

  switch (scene.type) {
    case "title": {
      const s = plain(scene.text ?? firstSentence(scene.narration));
      return [
        { id: id("bar"), node: accentBar(look, 700), anim: "slideRight", delay: 0 },
        { id: id("text"), node: at(look, { left: BOX.left, top: 750, width: BOX.width }, text(look, headlineSize(s), 800, s)), anim: "slideUp", delay: 0.08 },
      ];
    }
    case "callout": {
      const s = plain(scene.text ?? "");
      const size = s.length <= 18 ? 84 : s.length <= 36 ? 70 : 58;
      return [
        { id: id("label"), node: label("KEY IDEA", 700), anim: "fade", delay: 0 },
        {
          id: id("pill"),
          node: at(
            look,
            { left: BOX.left, top: 780, width: BOX.width },
            h(
              { paddingTop: 44, paddingBottom: 44, paddingLeft: 48, paddingRight: 48, borderRadius: 32, border: `4px solid ${look.accent}`, backgroundColor: look.brand.colors.surface, width: "100%", justifyContent: "center" },
              text(look, size, 800, s, { textAlign: "center" }),
            ),
          ),
          anim: "pop",
          delay: 0.15,
        },
      ];
    }
    case "stat": {
      const v = plain(scene.value ?? "");
      const size = v.length <= 4 ? 300 : v.length <= 7 ? 220 : 160;
      const layers: LayerSpec[] = [
        {
          id: id("value"),
          node: at(look, { left: BOX.left, top: 640, width: BOX.width }, h({ width: "100%", justifyContent: "center" }, text(look, size, 900, v, { color: look.accent, letterSpacing: -4 }))),
          anim: "pop",
          delay: 0.1,
        },
      ];
      if (scene.label) {
        layers.push({
          id: id("label"),
          node: at(look, { left: BOX.left, top: 680 + size * 1.15, width: BOX.width }, h({ width: "100%", justifyContent: "center" }, text(look, 54, 600, plain(scene.label), { color: look.brand.colors.muted, textAlign: "center" }))),
          anim: "slideUp",
          delay: 0.45,
        });
      }
      return layers;
    }
    case "diagram":
      return diagramLayers(look, scene, id, cue);
    case "list":
      return listLayers(look, scene, id, cue);
    case "compare":
      return compareLayers(look, scene, id, cue);
    case "code":
      return codeLayers(look, scene, id, cue, extras.code);
    case "outro":
      return outroLayers(look, id);
  }
}

function outroLayers(look: Look, id: (k: string) => string): LayerSpec[] {
  const name = look.brand.name.toUpperCase();
  const size = name.length <= 18 ? 120 : name.length <= 26 ? 96 : 76;
  return [
    {
      id: id("follow"),
      node: at(look, { left: BOX.left, top: 700, width: BOX.width }, text(look, 64, 600, OUTRO_NARRATION.replace(/\.$/, "").replace(/ tech in 60 seconds$/i, ""), { color: look.brand.colors.muted })),
      anim: "slideUp",
      delay: 0.05,
    },
    {
      id: id("brand"),
      node: at(
        look,
        { left: BOX.left, top: 800, width: BOX.width },
        h({ alignItems: "center", gap: 28 }, look.logo && img(look.logo, 120, 120, { borderRadius: 24, objectFit: "contain" }), text(look, size, 900, name, { color: look.accent, letterSpacing: -2, flexShrink: 1 })),
      ),
      anim: "pop",
      delay: 0.3,
    },
    ...(look.brand.handle ? [{ id: id("handle"), node: at(look, { left: BOX.left, top: 1100 }, text(look, 52, 800, look.brand.handle)), anim: "fade" as const, delay: 0.7 }] : []),
  ];
}

/** Boxes joined by arrows, top to bottom. A dot runs down each arrow as the next box arrives. */
function diagramLayers(look: Look, scene: ExplainerScene, id: (k: string) => string, cue: (i: number) => number): LayerSpec[] {
  const nodes = (scene.nodes ?? []).map(plain);
  const n = nodes.length;
  const nodeH = n <= 3 ? 150 : 128;
  const gap = n <= 3 ? 110 : n === 4 ? 84 : 66;
  const total = n * nodeH + (n - 1) * gap;
  const top0 = BOX.top + Math.max(0, (BOX.bottom - BOX.top - total) / 2 - 20);
  const badge = 60;
  const spine = BOX.left + 32 + badge / 2;
  const layers: LayerSpec[] = [];
  nodes.forEach((s, i) => {
    const y = top0 + i * (nodeH + gap);
    const t = cue(i);
    const last = i === n - 1;
    if (i > 0) {
      const y0 = y - gap;
      layers.push({
        id: id(`arrow${i}`),
        node: at(
          look,
          { left: spine - 15, top: y0 + 6, width: 30, height: gap - 12 },
          h(
            { flexDirection: "column", alignItems: "center", width: 30, height: gap - 12 },
            h({ width: 6, flexGrow: 1, borderRadius: 3, backgroundColor: look.accent, opacity: 0.55 }),
            h({ width: 22, height: 22, marginTop: -16, borderRight: `6px solid ${look.accent}`, borderBottom: `6px solid ${look.accent}`, transform: "rotate(45deg)" }),
          ),
        ),
        anim: "fade",
        delay: Math.max(0, t - 0.4),
      });
      layers.push({
        id: id(`dot${i}`),
        node: at(look, { left: spine - 13, top: y - 30 }, h({ width: 26, height: 26, borderRadius: 13, backgroundColor: look.brand.colors.text, boxShadow: `0 0 18px 6px ${look.accent}` })),
        anim: "drop",
        travel: Math.max(20, gap - 40),
        delay: Math.max(0, t - 0.42),
        life: 0.5,
      });
    }
    layers.push({
      id: id(`node${i}`),
      node: at(
        look,
        { left: BOX.left, top: y, width: BOX.width, height: nodeH },
        h(
          {
            width: "100%",
            height: "100%",
            alignItems: "center",
            gap: 28,
            paddingLeft: 32,
            paddingRight: 36,
            borderRadius: 26,
            backgroundColor: look.brand.colors.surface,
            border: `3px solid ${last ? look.accent : border(look)}`,
          },
          h(
            { width: badge, height: badge, borderRadius: badge / 2, backgroundColor: look.accent, alignItems: "center", justifyContent: "center", flexShrink: 0 },
            text(look, 32, 900, String(i + 1), { color: look.brand.colors.background, letterSpacing: 0 }),
          ),
          text(look, fitSize(s, BOX.width - badge - 100, n <= 3 ? 56 : 50, 34), 800, s, { flexShrink: 1 }),
        ),
      ),
      anim: last ? "pop" : "slideRight",
      delay: t,
    });
  });
  return layers;
}

/** Numbered rows, revealed as the narrator reaches each one. */
function listLayers(look: Look, scene: ExplainerScene, id: (k: string) => string, cue: (i: number) => number): LayerSpec[] {
  const items = (scene.items ?? []).map(plain);
  const width = BOX.width - 64 - 28 - 56;
  const sizes = items.map((s) => fitSize(s, width, 50, 34));
  const heights = items.map((s, i) => (s.length * sizes[i] * 0.56 > width ? 2 : 1) * sizes[i] * 1.18 + 56);
  const gap = 30;
  const total = heights.reduce((a, b) => a + b, 0) + gap * (items.length - 1);
  let y = BOX.top + Math.max(0, (BOX.bottom - BOX.top - total) / 2 - 20);
  return items.map((s, i) => {
    const top = y;
    y += heights[i] + gap;
    return {
      id: id(`item${i}`),
      node: at(
        look,
        { left: BOX.left, top, width: BOX.width },
        h(
          { width: "100%", alignItems: "center", gap: 28, paddingTop: 28, paddingBottom: 28, paddingLeft: 28, paddingRight: 28, borderRadius: 22, backgroundColor: look.brand.colors.surface, borderLeft: `8px solid ${look.accent}` },
          h(
            { width: 64, height: 64, borderRadius: 32, border: `4px solid ${look.accent}`, alignItems: "center", justifyContent: "center", flexShrink: 0 },
            text(look, 32, 900, String(i + 1), { color: look.accent, letterSpacing: 0 }),
          ),
          text(look, sizes[i], 700, s, { flexShrink: 1 }),
        ),
      ),
      anim: "slideRight" as const,
      delay: cue(i),
    };
  });
}

/** Two columns with a VS badge; items arrive left, right, left, right. */
function compareLayers(look: Look, scene: ExplainerScene, id: (k: string) => string, cue: (i: number) => number): LayerSpec[] {
  const colW = (BOX.width - 40) / 2;
  const right = look.brand.colors.emphasis;
  const sides = [
    { title: plain(scene.left ?? ""), items: (scene.leftItems ?? []).map(plain), color: look.accent },
    { title: plain(scene.right ?? ""), items: (scene.rightItems ?? []).map(plain), color: right },
  ];
  const headTop = 420;
  const layers: LayerSpec[] = sides.map((side, k) => ({
    id: id(`head${k}`),
    node: at(
      look,
      { left: BOX.left + k * (colW + 40), top: headTop, width: colW },
      h(
        { width: "100%", justifyContent: "center", paddingTop: 22, paddingBottom: 22, borderRadius: 20, backgroundColor: side.color },
        text(look, fitSize(side.title, colW - 40, 52, 32), 900, side.title || " ", { color: look.brand.colors.background, textAlign: "center" }),
      ),
    ),
    anim: "slideUp" as const,
    delay: 0.05 + k * 0.2,
  }));
  layers.push({
    id: id("vs"),
    node: at(
      look,
      { left: BOX.left + colW - 26, top: headTop + 20 },
      h(
        { width: 92, height: 92, borderRadius: 46, backgroundColor: look.brand.colors.background, border: `4px solid ${look.brand.colors.text}`, alignItems: "center", justifyContent: "center" },
        text(look, 34, 900, "VS", { letterSpacing: 0 }),
      ),
    ),
    anim: "pop",
    delay: 0.45,
  });
  const rows = Math.max(sides[0].items.length, sides[1].items.length);
  const rowH = rows <= 3 ? 190 : 160;
  let order = 0;
  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < 2; k++) {
      const s = sides[k].items[r];
      if (s === undefined) continue;
      layers.push({
        id: id(`c${k}-${r}`),
        node: at(
          look,
          { left: BOX.left + k * (colW + 40), top: headTop + 150 + r * rowH, width: colW, height: rowH - 26 },
          h(
            { width: "100%", height: "100%", alignItems: "center", paddingLeft: 26, paddingRight: 22, borderRadius: 20, backgroundColor: look.brand.colors.surface, borderLeft: `7px solid ${sides[k].color}` },
            text(look, fitSize(s, colW - 60, 42, 28), 700, s, { flexShrink: 1 }),
          ),
        ),
        anim: "slideUp",
        delay: cue(order++),
      });
    }
  }
  return layers;
}

/** An editor window; lines appear one by one, coloured when tokens are given. */
function codeLayers(look: Look, scene: ExplainerScene, id: (k: string) => string, cue: (i: number) => number, tokens?: CodeToken[][]): LayerSpec[] {
  const raw = (scene.code ?? "").replace(/\t/g, "  ").split("\n");
  const lines = tokens ?? raw.map((l) => [{ text: l, color: look.brand.colors.text }]);
  const longest = Math.max(1, ...raw.map((l) => l.length));
  const innerW = BOX.width - 64;
  const head = 70;
  // JetBrains Mono: 0.6 em per character. Short code is drawn large; long code still fits the box.
  const byWidth = innerW / (longest * 0.6);
  const byLines = (BOX.bottom - BOX.top - head - 90) / (lines.length * 1.5);
  const size = Math.max(24, Math.min(52, Math.floor(Math.min(byWidth, byLines))));
  const lineH = Math.round(size * 1.5);
  const panelH = head + 36 + lines.length * lineH + 32;
  const top = BOX.top + Math.max(0, (BOX.bottom - BOX.top - panelH) / 2 - 20);
  const dot = (c: string) => h({ width: 18, height: 18, borderRadius: 9, backgroundColor: c });
  const layers: LayerSpec[] = [
    {
      id: id("panel"),
      node: at(
        look,
        { left: BOX.left, top, width: BOX.width, height: panelH },
        h(
          { width: "100%", height: "100%", flexDirection: "column", borderRadius: 26, backgroundColor: "#0D1117", border: `3px solid ${border(look)}` },
          h(
            { height: head, alignItems: "center", gap: 12, paddingLeft: 28, paddingRight: 28, borderBottom: `2px solid ${border(look)}` },
            dot("#FF5F57"),
            dot("#FEBC2E"),
            dot("#28C840"),
            h({ marginLeft: "auto", fontFamily: CODE_FAMILY, fontSize: 26, fontWeight: 700, color: look.accent, letterSpacing: 2 }, (scene.lang ?? "code").toUpperCase()),
          ),
        ),
      ),
      anim: "fade",
      delay: 0,
    },
  ];
  lines.forEach((line, i) => {
    if (!line.some((t) => t.text.trim())) return;
    layers.push({
      id: id(`line${i}`),
      node: at(
        look,
        { left: BOX.left + 32, top: top + head + 36 + i * lineH, width: innerW },
        h(
          { fontFamily: CODE_FAMILY, fontSize: size, fontWeight: 400, lineHeight: 1.2, whiteSpace: "pre" },
          ...line.map((t) => h({ color: t.color }, t.text.replace(/ /g, " "))),
        ),
      ),
      anim: "fade",
      delay: Math.max(0.15, cue(i)),
    });
  });
  return layers;
}

/** Every layer of a segment drawn at once, for still previews (the video animates them). */
export function composeFrame(look: Look, pillar: Pillar | null, layers: El[]): El {
  return h(
    { width: look.w, height: look.h, position: "relative", overflow: "hidden" },
    h({ position: "absolute", left: 0, top: 0 }, background(look)),
    h({ position: "absolute", left: 0, top: 0 }, chrome(look, pillar)),
    ...[watermark(look), ...layers].filter((l): l is El => l !== null).map((l) => h({ position: "absolute", left: 0, top: 0 }, l)),
  );
}
