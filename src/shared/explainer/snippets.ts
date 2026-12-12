import { firstSentence } from "./parse.ts";
import type { ExplainerScene } from "./types.ts";
import { norm, writtenWords, type WordTime } from "./words.ts";

/** Where a scene's own narration is cut so its first sentence can play under the snippet's hook card. */
export interface HookSplit {
  /** Seconds into the scene clip where the first sentence's audio ends. */
  headEnd: number;
  /** Seconds into the scene clip where the rest starts. The pause between is dropped:
   * the hook card's tail and the scene's lead-in already give one. */
  restStart: number;
  /** Words of the first sentence (times from the clip start). */
  head: WordTime[];
  /** The remaining words, with times from restStart. */
  rest: WordTime[];
}

/** Margins kept around the words at a cut, as when clips are trimmed. */
const CUT_BEFORE = 0.06;
const CUT_AFTER = 0.15;

/**
 * A snippet without its own clipHook opens on the scene's first sentence. Rather than voice
 * that sentence twice (hook card, then scene), the scene clip is cut after it: the hook card
 * plays the first part and the scene continues from the cut. Null when the clip can't be cut
 * cleanly (one sentence only, or the word count doesn't line up); the caller then voices the
 * hook on its own.
 */
export function splitAfterHook(words: WordTime[], hook: string): HookSplit | null {
  const hookWords = writtenWords(hook).filter((w) => norm(w) !== "");
  const n = hookWords.length;
  if (n === 0 || words.length <= n) return null;
  if (norm(words[n - 1].text) !== norm(hookWords[n - 1])) return null;
  const mid = (words[n - 1].end + words[n].start) / 2;
  const headEnd = Math.min(mid, words[n - 1].end + CUT_AFTER);
  const restStart = Math.max(mid, words[n].start - CUT_BEFORE);
  return {
    headEnd,
    restStart,
    head: words.slice(0, n),
    rest: words.slice(n).map((w) => ({ ...w, start: w.start - restStart, end: w.end - restStart })),
  };
}

/** Short-video sweet spot: long enough to say something, short enough to finish. */
export const CLIP_MIN_SEC = 15;
export const CLIP_MAX_SEC = 30;

export interface ExplainerClip {
  /** Stable id from the first scene, e.g. "c03"; names the output file. */
  id: string;
  /** 1-based scene range, inclusive (the outro is added on top). */
  from: number;
  to: number;
  /** Read on the clip's hook card: the scene's clipHook, else its first sentence. */
  hook: string;
  /** Length with hook card and outro. */
  sec: number;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/**
 * Snippets from the scenes marked clip=true. Each runs to the next marked scene
 * (or the last content scene); under 15 s it takes in the following scenes, over
 * 30 s it ends at the last scene boundary that fits. `sec` gives a scene's length
 * (estimates in the editor, measured in the worker); `extraSec` is the hook card plus outro.
 */
export function explainerClips(
  scenes: ExplainerScene[],
  sec: (scene: ExplainerScene) => number,
  extraSec: number,
): { clips: ExplainerClip[]; warnings: string[] } {
  const content = scenes.filter((s) => s.type !== "outro");
  const marked = content.map((s, i) => (s.clip ? i : -1)).filter((i) => i >= 0);
  const clips: ExplainerClip[] = [];
  const warnings: string[] = [];
  const length = (a: number, b: number) => extraSec + content.slice(a, b + 1).reduce((n, s) => n + sec(s), 0);

  marked.forEach((start, k) => {
    let end = k + 1 < marked.length ? marked[k + 1] - 1 : content.length - 1;
    while (length(start, end) < CLIP_MIN_SEC && end < content.length - 1) end++;
    while (length(start, end) > CLIP_MAX_SEC && end > start) end--;
    const scene = content[start];
    const total = length(start, end);
    if (total > CLIP_MAX_SEC) {
      warnings.push(`Snippet from scene ${scene.index} is ${Math.round(total)} s even with one scene; shorten that scene to stay under ${CLIP_MAX_SEC} s.`);
    } else if (total < CLIP_MIN_SEC) {
      warnings.push(`Snippet from scene ${scene.index} is only ${Math.round(total)} s; it can't take in more scenes.`);
    }
    clips.push({
      id: `c${pad2(scene.index)}`,
      from: scene.index,
      to: content[end].index,
      hook: (scene.clipHook ?? firstSentence(scene.narration)).replace(/\*/g, "").trim(),
      sec: total,
    });
  });
  return { clips, warnings };
}
