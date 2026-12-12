import { HOOK_CARD_MIN_SEC, OUTRO_SEC, sceneMinSec } from "./parse.ts";
import type { ExplainerScene } from "./types.ts";

/** Silence before a segment's narration starts, and after it ends. */
export const LEAD_SEC = 0.3;
export const TAIL_SEC = 0.5;
export const HOOK_LEAD_SEC = 0.25;
export const HOOK_TAIL_SEC = 0.35;

export interface Segment {
  kind: "hook" | "scene";
  /** 1-based scene number; null for the hook card. */
  scene: number | null;
  start: number;
  /** Seconds on screen, a whole number of frames. */
  duration: number;
  frames: number;
  /** When the narration audio starts (null: silent segment). */
  audioStart: number | null;
  audioSec: number;
}

export interface ExplainerTimeline {
  fps: number;
  totalSec: number;
  totalFrames: number;
  segments: Segment[];
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Lay out the hook card and scenes back to back from real narration lengths.
 * A segment lasts as long as its narration plus breathing room, but never less
 * than its visual needs; lengths are rounded up to whole frames so cuts and
 * audio stay in sync.
 */
export function explainerTimeline(
  scenes: Pick<ExplainerScene, "index" | "type" | "nodes" | "code" | "items" | "leftItems" | "rightItems">[],
  audio: { hook: number | null; scenes: (number | null)[] },
  fps = 30,
): ExplainerTimeline {
  const segments: Segment[] = [];
  let frameCursor = 0;
  const push = (kind: Segment["kind"], scene: number | null, audioSec: number | null, lead: number, tail: number, minSec: number) => {
    const start = frameCursor / fps;
    const raw = Math.max(audioSec ? lead + audioSec + tail : 0, minSec);
    const frames = Math.ceil(raw * fps - 1e-6);
    frameCursor += frames;
    segments.push({
      kind,
      scene,
      start: round3(start),
      duration: round3(frames / fps),
      frames,
      audioStart: audioSec ? round3(start + lead) : null,
      audioSec: audioSec ?? 0,
    });
  };
  if (audio.hook) push("hook", null, audio.hook, HOOK_LEAD_SEC, HOOK_TAIL_SEC, HOOK_CARD_MIN_SEC);
  scenes.forEach((s, i) => {
    const min = s.type === "outro" ? OUTRO_SEC : sceneMinSec(s as ExplainerScene);
    push("scene", s.index, audio.scenes[i] ?? null, LEAD_SEC, TAIL_SEC, min);
  });
  return { fps, totalSec: round3(frameCursor / fps), totalFrames: frameCursor, segments };
}
