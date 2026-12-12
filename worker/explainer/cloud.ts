import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { keys } from "../../src/server/jobs.ts";
import { parseExplainer, HOOK_CARD_MIN_SEC } from "../../src/shared/explainer/parse.ts";
import { mergeBrand, type Brand } from "../../src/shared/explainer/brand.ts";
import { explainerClips, splitAfterHook } from "../../src/shared/explainer/snippets.ts";
import { runFfmpeg } from "../lib/ffmpeg.ts";
import { HOOK_LEAD_SEC, HOOK_TAIL_SEC } from "../../src/shared/explainer/timeline.ts";
import type { ExplainerScene, ParsedExplainer } from "../../src/shared/explainer/types.ts";
import { outputName, SNIPPETS_DIR, type JobFile, type Snippet } from "../../src/shared/job.ts";
import type { JobStage, JobStatus, OutputInfo, SceneTime } from "../../src/shared/status.ts";
import type { ObjectStore } from "../../src/server/storage/types.ts";
import { defaultProviders } from "../tts/index.ts";
import { narrate, writeTimings, type NarrationLine, type Timings } from "./narrate.ts";
import { renderExplainer, squareFrom, type CutSegment } from "./render.ts";

export interface StatusSink {
  stage(stage: JobStage, message: string): Promise<void>;
  progress(progress: number, message?: string): void;
  set(patch: Partial<JobStatus>): void;
  done(outputs: OutputInfo[], warnings: string[]): Promise<void>;
}

export const EXPLAINER_STAGES: JobStage[] = ["voices", "render"];

const pad2 = (n: number) => String(n).padStart(2, "0");
export const HOOK_KEY = "hook";
export const sceneKey = (n: number) => `scene-${pad2(n)}`;
export const clipHookKey = (n: number) => `clip-${pad2(n)}-hook`;
export const clipHeadKey = (n: number) => `clip-${pad2(n)}-head`;
export const clipRestKey = (n: number) => `clip-${pad2(n)}-rest`;

const spoken = (s: string) => s.replace(/\*/g, "").trim() !== "";

/** The scenes that start a snippet. Which scenes are marked doesn't depend on lengths. */
const clipStarts = (parsed: ParsedExplainer) =>
  explainerClips(parsed.scenes, (s) => s.estimateSec, 5).clips.map((c) => ({ ...c, scene: parsed.scenes.find((s) => s.index === c.from)! }));

/**
 * Every clip this explainer needs voiced: hook, scenes (the outro's fixed line included) and
 * snippet hooks written as clipHook. A snippet without one opens on its scene's first sentence,
 * cut from the scene's own clip (see prepareClipAudio), so it costs no extra voice.
 */
export function narrationLines(parsed: ParsedExplainer, brand: Brand): NarrationLine[] {
  const lines: NarrationLine[] = [];
  if (parsed.hook && brand.readHook) lines.push({ key: HOOK_KEY, written: parsed.hook });
  for (const s of parsed.scenes) if (spoken(s.narration)) lines.push({ key: sceneKey(s.index), written: s.narration });
  if (brand.snippets) {
    for (const c of clipStarts(parsed)) if (c.scene.clipHook) lines.push({ key: clipHookKey(c.from), written: c.hook });
  }
  return lines;
}

/** Audio keys for a snippet's hook card and its first scene (null: the scene's own clip). */
export interface ClipAudio {
  hook: string;
  first: string | null;
}

async function cutClip(src: string, dest: string, range: { from?: number; to?: number }): Promise<void> {
  await runFfmpeg([
    "-y", "-i", src,
    ...(range.from !== undefined ? ["-ss", range.from.toFixed(3)] : []),
    ...(range.to !== undefined ? ["-to", range.to.toFixed(3)] : []),
    "-c:a", "libmp3lame", "-b:a", "64k", "-ac", "1", "-ar", "24000", dest,
  ]);
}

/**
 * Hook audio for each snippet. With a clipHook it is that line, voiced. Without one the hook is
 * the scene's first sentence: the scene clip is cut after it, the hook card plays the first part
 * and the scene the rest, so the sentence is heard once. When the clip can't be cut (one sentence,
 * or estimated timings) the hook is returned in `toVoice` and voiced on its own as before.
 * Adds the cut clips to `timings`.
 */
export async function prepareClipAudio(
  parsed: ParsedExplainer,
  timings: Timings,
  audioDir: string,
): Promise<{ audio: Map<number, ClipAudio>; toVoice: NarrationLine[] }> {
  const audio = new Map<number, ClipAudio>();
  const toVoice: NarrationLine[] = [];
  for (const c of clipStarts(parsed)) {
    if (c.scene.clipHook) {
      audio.set(c.from, { hook: clipHookKey(c.from), first: null });
      continue;
    }
    const t = timings[sceneKey(c.from)];
    const split = t && !t.estimated ? splitAfterHook(t.words, c.hook) : null;
    if (!split || split.restStart >= t.durationSec) {
      toVoice.push({ key: clipHookKey(c.from), written: c.hook });
      audio.set(c.from, { hook: clipHookKey(c.from), first: null });
      continue;
    }
    const src = path.join(audioDir, `${sceneKey(c.from)}.mp3`);
    await cutClip(src, path.join(audioDir, `${clipHeadKey(c.from)}.mp3`), { to: split.headEnd });
    await cutClip(src, path.join(audioDir, `${clipRestKey(c.from)}.mp3`), { from: split.restStart });
    timings[clipHeadKey(c.from)] = { durationSec: split.headEnd, words: split.head, estimated: false };
    timings[clipRestKey(c.from)] = { durationSec: t.durationSec - split.restStart, words: split.rest, estimated: false };
    audio.set(c.from, { hook: clipHeadKey(c.from), first: clipRestKey(c.from) });
  }
  return { audio, toVoice };
}

const sceneCut = (s: ExplainerScene): CutSegment => ({ kind: "scene", scene: s, audio: spoken(s.narration) ? sceneKey(s.index) : null });

/** Full video: hook card (when there is a hook), then every scene. */
export function fullCut(parsed: ParsedExplainer, brand: Brand): CutSegment[] {
  return [
    ...(parsed.hook ? [{ kind: "hook" as const, text: parsed.hook, audio: brand.readHook ? HOOK_KEY : null }] : []),
    ...parsed.scenes.map(sceneCut),
  ];
}

/** Snippet: its own hook card, the scenes, then the brand outro. */
export function clipCut(parsed: ParsedExplainer, from: number, to: number, hook: string, audio?: ClipAudio): CutSegment[] {
  const outro = parsed.scenes.find((s) => s.type === "outro");
  return [
    { kind: "hook", text: hook, audio: audio?.hook ?? clipHookKey(from) },
    ...parsed.scenes
      .filter((s) => s.index >= from && s.index <= to && s.type !== "outro")
      .map((s) => (s.index === from && audio?.first ? { ...sceneCut(s), audio: audio.first } : sceneCut(s))),
    ...(outro ? [sceneCut(outro)] : []),
  ];
}

/** Logo from storage as a PNG data: URL (Satori can't fetch). */
async function loadLogo(store: ObjectStore, key: string, work: string): Promise<string | null> {
  const file = path.join(work, "brand", path.basename(key));
  try {
    await store.getToFile(key, file);
    const png = await sharp(await readFile(file)).resize(256, 256, { fit: "inside" }).png().toBuffer();
    return `data:image/png;base64,${png.toString("base64")}`;
  } catch {
    return null;
  }
}

/** One cloud run for an explainer: narration (cached), the 9:16 video, the 1:1 version and the snippets. */
export async function runExplainer(ctx: {
  store: ObjectStore;
  jobId: string;
  job: JobFile;
  work: string;
  mode: string;
  status: StatusSink;
  lap: (label: string) => void;
}): Promise<void> {
  const { store, jobId, job, work, status, lap } = ctx;
  if (ctx.mode !== "full") throw new Error("Explainer snippets are made with the full video; press Generate.");
  const prefix = keys.jobDir(jobId);
  const parsed = parseExplainer(job.script);
  if (!parsed.ok) {
    const first = parsed.issues.find((i) => i.severity === "error")!;
    throw new Error(`Fix the script first: ${first.line ? `line ${first.line}: ` : ""}${first.message}`);
  }
  const brand = mergeBrand(job.brand);
  const warnings: string[] = [];

  status.set({ stages: EXPLAINER_STAGES });
  await status.stage("voices", "Voicing the narration");

  // Brand assets snapshotted at Generate.
  const logo = brand.logo ? await loadLogo(store, brand.logo, work) : null;
  if (brand.logo && !logo) warnings.push("The logo couldn't be loaded, so the video has none. Upload it again on the settings page.");
  let music: string | null = null;
  if (brand.music.file) {
    music = `music/${path.basename(brand.music.file)}`;
    try {
      await store.getToFile(brand.music.file, path.join(work, music));
    } catch {
      warnings.push("The background music couldn't be downloaded, so the video has narration only.");
      music = null;
    }
  }

  const audioDir = path.join(work, "audio");
  const narration = await narrate({
    lines: narrationLines(parsed, brand),
    voice: brand.voice,
    pronunciations: brand.pronunciations,
    providers: defaultProviders(),
    cache: store,
    dir: audioDir,
    onLog: (m) => console.log(`  ${m}`),
    onProgress: (done, total, message) => status.progress(done / Math.max(1, total), message),
  });
  warnings.push(...narration.warnings);
  await writeTimings(audioDir, narration.clips);
  const timings: Timings = Object.fromEntries(
    Object.entries(narration.clips).map(([k, c]) => [k, { durationSec: c.durationSec, words: c.words, estimated: c.estimated }]),
  );
  lap(`narration: ${narration.synthesized} new, ${narration.reused} from cache (${narration.provider}, ${narration.chars} characters)`);

  // Snippet hooks: cut from the scene's own narration where possible, voiced otherwise.
  let clipAudio = new Map<number, ClipAudio>();
  if (brand.snippets) {
    const prepared = await prepareClipAudio(parsed, timings, audioDir);
    clipAudio = prepared.audio;
    if (prepared.toVoice.length) {
      const extra = await narrate({
        lines: prepared.toVoice,
        voice: brand.voice,
        pronunciations: brand.pronunciations,
        providers: defaultProviders(),
        cache: store,
        dir: audioDir,
        onLog: (m) => console.log(`  ${m}`),
      });
      warnings.push(...extra.warnings);
      for (const [k, c] of Object.entries(extra.clips)) timings[k] = { durationSec: c.durationSec, words: c.words, estimated: c.estimated };
    }
  }

  await status.stage("render", "Drawing and encoding the video");
  // Rough share of the render stage per output, for an even progress bar.
  const plannedClips = brand.snippets ? explainerClips(parsed.scenes, (s) => s.estimateSec, 5).clips.length : 0;
  const weights = { full: 1, square: brand.square ? 0.4 : 0, clips: plannedClips * 0.4 };
  const totalWeight = weights.full + weights.square + weights.clips;
  let doneWeight = 0;
  const progress = (w: number, message: string) => (f: number) => status.progress((doneWeight + w * f) / totalWeight, message);

  const outputs: OutputInfo[] = [];
  const upload = async (file: string, local: string) => {
    await store.putFile(`${prefix}${file}`, local, "video/mp4");
    await rm(local, { force: true });
  };

  // Full 9:16
  const fullFile = outputName("9x16");
  const full = await renderExplainer({
    jobDir: work,
    segments: fullCut(parsed, brand),
    pillar: parsed.pillar,
    brand,
    timings,
    outRel: fullFile,
    logo,
    music,
    onLog: (m) => console.log(`  ${m}`),
    onProgress: progress(weights.full, "Encoding the video"),
  });
  doneWeight += weights.full;
  warnings.push(...full.warnings);
  outputs.push({ file: fullFile, format: "9x16", bytes: full.bytes, durationSec: full.durationSec, renderSec: full.renderSec });
  lap(`rendered 9x16: ${(full.bytes / 1e6).toFixed(1)} MB; drawing ${full.drawSec.toFixed(1)} s, encoding ${full.encodeSec.toFixed(1)} s`);

  // 1:1, cut from the 9:16 before it is uploaded (and deleted locally)
  if (brand.square) {
    const t0 = Date.now();
    const squareFile = outputName("1x1");
    const sq = await squareFrom(work, fullFile, squareFile, { durationSec: full.durationSec, onProgress: progress(weights.square, "Making the 1:1 version") });
    doneWeight += weights.square;
    await upload(squareFile, sq.outputPath);
    outputs.push({ file: squareFile, format: "1x1", bytes: sq.bytes, durationSec: full.durationSec, renderSec: (Date.now() - t0) / 1000 });
    lap(`rendered 1x1: ${(sq.bytes / 1e6).toFixed(1)} MB`);
  }
  await upload(fullFile, full.outputPath);

  // Snippets, sized from the real scene lengths
  const wanted = new Set<string>();
  if (brand.snippets) {
    const sec = (s: ExplainerScene) => full.sceneTimes.find((t: SceneTime) => t.index === s.index)?.sec ?? s.estimateSec;
    const outroSec = parsed.scenes.filter((s) => s.type === "outro").reduce((n, s) => n + sec(s), 0);
    const clipHookSec = (from: number) => timings[clipAudio.get(from)?.hook ?? clipHookKey(from)]?.durationSec ?? 2;
    const { clips, warnings: clipWarnings } = explainerClips(parsed.scenes, sec, HOOK_LEAD_SEC + 2.2 + HOOK_TAIL_SEC + outroSec);
    warnings.push(...clipWarnings);
    for (const clip of clips) {
      const snippet: Snippet = { id: `clip${pad2(clip.from)}`, name: clip.hook.slice(0, 60) || `Scene ${clip.from}`, from: clip.from, to: clip.to };
      const file = outputName("9x16", snippet);
      wanted.add(`${prefix}${file}`);
      const w = weights.clips / Math.max(1, clips.length);
      const r = await renderExplainer({
        jobDir: work,
        segments: clipCut(parsed, clip.from, clip.to, clip.hook, clipAudio.get(clip.from)),
        pillar: parsed.pillar,
        brand,
        timings,
        outRel: file,
        logo,
        music,
        onProgress: progress(w, `Rendering snippet ${outputs.filter((o) => o.snippet).length + 1} of ${clips.length}`),
      });
      doneWeight += w;
      await upload(file, r.outputPath);
      outputs.push({ file, format: "9x16", bytes: r.bytes, durationSec: r.durationSec, renderSec: r.renderSec, snippet });
      lap(`rendered snippet scenes ${clip.from}-${clip.to}: ${r.durationSec.toFixed(1)} s (hook ${Math.max(HOOK_CARD_MIN_SEC, clipHookSec(clip.from)).toFixed(1)} s)`);
    }
  }
  // Snippets from an earlier version of the script are removed, and a 1:1 that is no longer wanted.
  const { keys: oldSnippets } = await store.list(`${prefix}${SNIPPETS_DIR}`);
  await Promise.all(oldSnippets.filter((k) => !wanted.has(k)).map((k) => store.delete(k)));
  if (!brand.square) await store.delete(`${prefix}${outputName("1x1")}`).catch(() => {});

  status.set({ sceneTimes: full.sceneTimes });
  await status.done(outputs, warnings);
}
