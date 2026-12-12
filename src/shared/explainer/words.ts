/**
 * Word timings for explainers: what the voice says, when each written word is
 * spoken, when a diagram node or list item should appear, and how captions are
 * grouped. Pure functions, shared by the worker (rendering) and tests.
 */

/** A word as the voice engine reported it, seconds from the start of the clip. */
export interface Boundary {
  text: string;
  start: number;
  end: number;
}

/** A written word of the script (with its *emphasis* marks and punctuation) and when it is spoken. */
export interface WordTime {
  text: string;
  start: number;
  end: number;
}

/** Written form -> spoken form, e.g. "Next.js" -> "Next J S". Matched as whole words, case-sensitive. */
export type Pronunciations = Record<string, string>;

/** Letters and digits only, lowercase, accents removed: what alignment compares. */
export function norm(s: string): string {
  return s.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

export function writtenWords(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu;

/**
 * The spoken form of one written word: emphasis marks and emoji removed, amounts
 * like ₦5,000 read as "5,000 naira", then the owner's pronunciation list.
 */
export function speakWord(word: string, map: Pronunciations): string {
  let w = word.replace(/\*/g, "").replace(EMOJI, "");
  w = w.replace(/₦\s?(\d[\d,.]*(?:[kKmM]|bn)?)/g, "$1 naira");
  const keys = Object.keys(map).filter(Boolean).sort((a, b) => b.length - a.length);
  for (const key of keys) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(key)}(?![\\p{L}\\p{N}])`, "gu");
    w = w.replace(re, map[key]);
  }
  return w;
}

/** The text sent to the voice: every written word in its spoken form. */
export function spokenText(text: string, map: Pronunciations): string {
  return writtenWords(text)
    .map((w) => speakWord(w, map))
    .filter((w) => w.trim())
    .join(" ")
    .trim();
}

/**
 * Map the engine's word boundaries back to the written words. A written word may
 * be several spoken words ("2FA" -> "two F A") and a spoken word may span written
 * ones; both are matched as letters in order. Returns null when too many words
 * found no boundary (then the caller estimates timings instead).
 */
export function alignWords(written: string[], boundaries: Boundary[], map: Pronunciations): WordTime[] | null {
  if (!written.length) return [];
  const spoken = written.map((w) => norm(speakWord(w, map)));
  let all = "";
  const owner: number[] = [];
  spoken.forEach((s, i) => {
    all += s;
    for (let k = 0; k < s.length; k++) owner.push(i);
  });
  const times: ({ start: number; end: number } | null)[] = written.map(() => null);
  let cursor = 0;
  for (const b of boundaries) {
    const nb = norm(b.text);
    if (!nb) continue;
    const at = all.indexOf(nb, cursor);
    // A match far ahead is more likely a repeated word than this one: skip the boundary.
    if (at < 0 || at - cursor > 24) continue;
    for (let k = at; k < at + nb.length; k++) {
      const i = owner[k];
      const t = times[i];
      times[i] = t ? { start: Math.min(t.start, b.start), end: Math.max(t.end, b.end) } : { start: b.start, end: b.end };
    }
    cursor = at + nb.length;
  }
  const speakable = spoken.map((s) => s.length > 0);
  const missing = times.filter((t, i) => !t && speakable[i]).length;
  const total = speakable.filter(Boolean).length;
  if (total > 0 && missing > Math.max(1, Math.floor(total * 0.25))) return null;
  if (total > 0 && times.every((t) => !t)) return null;

  // Fill gaps: an unmatched word sits between its neighbours, split evenly.
  const out: WordTime[] = [];
  for (let i = 0; i < written.length; i++) {
    const t = times[i];
    if (t) {
      out.push({ text: written[i], start: t.start, end: t.end });
      continue;
    }
    let j = i;
    while (j < written.length && !times[j]) j++;
    const from = out.length ? out[out.length - 1].end : (times[j]?.start ?? 0);
    const to = j < written.length ? times[j]!.start : from + 0.3 * (j - i);
    const step = Math.max(0, to - from) / (j - i);
    for (let k = i; k < j; k++) {
      const s = from + step * (k - i);
      out.push({ text: written[k], start: s, end: speakable[k] ? s + step : s });
    }
    i = j - 1;
  }
  // Never go backwards (engines sometimes report overlapping boundaries).
  for (let i = 1; i < out.length; i++) {
    if (out[i].start < out[i - 1].start) out[i].start = out[i - 1].start;
    if (out[i].end < out[i].start) out[i].end = out[i].start;
  }
  return out;
}

/** Estimated timings when the engine gave none: words share the clip by their length. */
export function proportionalWords(written: string[], durationSec: number): WordTime[] {
  const weight = written.map((w) => norm(w).length + 1);
  const total = weight.reduce((a, b) => a + b, 0) || 1;
  let t = 0;
  return written.map((text, i) => {
    const d = (weight[i] / total) * durationSec;
    const w = { text, start: t, end: t + d };
    t += d;
    return w;
  });
}

const STOP = new Set(
  "the a an and or of to in on at for with from by is are was be it its this that your you our their my".split(" "),
);

/** Significant words of a label, for spotting it in the narration. */
function keyWords(label: string): string[] {
  const words = writtenWords(label).map(norm).filter(Boolean);
  const strong = words.filter((w) => !STOP.has(w) && (w.length >= 3 || /\d/.test(w)));
  return strong.length ? strong : words;
}

function sameWord(spoken: string, key: string): boolean {
  if (!spoken || !key) return false;
  if (spoken === key) return true;
  // "servers" / "server", "encrypts" / "encrypted": a shared start of 4+ letters.
  const n = Math.min(5, key.length, spoken.length);
  return n >= 4 && spoken.slice(0, n) === key.slice(0, n);
}

/**
 * When each item should appear: when its label is first spoken (after the previous
 * item), otherwise spread evenly over the narration. Times are in the words' clock.
 * The first item never waits more than `firstMax` so the scene isn't empty for long.
 */
export function cueTimes(
  labels: string[],
  words: WordTime[] | null,
  span: { start: number; end: number },
  opts: { minGap?: number; firstMax?: number } = {},
): number[] {
  const n = labels.length;
  if (!n) return [];
  const minGap = opts.minGap ?? 0.35;
  const firstMax = opts.firstMax ?? 0.8;
  const length = Math.max(0, span.end - span.start);
  const even = labels.map((_, i) => span.start + (length * i) / n);
  const found: (number | null)[] = labels.map(() => null);
  if (words?.length) {
    const spoken = words.map((w) => norm(w.text));
    let from = 0;
    labels.forEach((label, i) => {
      const keys = keyWords(label);
      for (let k = from; k < spoken.length; k++) {
        if (keys.some((key) => sameWord(spoken[k], key))) {
          found[i] = words[k].start;
          from = k + 1;
          return;
        }
      }
    });
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    let t = found[i] ?? even[i];
    if (found[i] === null) {
      // Between the neighbours that were found.
      const prev = i > 0 ? out[i - 1] : span.start;
      const nextIdx = found.findIndex((f, k) => k > i && f !== null);
      if (nextIdx > 0) {
        const next = found[nextIdx]!;
        t = Math.min(Math.max(t, prev + minGap), prev + (next - prev) / (nextIdx - i + 1));
      }
    }
    if (i === 0) t = Math.min(t, span.start + firstMax);
    if (i > 0) t = Math.max(t, out[i - 1] + minGap);
    out.push(t);
  }
  return out;
}

// ---- Captions

export interface CaptionWord {
  /** Display text: no emphasis marks or emoji. */
  text: string;
  start: number;
  end: number;
  emphasis: boolean;
}

export interface CaptionGroup {
  words: CaptionWord[];
  /** Word indexes that start a new line (never 0). */
  breaks: number[];
  start: number;
  end: number;
}

export interface GroupOptions {
  maxWords: number;
  minWords: number;
  maxCharsPerLine: number;
  maxLines: number;
  /** A silence longer than this starts a new group. */
  pauseSec: number;
  /** How long the last group of a stretch stays after its last word. */
  holdSec: number;
}

export const CAPTION_GROUPS: GroupOptions = { maxWords: 5, minWords: 2, maxCharsPerLine: 20, maxLines: 2, pauseSec: 0.3, holdSec: 0.5 };

/** Display words with emphasis resolved (*a few words* spans several written words). */
export function captionWords(words: WordTime[]): CaptionWord[] {
  const out: CaptionWord[] = [];
  let open = false;
  for (const w of words) {
    const starts = w.text.startsWith("*") || /^\W\*/.test(w.text);
    const stars = (w.text.match(/\*/g) ?? []).length;
    const emphasis = open || stars > 0;
    if (starts && stars === 1) open = true;
    else if (!starts && stars === 1) open = false;
    const text = w.text.replace(/\*/g, "").replace(EMOJI, "").trim();
    if (!text) continue;
    out.push({ text, start: w.start, end: w.end, emphasis });
  }
  return out;
}

/** Greedy line breaks; returns null if the words don't fit in maxLines. */
export function lineBreaks(words: string[], maxChars: number, maxLines: number): number[] | null {
  const breaks: number[] = [];
  let line = 0;
  words.forEach((w, i) => {
    const add = line === 0 ? w.length : line + 1 + w.length;
    if (i > 0 && add > maxChars) {
      breaks.push(i);
      line = w.length;
    } else {
      line = add;
    }
  });
  if (breaks.length + 1 > maxLines) return null;
  if (breaks.length !== 1) return breaks;
  // Two lines: balance them so one word isn't left alone on the second line.
  const len = (from: number, to: number) => words.slice(from, to).join(" ").length;
  let best = breaks[0];
  let bestLongest = Math.max(len(0, best), len(best, words.length));
  for (let k = 1; k < words.length; k++) {
    const longest = Math.max(len(0, k), len(k, words.length));
    if (longest <= maxChars && longest < bestLongest) {
      best = k;
      bestLongest = longest;
    }
  }
  return [best];
}

/**
 * Split narration into caption groups of 2–5 words that fit in two lines,
 * breaking after sentence punctuation and at pauses.
 */
export function groupCaptions(words: CaptionWord[], opts: GroupOptions = CAPTION_GROUPS): CaptionGroup[] {
  const groups: CaptionWord[][] = [];
  let cur: CaptionWord[] = [];
  const flush = () => {
    if (cur.length) groups.push(cur);
    cur = [];
  };
  words.forEach((w, i) => {
    if (cur.length) {
      const prev = cur[cur.length - 1];
      const pause = w.start - prev.end > opts.pauseSec;
      const full = cur.length >= opts.maxWords;
      const fits = lineBreaks([...cur, w].map((x) => x.text), opts.maxCharsPerLine, opts.maxLines) !== null;
      if (pause || full || !fits) flush();
    }
    cur.push(w);
    const next = words[i + 1];
    const sentenceEnd = /[.!?]["')\]]?$/.test(w.text);
    const clauseEnd = /[,;:]["')\]]?$/.test(w.text) || /[–—]$/.test(w.text);
    // A lone word at a sentence end joins the next group only if it's mid-sentence; otherwise break.
    if (sentenceEnd || (clauseEnd && cur.length >= opts.minWords && next)) flush();
  });
  flush();

  return groups.map((g, i) => {
    const next = groups[i + 1];
    const last = g[g.length - 1];
    const hold = last.end + opts.holdSec;
    // Stay up until the next group if it follows closely, so captions don't flicker.
    const end = next && next[0].start - last.end < opts.holdSec + 0.25 ? next[0].start : hold;
    return {
      words: g,
      breaks: lineBreaks(g.map((w) => w.text), opts.maxCharsPerLine, opts.maxLines) ?? [],
      start: g[0].start,
      end: Math.max(end, last.end),
    };
  });
}
