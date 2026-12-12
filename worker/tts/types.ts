import type { Prosody } from "../../src/shared/delivery.ts";

export type Availability = { ok: true } | { ok: false; reason: string };

export interface SpeakOptions {
  /** Speed/pitch/volume changes from delivery cues. */
  prosody?: Prosody | null;
  /** A real speaking style (e.g. "whispering"), for engines that support styles. */
  style?: string;
}

/**
 * A text-to-speech backend. Voice ids are always catalog ids from
 * src/shared/voices.ts; each provider maps them to its own voices.
 */
export interface TtsProvider {
  readonly name: string;
  /** True when the engine applies prosody itself; otherwise the clip is adjusted afterwards. */
  readonly nativeProsody: boolean;
  /** Cheap check that the provider can run in this environment. */
  available(): Promise<Availability>;
  /** Called once per job with every voice in the cast (download models, pick distinct voices). */
  prepare?(voiceIds: string[]): Promise<void>;
  /** Speak `text` with `voiceId` into `${outBase}.<ext>` (extension chosen by the provider). Returns the file path. */
  synthesize(text: string, voiceId: string, outBase: string, opts?: SpeakOptions): Promise<string>;
  /** Like synthesize, plus when each word is spoken (seconds from the start of the file). Engines that can't omit it. */
  synthesizeWithWords?(text: string, voiceId: string, outBase: string, opts?: SpeakOptions): Promise<{ file: string; words: Boundary[] }>;
}

/** A spoken word and when it is heard, in seconds from the start of the audio file. */
export interface Boundary {
  text: string;
  start: number;
  end: number;
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  return JSON.stringify(err);
}
