import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ObjectStore } from "../../src/server/storage/types.ts";
import { keys } from "../../src/server/jobs.ts";
import {
  alignWords,
  proportionalWords,
  spokenText,
  writtenWords,
  type Boundary,
  type Pronunciations,
  type WordTime,
} from "../../src/shared/explainer/words.ts";
import { finishClip, isSpeakable, UNSPEAKABLE_SEC, writeSilence } from "../lib/voices.ts";
import { probeDuration, runFfmpeg } from "../lib/ffmpeg.ts";
import { errorMessage, type TtsProvider } from "../tts/types.ts";

/**
 * Explainer narration: one clip per hook/scene, each with word timings.
 *
 * Clips live in a cache shared by every explainer (cache/tts/ in storage), keyed by
 * what is said and how, so a re-render, an edit to one scene, a snippet's reused
 * scenes and the fixed outro cost no new voice requests.
 */

/** Bump when trimming or encoding changes, so cached clips are rebuilt. */
export const NARRATION_VERSION = 1;
const VOICE_CACHE_PREFIX = keys.voiceCachePrefix;

export interface NarrationLine {
  /** Local file base, e.g. "scene-03". */
  key: string;
  /** Script text with its *emphasis* marks; captions show this. */
  written: string;
}

export interface NarratedClip {
  key: string;
  /** Absolute path of the trimmed MP3. */
  file: string;
  durationSec: number;
  /** Written words with times from the start of the clip. */
  words: WordTime[];
  /** True when the engine gave no word timings and they were estimated. */
  estimated: boolean;
}

export interface NarrationResult {
  provider: string;
  clips: Record<string, NarratedClip>;
  synthesized: number;
  reused: number;
  /** Characters sent to the voice service in this run. */
  chars: number;
  warnings: string[];
}

/** What the cache keeps beside each clip. */
interface CacheRecord {
  provider: string;
  voice: string;
  spoken: string;
  durationSec: number;
  /** Times from the start of the trimmed clip; null when the engine gave none. */
  boundaries: Boundary[] | null;
}

export function narrationHash(provider: string, voice: string, spoken: string): string {
  return createHash("sha256").update(`${NARRATION_VERSION}\n${provider}\n${voice}\n${spoken}`).digest("hex").slice(0, 32);
}

/** The narration stopped part-way. Finished clips are in the cache, so a retry continues where it stopped. */
export class NarrationInterruptedError extends Error {
  constructor(made: number, cause: string) {
    super(
      `The free voice service stopped answering after ${made} new clip${made === 1 ? "" : "s"} (${cause}). ` +
        "Those clips are saved. Press Generate again in a few minutes to finish with the same voice.",
    );
  }
}

export interface NarrateOptions {
  lines: NarrationLine[];
  voice: string;
  pronunciations: Pronunciations;
  providers: TtsProvider[];
  /** Shared clip cache (R2 in the cloud, a local folder in development). Null: no cache. */
  cache: ObjectStore | null;
  /** Clips are written to {dir}/{key}.mp3. */
  dir: string;
  onProgress?: (done: number, total: number, message: string) => void;
  onLog?: (message: string) => void;
}

export async function narrate(opts: NarrateOptions): Promise<NarrationResult> {
  const log = opts.onLog ?? (() => {});
  await mkdir(opts.dir, { recursive: true });
  const failures: string[] = [];
  for (const provider of opts.providers) {
    const availability = await provider.available();
    if (!availability.ok) {
      failures.push(`${provider.name}: ${availability.reason}`);
      log(`Skipping ${provider.name}: ${availability.reason}`);
      continue;
    }
    try {
      const result = await narrateWith(provider, opts);
      return { ...result, warnings: [...failures.map((f) => `Voice fallback: ${f}`), ...result.warnings] };
    } catch (err) {
      const made = (err as { made?: number }).made ?? 0;
      log(`${provider.name} failed after ${made} new clips: ${errorMessage(err)}`);
      // Busy rather than broken: switching voices now would mix two narrators in one video.
      if (made > 0) throw new NarrationInterruptedError(made, errorMessage(err));
      failures.push(`${provider.name}: ${errorMessage(err)}`);
    }
  }
  throw new Error(`No voice provider could voice this explainer.\n  ${failures.join("\n  ")}`);
}

async function narrateWith(provider: TtsProvider, opts: NarrateOptions): Promise<Omit<NarrationResult, "warnings"> & { warnings: string[] }> {
  const clips: Record<string, NarratedClip> = {};
  const warnings: string[] = [];
  let synthesized = 0;
  let reused = 0;
  let chars = 0;
  let estimatedAny = false;
  await provider.prepare?.([opts.voice]);

  for (const [i, line] of opts.lines.entries()) {
    const file = path.join(opts.dir, `${line.key}.mp3`);
    const written = writtenWords(line.written);
    const spoken = spokenText(line.written, opts.pronunciations);

    if (!isSpeakable(spoken)) {
      await writeSilence(UNSPEAKABLE_SEC, file);
      clips[line.key] = { key: line.key, file, durationSec: UNSPEAKABLE_SEC, words: [], estimated: false };
      continue;
    }

    const hash = narrationHash(provider.name, opts.voice, spoken);
    let record = await fromCache(opts.cache, hash, file);
    if (record) {
      reused++;
    } else {
      opts.onProgress?.(i, opts.lines.length, `Voicing ${i + 1} of ${opts.lines.length}`);
      try {
        record = await synthesizeClip(provider, opts.voice, spoken, file);
      } catch (err) {
        throw Object.assign(new Error(`${line.key} ("${line.written.slice(0, 60)}"): ${errorMessage(err)}`), { made: synthesized });
      }
      synthesized++;
      chars += spoken.length;
      await toCache(opts.cache, hash, file, record);
    }

    const aligned = record.boundaries ? alignWords(written, record.boundaries, opts.pronunciations) : null;
    if (record.boundaries && !aligned) warnings.push(`${line.key}: the voice's word timings didn't match the text, so captions there are estimated.`);
    if (!aligned) estimatedAny = true;
    clips[line.key] = {
      key: line.key,
      file,
      durationSec: record.durationSec,
      words: aligned ?? proportionalWords(written, record.durationSec),
      estimated: !aligned,
    };
  }
  if (estimatedAny && !provider.synthesizeWithWords) {
    warnings.push(`${provider.name} gives no word timings, so captions and reveals follow estimated timings.`);
  }
  opts.onProgress?.(opts.lines.length, opts.lines.length, "Narration ready");
  return { provider: provider.name, clips, synthesized, reused, chars, warnings };
}

/** Speak, then trim the engine's padding: by the word timings when there are any, else by level. */
async function synthesizeClip(provider: TtsProvider, voice: string, spoken: string, file: string): Promise<CacheRecord> {
  const base = `${file}.raw`;
  let raw: string;
  let words: Boundary[] | null = null;
  if (provider.synthesizeWithWords) {
    const r = await provider.synthesizeWithWords(spoken, voice, base);
    raw = r.file;
    words = r.words.length ? r.words : null;
  } else {
    raw = await provider.synthesize(spoken, voice, base);
  }
  try {
    if (words) {
      const rawSec = await probeDuration(raw);
      const from = Math.max(0, words[0].start - 0.06);
      const to = Math.min(rawSec, words[words.length - 1].end + 0.15);
      await runFfmpeg([
        "-i", raw,
        "-ss", from.toFixed(3), "-to", to.toFixed(3),
        "-c:a", "libmp3lame", "-b:a", "64k", "-ac", "1", "-ar", "24000",
        "-y", file,
      ]);
      words = words.map((w) => ({ text: w.text, start: Math.max(0, w.start - from), end: Math.max(0, w.end - from) }));
    } else {
      await finishClip(raw, file);
    }
  } finally {
    await rm(raw, { force: true });
  }
  return { provider: provider.name, voice, spoken, durationSec: await probeDuration(file), boundaries: words };
}

async function fromCache(cache: ObjectStore | null, hash: string, file: string): Promise<CacheRecord | null> {
  if (!cache) return null;
  try {
    const text = await cache.getText(`${VOICE_CACHE_PREFIX}${hash}.json`);
    if (!text) return null;
    const record = JSON.parse(text) as CacheRecord;
    await cache.getToFile(`${VOICE_CACHE_PREFIX}${hash}.mp3`, `${file}.part`);
    await rename(`${file}.part`, file);
    return record;
  } catch {
    // A half-written entry is simply voiced again.
    await rm(`${file}.part`, { force: true });
    return null;
  }
}

async function toCache(cache: ObjectStore | null, hash: string, file: string, record: CacheRecord): Promise<void> {
  if (!cache) return;
  // Audio first, record last: a record always has its audio.
  await cache.putFile(`${VOICE_CACHE_PREFIX}${hash}.mp3`, file, "audio/mpeg");
  await cache.putText(`${VOICE_CACHE_PREFIX}${hash}.json`, JSON.stringify(record));
}

/** For the render: every clip's timings in one file beside the audio. */
export async function writeTimings(dir: string, clips: Record<string, NarratedClip>): Promise<void> {
  const out = Object.fromEntries(Object.entries(clips).map(([k, c]) => [k, { durationSec: c.durationSec, words: c.words, estimated: c.estimated }]));
  await writeFile(path.join(dir, "timings.json"), JSON.stringify(out));
}

export type Timings = Record<string, { durationSec: number; words: WordTime[]; estimated: boolean }>;

export async function readTimings(dir: string): Promise<Timings | null> {
  try {
    return JSON.parse(await readFile(path.join(dir, "timings.json"), "utf8")) as Timings;
  } catch {
    return null;
  }
}
