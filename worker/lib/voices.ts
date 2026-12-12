import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseScript } from "../../src/shared/script/parse.ts";
import { lineAudioBase, type JobFile } from "../../src/shared/job.ts";
import { DEFAULT_NARRATOR_VOICE, suggestVoices } from "../../src/shared/voices.ts";
import { prosodyFor, type Prosody } from "../../src/shared/delivery.ts";
import type { LinePart } from "../../src/shared/script/types.ts";
import type { TtsProvider } from "../tts/types.ts";
import { errorMessage } from "../tts/types.ts";
import { probeDuration, runFfmpeg } from "./ffmpeg.ts";

/** Bump when post-processing changes, so cached clips are rebuilt. */
const CLIP_VERSION = 1;

export interface PlannedLine {
  /** File base name, e.g. "s01-l03". */
  key: string;
  speakerId: string;
  voiceId: string;
  text: string;
  /** Words and inline pauses (seconds), in order. */
  parts: LinePart[];
  /** Delivery cues, e.g. ["whispering"]. */
  cues: string[];
}

export interface ClipEntry {
  hash: string;
  voiceId: string;
  durationSec: number;
}

/** audio/manifest.json: which clip was made from what, so unchanged lines are never re-voiced. */
export interface AudioManifest {
  version: 1;
  provider: string;
  clips: Record<string, ClipEntry>;
}

/** Which voice speaks which line. Uses the same casting rules as the editor UI. */
export function planLines(job: JobFile): PlannedLine[] {
  const story = parseScript(job.script);
  const narrator = job.style?.narratorVoice ?? DEFAULT_NARRATOR_VOICE;
  const cast = suggestVoices(story.characters.map((c) => c.id), job.voices, narrator);
  return story.scenes.flatMap((scene) =>
    scene.lines.map((line, i) => ({
      key: lineAudioBase(scene.index, i + 1),
      speakerId: line.speakerId,
      voiceId: cast[line.speakerId],
      text: line.text,
      parts: line.parts,
      cues: line.cues,
    })),
  );
}

/**
 * Identifies a clip by what was said and how. Plain lines hash exactly as
 * before delivery cues existed, so their cached clips stay valid.
 */
export function clipHash(
  provider: string,
  voiceId: string,
  text: string,
  how?: { parts: LinePart[]; cues: string[] },
): string {
  const plain = !how || (how.cues.length === 0 && how.parts.every((p) => typeof p === "string"));
  const extra = plain ? "" : `\n${JSON.stringify(how.parts)}\n${how.cues.join(",")}`;
  return createHash("sha256")
    .update(`${CLIP_VERSION}\n${provider}\n${voiceId}\n${text}${extra}`)
    .digest("hex")
    .slice(0, 16);
}

/**
 * Trim leading/trailing silence (TTS engines pad each clip, which would
 * stretch the pauses between lines) and store as compact mono MP3.
 */
export async function finishClip(rawFile: string, outFile: string, prosody?: Prosody | null): Promise<void> {
  const trim = "silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.05";
  const filters = [trim, "areverse", trim.replace("0.05", "0.08"), "areverse"];
  // For engines without built-in prosody: apply speed and volume to the clip (pitch is left as is).
  if (prosody) {
    const tempo = Math.min(2, Math.max(0.5, 1 + prosody.rate / 100));
    if (tempo !== 1) filters.push(`atempo=${tempo.toFixed(3)}`);
    if (prosody.volume !== 0) filters.push(`volume=${Math.max(0.05, 1 + prosody.volume / 100).toFixed(3)}`);
  }
  await runFfmpeg([
    "-i", rawFile,
    "-af", filters.join(","),
    "-c:a", "libmp3lame", "-b:a", "64k", "-ac", "1", "-ar", "24000",
    "-y", outFile,
  ]);
}

async function readManifest(audioDir: string): Promise<AudioManifest | null> {
  try {
    return JSON.parse(await readFile(path.join(audioDir, "manifest.json"), "utf8")) as AudioManifest;
  } catch {
    return null;
  }
}

export interface VoiceJobOptions {
  jobDir: string;
  /** Tried in order; the whole story uses one provider so voices stay consistent. */
  providers: TtsProvider[];
  /** Re-voice every line even if unchanged. */
  force?: boolean;
  onProgress?: (done: number, total: number, message: string) => void;
  onLog?: (message: string) => void;
}

export interface VoiceJobResult {
  provider: string;
  total: number;
  synthesized: number;
  reused: number;
  /** Problems with providers that were skipped or failed before one succeeded. */
  warnings: string[];
}

export async function voiceJob(opts: VoiceJobOptions): Promise<VoiceJobResult> {
  const log = opts.onLog ?? (() => {});
  const audioDir = path.join(opts.jobDir, "audio");
  const job = JSON.parse(await readFile(path.join(opts.jobDir, "job.json"), "utf8")) as JobFile;
  const lines = planLines(job);
  if (lines.length === 0) throw new Error("The script has no spoken lines.");

  const warnings: string[] = [];
  for (const provider of opts.providers) {
    const availability = await provider.available();
    if (!availability.ok) {
      warnings.push(`${provider.name}: ${availability.reason}`);
      log(`Skipping ${provider.name}: ${availability.reason}`);
      continue;
    }
    try {
      const result = await voiceWith(provider, lines, audioDir, opts);
      return { ...result, warnings };
    } catch (err) {
      const made = (err as { synthesized?: number }).synthesized ?? 0;
      log(`${provider.name} failed after ${made} new lines: ${errorMessage(err)}`);
      // It worked for part of the story, so it's busy rather than broken. Switching to the
      // backup now would give the whole video the backup voices; stop and let a retry finish.
      if (made > 0) throw new VoicesInterruptedError(provider.name, made, errorMessage(err));
      warnings.push(`${provider.name}: ${errorMessage(err)}`);
    }
  }
  throw new Error(`No voice provider could voice this story.\n  ${warnings.join("\n  ")}`);
}

/** A provider voiced part of the story, then stopped. The finished lines are saved for the next try. */
export class VoicesInterruptedError extends Error {
  readonly provider: string;
  readonly made: number;
  constructor(provider: string, made: number, cause: string) {
    super(
      `The free voice service stopped answering after ${made} new lines (${cause}). ` +
        "Those lines are saved. Press Try again in a few minutes to finish with the same voices.",
    );
    this.provider = provider;
    this.made = made;
  }
}

async function voiceWith(
  provider: TtsProvider,
  lines: PlannedLine[],
  audioDir: string,
  opts: VoiceJobOptions,
): Promise<Omit<VoiceJobResult, "warnings">> {
  const old = await readManifest(audioDir);
  // Existing clips by content hash, so a line that moved (new key) is still reused.
  const byHash = new Map<string, { file: string; entry: ClipEntry }>();
  if (old && !opts.force) {
    for (const [key, entry] of Object.entries(old.clips)) {
      const file = path.join(audioDir, `${key}.mp3`);
      if (existsSync(file)) byHash.set(entry.hash, { file, entry });
    }
  }

  // Build the new set in a staging folder; the current audio stays intact until everything succeeded.
  const staging = path.join(audioDir, ".next");
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });
  const clips: Record<string, ClipEntry> = {};
  const made: string[] = [];
  let synthesized = 0;
  try {
    await provider.prepare?.([...new Set(lines.map((l) => l.voiceId))]);
    for (const [i, line] of lines.entries()) {
      const hash = clipHash(provider.name, line.voiceId, line.text, line);
      const out = path.join(staging, `${line.key}.mp3`);
      const cached = byHash.get(hash);
      if (cached) {
        await copyFile(cached.file, out);
        clips[line.key] = { ...cached.entry, hash };
      } else {
        opts.onProgress?.(i, lines.length, `Voicing line ${i + 1} of ${lines.length}`);
        try {
          await speakLine(provider, line, path.join(staging, line.key), out);
        } catch (err) {
          if (synthesized > 0) await keepFinishedClips(audioDir, staging, old, provider.name, made, clips);
          throw Object.assign(new Error(`line ${describeLine(line)}: ${errorMessage(err)}`), { synthesized });
        }
        clips[line.key] = { hash, voiceId: line.voiceId, durationSec: await probeDuration(out) };
        made.push(line.key);
        synthesized++;
      }
    }

    // Swap in: remove old line clips, move new ones up, write the manifest last.
    for (const name of await readdir(audioDir)) {
      if (/^s\d+-l\d+\./.test(name)) await rm(path.join(audioDir, name), { force: true });
    }
    for (const key of Object.keys(clips)) {
      await rename(path.join(staging, `${key}.mp3`), path.join(audioDir, `${key}.mp3`));
    }
    const manifest: AudioManifest = { version: 1, provider: provider.name, clips };
    await writeFile(path.join(audioDir, "manifest.json"), JSON.stringify(manifest, null, 2));
    opts.onProgress?.(lines.length, lines.length, "Voices ready");
    return { provider: provider.name, total: lines.length, synthesized, reused: lines.length - synthesized };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

/**
 * After an interruption: move the lines voiced so far next to the existing
 * clips and record them in the manifest, so the next run reuses them (clips
 * are matched by content hash, whatever line number they end up at).
 */
async function keepFinishedClips(
  audioDir: string,
  staging: string,
  old: AudioManifest | null,
  provider: string,
  made: string[],
  clips: Record<string, ClipEntry>,
): Promise<void> {
  const kept: Record<string, ClipEntry> = { ...old?.clips };
  for (const key of made) {
    await rename(path.join(staging, `${key}.mp3`), path.join(audioDir, `${key}.mp3`));
    kept[key] = clips[key];
  }
  const manifest: AudioManifest = { version: 1, provider: old?.provider ?? provider, clips: kept };
  await writeFile(path.join(audioDir, "manifest.json"), JSON.stringify(manifest, null, 2));
}

/** True when a voice engine has something to say: at least one letter or digit. */
export function isSpeakable(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text);
}

/** Seconds of silence used in place of text with nothing to say. */
export const UNSPEAKABLE_SEC = 0.4;

export async function writeSilence(sec: number, file: string): Promise<void> {
  await runFfmpeg([
    "-f", "lavfi", "-t", String(sec), "-i", "anullsrc=r=24000:cl=mono",
    "-c:a", "libmp3lame", "-b:a", "64k", "-ac", "1", "-ar", "24000",
    "-y", file,
  ]);
}

/** "s03-l02 ("Wait — what was…")": names a line in an error so the owner can find it. */
export function describeLine(line: Pick<PlannedLine, "key" | "text">): string {
  const text = line.text.replace(/\s+/g, " ").trim();
  return `${line.key} ("${text.length > 60 ? `${text.slice(0, 57)}...` : text}")`;
}

/**
 * Voice one line into `out`: each spoken part separately (with the line's
 * delivery cues), joined by exact silences for inline [pause]s.
 */
async function speakLine(provider: TtsProvider, line: PlannedLine, base: string, out: string): Promise<void> {
  const prosody = prosodyFor(line.cues);
  const speak = async (text: string, file: string) => {
    // Text with no letters or digits ("...", "—", an emoji) makes Edge return no audio and
    // Piper write an empty WAV, so it becomes a short silence instead of failing the story.
    if (!isSpeakable(text)) {
      await writeSilence(UNSPEAKABLE_SEC, `${file}.mp3`);
      return `${file}.mp3`;
    }
    const raw = await provider.synthesize(text, line.voiceId, `${file}.raw`, { prosody });
    await finishClip(raw, `${file}.mp3`, provider.nativeProsody ? null : prosody);
    await rm(raw, { force: true });
    return `${file}.mp3`;
  };
  if (line.parts.length <= 1) {
    await rename(await speak(line.text, `${base}.part0`), out);
    return;
  }
  const inputs: string[] = [];
  const pieces: string[] = [];
  for (const [i, part] of line.parts.entries()) {
    if (typeof part === "string") {
      const file = await speak(part, `${base}.part${i}`);
      pieces.push(file);
      inputs.push("-i", file);
    } else {
      inputs.push("-f", "lavfi", "-t", String(part), "-i", "anullsrc=r=24000:cl=mono");
    }
  }
  const labels = line.parts.map((_, i) => `[${i}:a]`).join("");
  await runFfmpeg([
    ...inputs,
    "-filter_complex", `${labels}concat=n=${line.parts.length}:v=0:a=1[a]`,
    "-map", "[a]",
    "-c:a", "libmp3lame", "-b:a", "64k", "-ac", "1", "-ar", "24000",
    "-y", out,
  ]);
  await Promise.all(pieces.map((p) => rm(p, { force: true })));
}
