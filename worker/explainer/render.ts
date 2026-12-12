import { existsSync } from "node:fs";
import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { explainerTimeline, type Segment } from "../../src/shared/explainer/timeline.ts";
import type { Brand } from "../../src/shared/explainer/brand.ts";
import type { ExplainerScene, Pillar } from "../../src/shared/explainer/types.ts";
import { highlightCode } from "../../src/shared/explainer/highlight.ts";
import { captionWords, cueTimes, groupCaptions, proportionalWords, writtenWords, CAPTION_GROUPS, type CaptionGroup, type WordTime } from "../../src/shared/explainer/words.ts";
import type { SceneTime } from "../../src/shared/status.ts";
import { probeDuration, runFfmpeg } from "../lib/ffmpeg.ts";
import { renderLayer, renderPop, toPng, POP_FRAMES, type Placed } from "./raster.ts";
import {
  background,
  chrome,
  FRAME,
  GRID,
  hookLayers,
  progressBar,
  revealPlan,
  sceneLayers,
  watermark,
  type Anim,
  type LayerSpec,
  type Look,
} from "../../src/shared/explainer/templates.ts";
import { buildWordAss } from "./captions.ts";
import { CAPTION_FONT, writeCaptionFonts } from "./fonts.ts";
import type { Timings } from "./narrate.ts";

/** One piece of an explainer video: the hook card or a scene, with its narration clip. */
export interface CutSegment {
  kind: "hook" | "scene";
  /** Hook card text. */
  text?: string;
  scene?: ExplainerScene;
  /** Narration clip key (audio/{key}.mp3 and an entry in timings), or null when silent. */
  audio: string | null;
}

/** Captions: bottom edge at 1490 px, above the bottom ~22% the apps cover with buttons and text. */
const CAPTION = { fontSize: 74, marginBottom: 430, marginSide: 110 };
const FPS = 30;
const FADE_IN = 0.3;
const POP_FADE_IN = 0.12;
const FADE_OUT = 0.25;
const SLIDE_SEC = 0.45;
const DROP_SEC = 0.42;
const SLIDE_UP_PX = 70;
const SLIDE_RIGHT_PX = 160;
/** Background drift, pixels per second (one grid cell loops seamlessly). */
const DRIFT = 24;

export interface ExplainerRenderOptions {
  /** Working folder: audio/ inside it, output written to outRel. */
  jobDir: string;
  segments: CutSegment[];
  pillar: Pillar | null;
  brand: Brand;
  timings: Timings | null;
  /** Output path inside jobDir, e.g. "output/full-9x16.mp4". */
  outRel: string;
  /** Logo as a data: URL. */
  logo?: string | null;
  /** Music file path inside jobDir. */
  music?: string | null;
  crf?: number;
  preset?: string;
  onProgress?: (fraction: number) => void;
  onLog?: (message: string) => void;
}

export interface ExplainerRenderResult {
  outputPath: string;
  bytes: number;
  durationSec: number;
  renderSec: number;
  /** Seconds spent drawing layers (Satori + sharp) and encoding (FFmpeg). */
  drawSec: number;
  encodeSec: number;
  layerCount: number;
  warnings: string[];
  sceneTimes: SceneTime[];
}

const f3 = (n: number) => n.toFixed(3);

/**
 * Move the finished file into place. On Windows this fails while another program
 * (a video player, an editor preview) has the old video open: retry briefly, then say so.
 */
async function replaceFile(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if ((code !== "EPERM" && code !== "EBUSY") || attempt >= 5) {
        if (code === "EPERM" || code === "EBUSY") {
          throw new Error(`Can't replace ${to}: another program has it open. Close the video and run again. The new render is saved as ${from}.`);
        }
        throw err;
      }
      await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }
}

/** Overlay position expressions for a layer's entrance, in output time t. */
export function motionExpr(anim: Anim, x: number, y: number, start: number, travel = 0): { x: string; y: string; perFrame: boolean } {
  // Remaining distance follows (1-p)^3: fast at first, easing to a stop.
  const rest = (sec: number) => `pow(1-min(max((t-${f3(start)})/${sec},0),1),3)`;
  if (anim === "slideUp") return { x: String(x), y: `${y}+${SLIDE_UP_PX}*${rest(SLIDE_SEC)}`, perFrame: true };
  if (anim === "slideRight") return { x: `${x}-${SLIDE_RIGHT_PX}*${rest(SLIDE_SEC)}`, y: String(y), perFrame: true };
  if (anim === "drop") return { x: String(x), y: `${y}-${Math.round(travel)}*${rest(DROP_SEC)}`, perFrame: true };
  return { x: String(x), y: String(y), perFrame: false };
}

interface PreparedLayer {
  spec: LayerSpec;
  place: Placed;
  /** Image sequence (pop) or still. */
  input: { kind: "still"; file: string } | { kind: "seq"; pattern: string };
  start: number;
  end: number;
}

/** Words of a clip in its own clock; estimated from its length when no timings were kept. */
async function clipWords(jobDir: string, key: string, written: string, timings: Timings | null): Promise<{ sec: number; words: WordTime[] }> {
  const t = timings?.[key];
  if (t) return { sec: t.durationSec, words: t.words };
  const sec = await probeDuration(path.join(jobDir, "audio", `${key}.mp3`));
  return { sec, words: proportionalWords(writtenWords(written), sec) };
}

export async function renderExplainer(opts: ExplainerRenderOptions): Promise<ExplainerRenderResult> {
  const started = Date.now();
  const log = opts.onLog ?? (() => {});
  const warnings: string[] = [];
  const jobDir = path.resolve(opts.jobDir);
  const abs = (rel: string) => path.join(jobDir, rel);
  const brand = opts.brand;
  const look: Look = { w: FRAME.w, h: FRAME.h, brand, accent: brand.accents[opts.pillar ?? "how-it-works"], logo: opts.logo ?? null };

  // ---- Narration -> timeline
  const audioRel = (key: string) => `audio/${key}.mp3`;
  const missing = opts.segments.filter((s) => s.audio && !existsSync(abs(audioRel(s.audio)))).map((s) => audioRel(s.audio!));
  if (missing.length) throw new Error(`Missing narration files:\n  ${missing.join("\n  ")}`);
  const narration = await Promise.all(
    opts.segments.map((s) => (s.audio ? clipWords(jobDir, s.audio, s.kind === "hook" ? s.text ?? "" : s.scene!.narration, opts.timings) : null)),
  );
  const hookSeg = opts.segments[0]?.kind === "hook" ? opts.segments[0] : null;
  const sceneSegs = opts.segments.filter((s) => s.kind === "scene");
  const timeline = explainerTimeline(
    sceneSegs.map((s) => s.scene!),
    {
      // A silent hook card still shows for its minimum time.
      hook: hookSeg ? (narration[0]?.sec ?? 0.001) : null,
      scenes: opts.segments.map((s, i) => (s.kind === "scene" ? (narration[i]?.sec ?? null) : undefined)).filter((x): x is number | null => x !== undefined),
    },
    FPS,
  );
  const segs: { seg: Segment; cut: CutSegment; words: WordTime[] | null }[] = timeline.segments.map((seg, i) => ({
    seg,
    cut: opts.segments[i],
    words: narration[i]?.words ?? null,
  }));
  const total = timeline.totalSec;
  log(`Video length ${total.toFixed(1)} s: ${segs.length} segments.`);

  const work = abs(`.render-${path.basename(opts.outRel, ".mp4")}`);
  const workRel = path.relative(jobDir, work).replace(/\\/g, "/");
  const partRel = opts.outRel.replace(/\.mp4$/, ".part.mp4");
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true });
  await mkdir(path.dirname(abs(opts.outRel)), { recursive: true });

  try {
    // ---- Draw layers
    const drawStart = Date.now();
    await writeFile(path.join(work, "bg.png"), await toPng(background(look), look.w, look.h + GRID));
    const mark = watermark(look);
    await writeFile(path.join(work, "chrome.png"), await toPng(chromeWith(look, opts.pillar, mark), look.w, look.h));
    await sharp(await toPng(progressBar(look), look.w, 10)).toFile(path.join(work, "progress.png"));

    const specs: { spec: LayerSpec; seg: Segment }[] = [];
    for (const { seg, cut, words } of segs) {
      if (cut.kind === "hook") {
        for (const spec of hookLayers(look, cut.text ?? "")) specs.push({ spec, seg });
        continue;
      }
      const scene = cut.scene!;
      const plan = revealPlan(scene);
      let cues: number[] | undefined;
      if (plan && plan.labels.length) {
        const offset = (seg.audioStart ?? seg.start) - seg.start;
        const span = { start: 0, end: Math.max(0.5, (seg.audioSec || seg.duration) * (plan.spoken ? 1 : 0.8)) };
        cues = cueTimes(plan.labels, plan.spoken ? words : null, span).map((t) => Math.min(seg.duration - 0.6, t + offset));
      }
      const code = scene.type === "code" ? await highlightCode(scene.code ?? "", scene.lang ?? "text", brand.colors.text) : undefined;
      for (const spec of sceneLayers(look, scene, { cues, code })) specs.push({ spec, seg });
    }
    const prepared: PreparedLayer[] = [];
    for (const { spec, seg } of specs) {
      const placed = await renderLayer(spec.node, FRAME, path.join(work, `${spec.id}.png`));
      if (!placed) continue;
      const start = seg.start + spec.delay;
      const end = Math.min(seg.start + seg.duration, spec.life ? start + spec.life : Infinity);
      if (end - start < 0.2) continue;
      if (spec.anim === "pop") {
        const pop = await renderPop(placed, work, spec.id);
        prepared.push({ spec, place: pop.place, input: { kind: "seq", pattern: pop.pattern }, start, end });
      } else {
        prepared.push({ spec, place: placed, input: { kind: "still", file: placed.file }, start, end });
      }
    }
    const drawSec = (Date.now() - drawStart) / 1000;
    log(`Drew ${prepared.length} layers in ${drawSec.toFixed(1)} s.`);

    // ---- Word-by-word captions
    const groups: CaptionGroup[] = [];
    for (const { seg, words } of segs) {
      if (seg.audioStart === null || !words?.length) continue;
      for (const g of groupCaptions(captionWords(words), CAPTION_GROUPS)) {
        const shift = (t: number) => t + seg.audioStart!;
        groups.push({
          ...g,
          start: shift(g.start),
          end: Math.min(shift(g.end), seg.start + seg.duration),
          words: g.words.map((w) => ({ ...w, start: shift(w.start), end: shift(w.end) })),
        });
      }
    }
    await writeCaptionFonts(path.join(work, "fonts"));
    await writeFile(
      path.join(work, "captions.ass"),
      buildWordAss(groups, {
        width: look.w,
        height: look.h,
        font: CAPTION_FONT,
        ...CAPTION,
        text: brand.colors.text,
        active: look.accent,
        emphasis: brand.colors.emphasis,
      }),
    );

    // ---- FFmpeg inputs: background, chrome, progress, layers, narration, music
    const rel = (file: string) => path.relative(jobDir, file).replace(/\\/g, "/");
    const T = f3(total);
    const args: string[] = [
      "-loop", "1", "-framerate", String(FPS), "-t", T, "-i", `${workRel}/bg.png`,
      "-loop", "1", "-framerate", String(FPS), "-t", T, "-i", `${workRel}/chrome.png`,
      "-loop", "1", "-framerate", String(FPS), "-t", T, "-i", `${workRel}/progress.png`,
    ];
    for (const l of prepared) {
      if (l.input.kind === "still") args.push("-loop", "1", "-framerate", String(FPS), "-t", f3(l.end - l.start), "-i", rel(l.input.file));
      else args.push("-framerate", String(FPS), "-start_number", "0", "-i", `${workRel}/${l.input.pattern}`);
    }
    const firstAudio = 3 + prepared.length;
    const audio = segs.filter((s) => s.seg.audioStart !== null && s.cut.audio).map((s) => ({ file: audioRel(s.cut.audio!), start: s.seg.audioStart! }));
    for (const a of audio) args.push("-i", a.file);
    const music = opts.music && existsSync(abs(opts.music)) ? opts.music : null;
    if (opts.music && !music) warnings.push("The background music file was missing, so the video has narration only.");
    if (music) args.push("-stream_loop", "-1", "-i", music.replace(/\\/g, "/"));

    const g: string[] = [];
    g.push(`[0:v]crop=${look.w}:${look.h}:0:'mod(t*${DRIFT},${GRID})',setsar=1,format=yuv420p[b0]`);
    g.push(`[b0][1:v]overlay=0:0:format=auto[b1]`);
    g.push(`[b1][2:v]overlay=x='-${look.w}+${look.w}*t/${T}':y=0:eval=frame:format=auto[b2]`);
    let prev = "b2";
    prepared.forEach((l, k) => {
      const i = 3 + k;
      const dur = l.end - l.start;
      const isPop = l.input.kind === "seq";
      const fadeIn = isPop ? POP_FADE_IN : l.spec.anim === "drop" ? 0.12 : FADE_IN;
      const fadeOut = Math.min(FADE_OUT, dur / 3);
      const chain = [
        "format=rgba",
        ...(isPop ? [`tpad=stop_mode=clone:stop_duration=${f3(Math.max(0, dur - POP_FRAMES / FPS))}`] : []),
        `fade=t=in:st=0:d=${fadeIn}:alpha=1`,
        `fade=t=out:st=${f3(Math.max(0, dur - fadeOut))}:d=${f3(fadeOut)}:alpha=1`,
        `setpts=PTS-STARTPTS+${f3(l.start)}/TB`,
      ];
      g.push(`[${i}:v]${chain.join(",")}[e${k}]`);
      const m = motionExpr(l.spec.anim, l.place.x, l.place.y, l.start, l.spec.travel);
      const next = `v${k}`;
      g.push(
        `[${prev}][e${k}]overlay=x='${m.x}':y='${m.y}':eval=${m.perFrame ? "frame" : "init"}:eof_action=pass:format=auto` +
          `:enable='between(t,${f3(l.start)},${f3(l.end)})'[${next}]`,
      );
      prev = next;
    });
    g.push(`[${prev}]subtitles=filename=${workRel}/captions.ass:fontsdir=${workRel}/fonts[vout]`);

    const fmt = "aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo";
    audio.forEach((a, k) => g.push(`[${firstAudio + k}:a]${fmt},adelay=delays=${Math.round(a.start * 1000)}:all=1[a${k}]`));
    if (audio.length) {
      g.push(`${audio.map((_, k) => `[a${k}]`).join("")}amix=inputs=${audio.length}:normalize=0:dropout_transition=0,apad,atrim=end=${T}[narr]`);
    } else {
      g.push(`anullsrc=r=48000:cl=stereo,atrim=end=${T}[narr]`);
    }
    if (music) {
      // Music sits under the voice and dips further while the narrator speaks (narration as the key).
      const fadeOutAt = Math.max(0, total - 1.5);
      g.push(`[${firstAudio + audio.length}:a]${fmt},atrim=end=${T},asetpts=N/SR/TB,volume=${brand.music.volumeDb}dB,afade=t=in:d=0.6,afade=t=out:st=${f3(fadeOutAt)}:d=1.5[mus]`);
      g.push(`[narr]asplit=2[nkey][nmix]`);
      g.push(`[mus][nkey]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=450:makeup=1[duck]`);
      g.push(`[nmix][duck]amix=inputs=2:normalize=0:duration=first[mixed]`);
    } else {
      g.push(`[narr]anull[mixed]`);
    }
    g.push(`[mixed]loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[aout]`);
    await writeFile(path.join(work, "graph.txt"), g.join(";\n"));

    args.push(
      "-filter_complex_script", `${workRel}/graph.txt`,
      "-map", "[vout]", "-map", "[aout]",
      "-c:v", "libx264", "-preset", opts.preset ?? "veryfast", "-crf", String(opts.crf ?? 20),
      "-pix_fmt", "yuv420p", "-r", String(FPS), "-g", String(FPS * 2),
      "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
      "-movflags", "+faststart",
      "-t", T,
      "-progress", "pipe:1", "-nostats",
      "-y", partRel,
    );

    log(`Encoding ${look.w}x${look.h}...`);
    const encodeStart = Date.now();
    await runFfmpeg(args, { cwd: jobDir, onProgress: (sec) => opts.onProgress?.(Math.min(1, sec / total)) });
    const encodeSec = (Date.now() - encodeStart) / 1000;
    await replaceFile(abs(partRel), abs(opts.outRel));
    const { size } = await stat(abs(opts.outRel));
    return {
      outputPath: abs(opts.outRel),
      bytes: size,
      durationSec: total,
      renderSec: (Date.now() - started) / 1000,
      drawSec,
      encodeSec,
      layerCount: prepared.length,
      warnings,
      sceneTimes: segs
        .filter((s) => s.seg.kind === "scene")
        .map((s) => ({ index: s.seg.scene!, start: s.seg.start, sec: s.seg.duration })),
    };
  } catch (err) {
    // Keep a finished render that only failed to move into place; anything else is incomplete.
    if (!(err instanceof Error && err.message.startsWith("Can't replace"))) await rm(abs(partRel), { force: true });
    throw err;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** Brand line plus the @handle, drawn as one still layer. */
function chromeWith(look: Look, pillar: Pillar | null, mark: ReturnType<typeof watermark>) {
  const base = chrome(look, pillar);
  if (!mark) return base;
  return { type: "div", props: { style: { display: "flex", position: "relative", width: look.w, height: look.h }, children: [wrap(base), wrap(mark)] } };
}
const wrap = (el: ReturnType<typeof chrome>) => ({ type: "div", props: { style: { display: "flex", position: "absolute", left: 0, top: 0 }, children: el } });

/**
 * The 1:1 version, cut from the finished 9:16 video: the content band (brand line
 * to captions) scaled to fit, over a blurred copy of itself. One cheap extra encode
 * instead of a second layout of every template.
 */
export async function squareFrom(jobDir: string, fromRel: string, outRel: string, opts: { crf?: number; preset?: string; durationSec: number; onProgress?: (f: number) => void } ): Promise<{ outputPath: string; bytes: number }> {
  const abs = (rel: string) => path.join(jobDir, rel);
  const partRel = outRel.replace(/\.mp4$/, ".part.mp4");
  await mkdir(path.dirname(abs(outRel)), { recursive: true });
  // Rows 170..1510 hold the brand line, the content and the captions.
  const band = "crop=1080:1340:0:170";
  try {
    await runFfmpeg(
      [
        "-i", fromRel,
        "-filter_complex",
        `[0:v]${band},split[a][b];` +
          `[a]scale=1080:1080:force_original_aspect_ratio=increase,crop=1080:1080,boxblur=24:2,eq=brightness=-0.12[bg];` +
          `[b]scale=-2:1080[fg];[bg][fg]overlay=(W-w)/2:0,setsar=1[v]`,
        "-map", "[v]", "-map", "0:a",
        "-c:v", "libx264", "-preset", opts.preset ?? "veryfast", "-crf", String(opts.crf ?? 20),
        "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart",
        "-progress", "pipe:1", "-nostats",
        "-y", partRel,
      ],
      { cwd: jobDir, onProgress: (sec) => opts.onProgress?.(Math.min(1, sec / opts.durationSec)) },
    );
    await replaceFile(abs(partRel), abs(outRel));
  } catch (err) {
    await rm(abs(partRel), { force: true });
    throw err;
  }
  const { size } = await stat(abs(outRel));
  return { outputPath: abs(outRel), bytes: size };
}
