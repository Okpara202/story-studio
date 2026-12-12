#!/usr/bin/env node
// Render an explainer on this computer, no storage needed:
//
//   npm run explainer -- [script.txt] [--out <folder>] [--snippets] [--square] [--music file.mp3]
//
// Without a script it renders the built-in example. Narration comes from Edge TTS
// (Piper as backup) and is cached in .local/voice-cache, like the shared R2 cache,
// so a second run only redraws and re-encodes.
// Prints how long drawing and encoding took: the numbers behind the render-cost estimates.
import { copyFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { parseExplainer } from "../../src/shared/explainer/parse.ts";
import { EXPLAINER_EXAMPLE } from "../../src/shared/explainer/examples.ts";
import { mergeBrand } from "../../src/shared/explainer/brand.ts";
import { explainerClips } from "../../src/shared/explainer/snippets.ts";
import { outputName } from "../../src/shared/job.ts";
import { LocalStore } from "../../src/server/storage/local.ts";
import { defaultProviders } from "../tts/index.ts";
import { narrate, writeTimings, type Timings } from "./narrate.ts";
import { renderExplainer, squareFrom } from "./render.ts";
import { clipCut, fullCut, narrationLines, prepareClipAudio } from "./cloud.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string", default: ".local/explainer" },
    snippets: { type: "boolean", default: false },
    square: { type: "boolean", default: false },
    music: { type: "string" },
    handle: { type: "string", default: "" },
  },
});
const script = positionals[0] ? await readFile(positionals[0], "utf8") : EXPLAINER_EXAMPLE;
const parsed = parseExplainer(script);
for (const i of parsed.issues) console.log(`${i.severity}: ${i.line ? `line ${i.line}: ` : ""}${i.message}`);
if (!parsed.ok) process.exit(1);

const jobDir = path.resolve(values.out);
await mkdir(jobDir, { recursive: true });
let music: string | null = null;
if (values.music) {
  music = `music/${path.basename(values.music)}`;
  await mkdir(path.join(jobDir, "music"), { recursive: true });
  await copyFile(values.music, path.join(jobDir, music));
}
const brand = mergeBrand({ handle: values.handle, snippets: values.snippets, square: values.square });

const t0 = Date.now();
const narration = await narrate({
  lines: narrationLines(parsed, brand),
  voice: brand.voice,
  pronunciations: brand.pronunciations,
  providers: defaultProviders(),
  cache: new LocalStore(".local/voice-cache"),
  dir: path.join(jobDir, "audio"),
  onLog: (m) => console.log(`  ${m}`),
});
await writeTimings(path.join(jobDir, "audio"), narration.clips);
const timings: Timings = Object.fromEntries(Object.entries(narration.clips).map(([k, c]) => [k, { durationSec: c.durationSec, words: c.words, estimated: c.estimated }]));
console.log(`Narration: ${narration.synthesized} new, ${narration.reused} cached (${narration.provider}) in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
for (const w of narration.warnings) console.log(`  warning: ${w}`);

let lastPct = -10;
const progress = (f: number) => {
  const pct = Math.floor(f * 100);
  if (pct >= lastPct + 10) {
    lastPct = pct;
    process.stdout.write(`${pct}% `);
  }
};
const r = await renderExplainer({
  jobDir,
  segments: fullCut(parsed, brand),
  pillar: parsed.pillar,
  brand,
  timings,
  outRel: outputName("9x16"),
  music,
  onLog: (m) => console.log(m),
  onProgress: progress,
});
console.log(`\n\nDone: ${r.outputPath}`);
console.log(`  ${r.durationSec.toFixed(1)} s of video, ${(r.bytes / 1e6).toFixed(1)} MB, ${r.layerCount} layers`);
console.log(`  drawing ${r.drawSec.toFixed(1)} s + encoding ${r.encodeSec.toFixed(1)} s = ${r.renderSec.toFixed(1)} s`);
console.log(`  encode speed: ${(r.durationSec / r.encodeSec).toFixed(2)}x real time; ${((r.renderSec / r.durationSec) * 60).toFixed(0)} s of rendering per minute of video`);
for (const w of r.warnings) console.log(`  warning: ${w}`);

if (brand.square) {
  const t = Date.now();
  const sq = await squareFrom(jobDir, outputName("9x16"), outputName("1x1"), { durationSec: r.durationSec });
  console.log(`1:1: ${sq.outputPath}, ${(sq.bytes / 1e6).toFixed(1)} MB in ${((Date.now() - t) / 1000).toFixed(1)} s`);
}
if (brand.snippets) {
  const sec = (s: (typeof parsed.scenes)[number]) => r.sceneTimes.find((t) => t.index === s.index)?.sec ?? s.estimateSec;
  const { clips, warnings } = explainerClips(parsed.scenes, sec, 5);
  for (const w of warnings) console.log(`  warning: ${w}`);
  const prepared = await prepareClipAudio(parsed, timings, path.join(jobDir, "audio"));
  if (prepared.toVoice.length) {
    const extra = await narrate({
      lines: prepared.toVoice,
      voice: brand.voice,
      pronunciations: brand.pronunciations,
      providers: defaultProviders(),
      cache: new LocalStore(".local/voice-cache"),
      dir: path.join(jobDir, "audio"),
    });
    for (const [k, c] of Object.entries(extra.clips)) timings[k] = { durationSec: c.durationSec, words: c.words, estimated: c.estimated };
  }
  for (const c of clips) {
    const out = outputName("9x16", c);
    const a = prepared.audio.get(c.from);
    console.log(`Snippet scenes ${c.from}-${c.to}: hook ${a?.first ? "cut from the scene's narration" : "voiced on its own"}`);
    const s = await renderExplainer({ jobDir, segments: clipCut(parsed, c.from, c.to, c.hook, a), pillar: parsed.pillar, brand, timings, outRel: out, music });
    console.log(`Snippet scenes ${c.from}-${c.to}: ${s.durationSec.toFixed(1)} s, ${(s.bytes / 1e6).toFixed(1)} MB in ${s.renderSec.toFixed(1)} s -> ${s.outputPath}`);
  }
}
