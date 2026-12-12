import {
  PILLARS,
  SCENE_TYPES,
  type ExplainerIssue,
  type ExplainerScene,
  type ParsedExplainer,
  type Pillar,
  type SceneType,
} from "./types.ts";

/**
 * Parser for "Tech in 60 seconds" scripts: front matter, then `---scene` blocks.
 *
 * Settings are only the known keys for a scene's type, at the top of the scene;
 * everything from the first other line is narration. Single-line values are
 * taken literally (no YAML type guessing, so `value: 50%` or `title: Git: the
 * basics` stay as written); `|` blocks and `-` lists are supported for code and items.
 * Pure: never throws, reports problems as issues with line numbers.
 */

/** Speaking rate for estimates (words per second), as in story mode. */
export const WORDS_PER_SEC = 3.5;
export const TARGET_MIN_SEC = 45;
export const TARGET_MAX_SEC = 90;
/** X's limit for accounts without Premium is 2:20. */
export const HARD_MAX_SEC = 140;
export const MAX_SCENES = 15;
export const HOOK_CARD_MIN_SEC = 2;
export const OUTRO_NARRATION = "Follow for more tech in 60 seconds.";
export const OUTRO_SEC = 2.5;
/** Code that still reads on a phone at 9:16. */
export const CODE_MAX_LINES = 14;
export const CODE_COMFORT_CHARS = 34;
export const CODE_MAX_CHARS = 48;
export const CODE_LANGS = ["js", "ts", "jsx", "tsx", "json", "bash", "html", "css", "python", "sql", "text"] as const;
const LANG_ALIASES: Record<string, string> = {
  javascript: "js",
  typescript: "ts",
  shell: "bash",
  sh: "bash",
  terminal: "bash",
  py: "python",
  plain: "text",
  txt: "text",
};

type ValueKind = "line" | "block" | "list";
interface TypeSpec {
  keys: Record<string, ValueKind>;
  required: string[];
  /** Shortest time the visual needs, whatever the narration length. */
  minSec: (s: ExplainerScene) => number;
}

const SPECS: Record<SceneType, TypeSpec> = {
  title: { keys: { text: "line" }, required: [], minSec: () => 2 },
  callout: { keys: { text: "line" }, required: ["text"], minSec: () => 2 },
  diagram: { keys: { nodes: "line" }, required: ["nodes"], minSec: (s) => 1 + (s.nodes?.length ?? 0) * 1 },
  code: { keys: { lang: "line", code: "block" }, required: ["lang", "code"], minSec: (s) => 1 + lineCount(s.code) * 0.6 },
  stat: { keys: { value: "line", label: "line" }, required: ["value"], minSec: () => 2.5 },
  compare: {
    keys: { left: "line", right: "line", leftItems: "list", rightItems: "list" },
    required: ["left", "right", "leftItems", "rightItems"],
    minSec: (s) => 1 + ((s.leftItems?.length ?? 0) + (s.rightItems?.length ?? 0)) * 0.8,
  },
  list: { keys: { items: "list" }, required: ["items"], minSec: (s) => 1 + (s.items?.length ?? 0) * 1 },
  outro: { keys: {}, required: [], minSec: () => OUTRO_SEC },
};

/** Shortest time a scene's visual needs on screen, whatever its narration length. */
export function sceneMinSec(scene: ExplainerScene): number {
  return SPECS[scene.type].minSec(scene);
}

const FRONT_KEYS = ["title", "pillar", "hook"] as const;
const ALL_SCENE_KEYS = [...new Set(Object.values(SPECS).flatMap((s) => Object.keys(s.keys)))];

/** Silence around each scene's narration, as the renderer will lay it out. */
const SCENE_PAD_SEC = 0.8;

const SCENE_RE = /^---\s*scene\b(.*)$/i;
const FENCE_RE = /^```[\w-]*\s*$/;
// Key at column 0, a colon, then a space or the end of the line (so "https://x" is not a key).
const KEY_RE = /^([A-Za-z][A-Za-z0-9_-]*)\s*:(?:[ \t]+(.*?))?\s*$/;
const ATTR_RE = /([A-Za-z][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|“([^”]*)”|(\S+))/g;
const EMOJI_RE = /\p{Extended_Pictographic}/u;

function lineCount(text: string | undefined): number {
  return text ? text.split("\n").length : 0;
}

export function countWords(text: string): number {
  return text.replace(/\*/g, "").trim().split(/\s+/).filter(Boolean).length;
}

export function estimateSpeechSec(text: string): number {
  return countWords(text) / WORDS_PER_SEC;
}

/** First sentence of a narration, for title text and snippet hooks. */
export function firstSentence(text: string): string {
  const plain = text.replace(/\*/g, "").trim();
  const m = /^(.+?[.!?])(\s|$)/.exec(plain);
  return (m ? m[1] : plain).trim();
}

function distance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

/** The closest option within 2 edits, for "did you mean" hints. */
export function closest(word: string, options: readonly string[]): string | null {
  const w = word.toLowerCase();
  let best: string | null = null;
  let bestD = 3;
  for (const o of options) {
    const d = distance(w, o.toLowerCase());
    if (d < bestD) {
      best = o;
      bestD = d;
    }
  }
  return best;
}

const didYouMean = (word: string, options: readonly string[]) => {
  const c = closest(word, options);
  return c ? ` Did you mean \`${c}\`?` : "";
};

function unquote(value: string): string {
  const v = value.trim();
  const m = /^"(.*)"$|^'(.*)'$|^“(.*)”$/.exec(v);
  return (m ? (m[1] ?? m[2] ?? m[3]) : v).trim();
}

/** "[a, b, 'c, d']" -> ["a", "b", "c, d"] */
function flowList(value: string): string[] {
  const inner = value.trim().slice(1, -1);
  const items: string[] = [];
  let cur = "";
  let quote: string | null = null;
  for (const ch of inner) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === ",") {
      items.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim() || items.length) items.push(cur.trim());
  return items;
}

function dedent(lines: string[]): string {
  const indents = lines.filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)![0].length);
  const cut = indents.length ? Math.min(...indents) : 0;
  const out = lines.map((l) => l.slice(cut).replace(/\s+$/, ""));
  while (out.length && !out[out.length - 1]) out.pop();
  while (out.length && !out[0]) out.shift();
  return out.join("\n");
}

const isBlank = (l: string) => l.trim() === "";
const isIndented = (l: string) => /^[ \t]/.test(l) && !isBlank(l);
const isListItem = (l: string) => /^\s*-(\s|$)/.test(l);

interface Setting {
  key: string;
  line: number;
  /** Literal single-line value, block text, or list items. */
  value: string | string[];
  kind: "line" | "block" | "list";
}

interface Body {
  /** Absolute 1-based line number of each body line. */
  start: number;
  lines: string[];
}

/** Map a written key to the canonical key of this type, case-insensitively. */
function canonicalKey(key: string, spec: TypeSpec): string | null {
  return Object.keys(spec.keys).find((k) => k.toLowerCase() === key.toLowerCase()) ?? null;
}

/**
 * Read one key's value starting at body index i (the key line).
 * Returns the setting and the index of the first line after it.
 */
function readValue(body: Body, i: number, key: string, raw: string): { setting: Setting; next: number } {
  const line = body.start + i;
  const v = raw.trim();
  let j = i + 1;
  const take = (accept: (l: string) => boolean) => {
    const taken: string[] = [];
    while (j < body.lines.length) {
      const l = body.lines[j];
      if (accept(l)) {
        taken.push(l);
        j++;
      } else if (isBlank(l)) {
        // A blank line belongs to the value only if the value continues after it.
        let k = j;
        while (k < body.lines.length && isBlank(body.lines[k])) k++;
        if (k < body.lines.length && accept(body.lines[k])) {
          taken.push(...body.lines.slice(j, k));
          j = k;
        } else break;
      } else break;
    }
    return taken;
  };

  if (/^[|>][-+]?$/.test(v)) {
    const text = dedent(take(isIndented));
    const value = v.startsWith(">") ? text.replace(/\n(?!\n)/g, " ") : text;
    return { setting: { key, line, value, kind: "block" }, next: j };
  }
  if (v === "") {
    const taken = take((l) => isIndented(l) || isListItem(l));
    if (taken.some(isListItem)) {
      const items = taken.filter((l) => !isBlank(l)).map((l) => unquote(l.replace(/^\s*-\s?/, "")));
      return { setting: { key, line, value: items, kind: "list" }, next: j };
    }
    return { setting: { key, line, value: dedent(taken), kind: "block" }, next: j };
  }
  if (v.startsWith("[") && v.endsWith("]")) {
    return { setting: { key, line, value: flowList(v).map(unquote), kind: "list" }, next: j };
  }
  return { setting: { key, line, value: unquote(v), kind: "line" }, next: j };
}

/** Parse a scene header's `key=value` attributes. */
function parseAttrs(rest: string): { attrs: Map<string, string>; leftover: string } {
  const attrs = new Map<string, string>();
  const leftover = rest
    .replace(ATTR_RE, (_, k: string, a?: string, b?: string, c?: string, d?: string) => {
      attrs.set(k.toLowerCase(), (a ?? b ?? c ?? d ?? "").trim());
      return " ";
    })
    .trim();
  return { attrs, leftover };
}

function parseBool(value: string): boolean | null {
  const v = value.toLowerCase();
  if (["true", "yes", "1", "on"].includes(v)) return true;
  if (["false", "no", "0", "off"].includes(v)) return false;
  return null;
}

export function parseExplainer(source: string): ParsedExplainer {
  const issues: ExplainerIssue[] = [];
  const err = (line: number | null, message: string) => issues.push({ severity: "error", line, message });
  const warn = (line: number | null, message: string) => issues.push({ severity: "warning", line, message });
  const info = (line: number | null, message: string) => issues.push({ severity: "info", line, message });

  let lines = source.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n");
  // AI drafts often arrive wrapped in a ``` code fence: drop the fence lines, keep the numbering.
  const firstIdx = lines.findIndex((l) => !isBlank(l));
  const lastIdx = lines.length - 1 - [...lines].reverse().findIndex((l) => !isBlank(l));
  if (firstIdx >= 0 && FENCE_RE.test(lines[firstIdx].trim())) {
    lines = [...lines];
    lines[firstIdx] = "";
    if (lastIdx > firstIdx && /^```\s*$/.test(lines[lastIdx].trim())) lines[lastIdx] = "";
    info(firstIdx + 1, "The ``` code fence around the script was ignored.");
  }

  const result = (title: string, pillar: Pillar | null, hook: string | null, scenes: ExplainerScene[]): ParsedExplainer => {
    const hookSec = hook ? Math.max(HOOK_CARD_MIN_SEC, estimateSpeechSec(hook) + 0.4) : 0;
    const estimateSec = Math.round((hookSec + scenes.reduce((n, s) => n + s.estimateSec, 0)) * 10) / 10;
    const spoken = [hook ?? "", ...scenes.map((s) => s.narration)].map((t) => t.replace(/\*/g, ""));
    return {
      title,
      pillar,
      hook,
      scenes,
      issues,
      estimateSec,
      wordCount: spoken.reduce((n, t) => n + countWords(t), 0),
      spokenChars: spoken.reduce((n, t) => n + t.length, 0),
      ok: !issues.some((i) => i.severity === "error"),
    };
  };

  if (firstIdx < 0) {
    err(null, "The script is empty. Start with front matter: a --- line, then title: and pillar:.");
    return result("", null, null, []);
  }

  // ---- Front matter
  let i = lines.findIndex((l) => !isBlank(l));
  let title = "";
  let pillar: Pillar | null = null;
  let hook: string | null = null;
  const front = new Map<string, number>();

  if (lines[i].trim() === "---") {
    i++;
    for (; i < lines.length; i++) {
      const raw = lines[i];
      const ln = i + 1;
      if (raw.trim() === "---") {
        i++;
        break;
      }
      if (SCENE_RE.test(raw.trim())) break;
      if (isBlank(raw) || raw.trim().startsWith("#")) continue;
      const m = KEY_RE.exec(raw.trim());
      if (!m) {
        err(ln, `"${raw.trim()}" isn't a setting. Front matter lines look like \`title: Your title\`.`);
        continue;
      }
      const key = m[1].toLowerCase();
      const value = unquote(m[2] ?? "");
      if (!(FRONT_KEYS as readonly string[]).includes(key)) {
        warn(ln, `\`${m[1]}\` isn't a front matter setting and is ignored.${didYouMean(key, FRONT_KEYS)}`);
        continue;
      }
      if (front.has(key)) warn(ln, `\`${key}\` is set twice; this one (line ${ln}) is used.`);
      front.set(key, ln);
      if (key === "title") title = value;
      else if (key === "hook") hook = value || null;
      else if (key === "pillar") {
        const p = value.toLowerCase().replace(/[\s_]+/g, "-");
        if ((PILLARS as readonly string[]).includes(p)) pillar = p as Pillar;
        else err(ln, `Unknown pillar "${value}". Use one of: ${PILLARS.join(", ")}.${didYouMean(p, PILLARS)}`);
      }
    }
  } else if (!SCENE_RE.test(lines[i].trim())) {
    err(i + 1, "Scripts start with front matter: a --- line, then title: and pillar:.");
    // Skip to the first scene so scene checks still run.
    while (i < lines.length && !SCENE_RE.test(lines[i].trim())) i++;
  } else {
    err(i + 1, "Add front matter before the first scene: a --- line, then title: and pillar:.");
  }

  if (!title) err(front.get("title") ?? 1, "Add a title, e.g. `title: How WhatsApp delivers your message`.");
  else if (title.length > 100) warn(front.get("title")!, `The title is ${title.length} characters; keep it under 100.`);
  if (!pillar && !front.has("pillar")) err(1, `Add a pillar: ${PILLARS.join(", ")}.`);
  if (!hook) {
    warn(front.get("hook") ?? 1, "Add a hook: the first 2 seconds decide whether people keep watching.");
  } else if (hook.length > 90) {
    warn(front.get("hook")!, `The hook is ${hook.length} characters; under 90 reads at a glance.`);
  }

  // ---- Text between front matter and the first scene
  const strayStart = i;
  while (i < lines.length && !SCENE_RE.test(lines[i].trim())) i++;
  const stray = lines.slice(strayStart, i).findIndex((l) => !isBlank(l) && !l.trim().startsWith("//"));
  if (stray >= 0 && front.size) {
    err(strayStart + stray + 1, "This text isn't in a scene. Start a scene with a `---scene type=...` line above it.");
  }

  // ---- Scenes
  const scenes: ExplainerScene[] = [];
  while (i < lines.length) {
    const header = lines[i].trim();
    const headerLine = i + 1;
    i++;
    const bodyStart = i;
    while (i < lines.length && !SCENE_RE.test(lines[i].trim())) i++;
    const body: Body = { start: bodyStart + 1, lines: lines.slice(bodyStart, i) };
    const scene = parseScene(header, headerLine, body, scenes.length + 1, { err, warn });
    if (scene) scenes.push(scene);
  }

  // ---- Whole-script checks
  if (scenes.length === 0) {
    err(null, "Add at least one scene: a `---scene type=title` line, then the narration under it.");
    return result(title, pillar, hook, scenes);
  }
  const outros = scenes.filter((s) => s.type === "outro");
  for (const o of outros) {
    if (o !== scenes[scenes.length - 1]) err(o.sourceLine, "The outro must be the last scene.");
  }
  if (outros.length === 0) {
    const last = lines.length;
    info(null, "No outro scene, so the brand outro is added at the end automatically.");
    scenes.push({
      index: scenes.length + 1,
      type: "outro",
      clip: false,
      clipHook: null,
      narration: OUTRO_NARRATION,
      sourceLine: last,
      auto: true,
      estimateSec: OUTRO_SEC,
    });
  }
  const content = scenes.filter((s) => s.type !== "outro");
  if (content.length === 0) err(null, "Add at least one scene before the outro.");
  if (content.length > MAX_SCENES) {
    warn(null, `${content.length} scenes is a lot for a short video; ${MAX_SCENES} or fewer keeps the pace up.`);
  }

  const parsed = result(title, pillar, hook, scenes);
  const sec = parsed.estimateSec;
  if (sec > HARD_MAX_SEC) {
    err(null, `About ${Math.round(sec)} s long: over X's 2:20 limit. Cut it below ${TARGET_MAX_SEC} s.`);
  } else if (sec > TARGET_MAX_SEC) {
    warn(null, `About ${Math.round(sec)} s long; aim for ${TARGET_MIN_SEC}–${TARGET_MAX_SEC} s so people watch to the end.`);
  } else if (sec < TARGET_MIN_SEC && content.length > 0) {
    info(null, `About ${Math.round(sec)} s long; ${TARGET_MIN_SEC}–${TARGET_MAX_SEC} s is the target, but short is fine.`);
  }
  parsed.ok = !issues.some((x) => x.severity === "error");
  return parsed;
}

function parseScene(
  header: string,
  headerLine: number,
  body: Body,
  index: number,
  report: { err: (l: number | null, m: string) => void; warn: (l: number | null, m: string) => void },
): ExplainerScene | null {
  const { err, warn } = report;
  const { attrs, leftover } = parseAttrs(SCENE_RE.exec(header)![1]);
  if (leftover) warn(headerLine, `"${leftover}" on the scene line is ignored. Settings there look like \`type=callout\`.`);

  const typeRaw = attrs.get("type")?.toLowerCase() ?? "";
  if (!typeRaw) {
    err(headerLine, `Scene ${index} needs a type, e.g. \`---scene type=callout\`. Types: ${SCENE_TYPES.join(", ")}.`);
  } else if (!(SCENE_TYPES as readonly string[]).includes(typeRaw)) {
    err(headerLine, `Unknown scene type \`${typeRaw}\`.${didYouMean(typeRaw, SCENE_TYPES) || ` Types: ${SCENE_TYPES.join(", ")}.`}`);
  }
  const type: SceneType = (SCENE_TYPES as readonly string[]).includes(typeRaw) ? (typeRaw as SceneType) : "callout";
  const known = (SCENE_TYPES as readonly string[]).includes(typeRaw);

  let clip = false;
  if (attrs.has("clip")) {
    const b = parseBool(attrs.get("clip")!);
    if (b === null) err(headerLine, `clip=${attrs.get("clip")} should be clip=true or clip=false.`);
    clip = Boolean(b);
  }
  const clipHook = attrs.get("cliphook")?.trim() || null;
  if (clipHook && !clip) warn(headerLine, "clipHook only matters on a scene with clip=true.");
  for (const k of attrs.keys()) {
    if (!["type", "clip", "cliphook"].includes(k)) {
      warn(headerLine, `\`${k}=\` isn't a scene line setting and is ignored.${didYouMean(k, ["type", "clip", "clipHook"])}`);
    }
  }
  if (clip && type === "outro") err(headerLine, "The outro can't start a snippet (clip=true).");

  // ---- Settings at the top, then narration
  const spec = SPECS[type];
  const settings = new Map<string, Setting>();
  let j = 0;
  while (j < body.lines.length) {
    const l = body.lines[j];
    if (isBlank(l) || l.trim().startsWith("//")) {
      j++;
      continue;
    }
    const m = KEY_RE.exec(l.trimStart());
    const key = m && known ? canonicalKey(m[1], spec) : null;
    if (!m || !key) {
      // A key-like first line that is probably a mistyped or misplaced setting: say it will be read aloud.
      if (m && known) {
        const near = closest(m[1], Object.keys(spec.keys));
        const elsewhere = ALL_SCENE_KEYS.find((k) => k.toLowerCase() === m[1].toLowerCase());
        if (near || elsewhere) {
          const valid = Object.keys(spec.keys);
          warn(
            body.start + j,
            `\`${m[1]}\` isn't a setting for a ${type} scene, so this line will be read aloud.` +
              (near ? ` Did you mean \`${near}\`?` : "") +
              (valid.length ? ` Settings for ${type}: ${valid.join(", ")}.` : ` ${type} scenes have no settings.`),
          );
        }
      }
      break;
    }
    const { setting, next } = readValue(body, j, key, m[2] ?? "");
    if (settings.has(key)) warn(setting.line, `\`${key}\` is set twice in this scene; this one is used.`);
    settings.set(key, setting);
    j = next;
  }

  const narrationLines = body.lines.slice(j).filter((l) => !l.trim().startsWith("//"));
  const narration = narrationLines.join(" ").replace(/\s+/g, " ").trim();
  const narrationLine = body.start + j + body.lines.slice(j).findIndex((l) => !isBlank(l) && !l.trim().startsWith("//"));

  const scene: ExplainerScene = { index, type, clip, clipHook, narration, sourceLine: headerLine, estimateSec: 0 };
  if (!known) scene.invalidType = typeRaw;

  // ---- Typed values
  const asText = (key: string): string | undefined => {
    const s = settings.get(key);
    if (!s) return undefined;
    if (Array.isArray(s.value)) {
      err(s.line, `\`${key}\` takes one line of text, not a list.`);
      return undefined;
    }
    return s.value;
  };
  const asList = (key: string, min: number, max: number): string[] | undefined => {
    const s = settings.get(key);
    if (!s) return undefined;
    let items: string[];
    if (Array.isArray(s.value)) items = s.value;
    else if (s.value.includes("|")) items = s.value.split("|").map((x) => x.trim());
    else {
      err(s.line, `\`${key}\` needs a list: put each item on its own line starting with "- ".`);
      return undefined;
    }
    if (items.some((x) => !x)) err(s.line, `\`${key}\` has an empty item.`);
    items = items.filter(Boolean);
    if (items.length < min || items.length > max) {
      err(s.line, `\`${key}\` has ${items.length} item${items.length === 1 ? "" : "s"}; use ${min}–${max}.`);
    }
    return items;
  };

  if (known) {
    for (const r of spec.required) {
      if (!settings.has(r)) {
        const kind = spec.keys[r];
        const example = kind === "list" ? `${r}:\n  - First\n  - Second` : kind === "block" ? `${r}: |\n  ...` : `${r}: ...`;
        err(headerLine, `A ${type} scene needs \`${r}\`, e.g.\n${example}`);
      }
    }
  }

  switch (type) {
    case "title":
      scene.text = asText("text");
      if (!scene.text && !narration) err(headerLine, "A title scene needs narration (its first sentence becomes the big text).");
      break;
    case "callout": {
      scene.text = asText("text");
      if (scene.text && scene.text.length > 60) {
        warn(settings.get("text")!.line, `Callout text is ${scene.text.length} characters; under 60 pops best.`);
      }
      break;
    }
    case "diagram": {
      const raw = asText("nodes");
      if (raw !== undefined) {
        const nodes = raw.split(/\s*(?:->|→|=>)\s*/).map((n) => n.trim());
        const line = settings.get("nodes")!.line;
        if (nodes.some((n) => !n)) err(line, "A diagram node is empty. Write nodes like `A -> B -> C`.");
        scene.nodes = nodes.filter(Boolean);
        if (scene.nodes.length < 2 || scene.nodes.length > 5) {
          err(line, `The diagram has ${scene.nodes.length} node${scene.nodes.length === 1 ? "" : "s"}; use 2–5, joined with ->.`);
        }
        const long = scene.nodes.find((n) => n.length > 24);
        if (long) warn(line, `"${long}" is long for a diagram box; under 24 characters stays readable.`);
      }
      break;
    }
    case "code": {
      const langRaw = asText("lang")?.toLowerCase();
      if (langRaw !== undefined) {
        const lang = LANG_ALIASES[langRaw] ?? langRaw;
        if ((CODE_LANGS as readonly string[]).includes(lang)) scene.lang = lang;
        else {
          warn(settings.get("lang")!.line, `\`${langRaw}\` isn't highlighted yet, so it shows as plain text. Supported: ${CODE_LANGS.join(", ")}.`);
          scene.lang = "text";
        }
      }
      const code = asText("code");
      const s = settings.get("code");
      if (s && code !== undefined) {
        if (!code.trim()) {
          err(s.line, "The code is empty. Write `code: |`, then the code on the next lines, indented by two spaces.");
        } else {
          scene.code = code;
          const codeLines = code.split("\n");
          if (codeLines.length > CODE_MAX_LINES) {
            err(s.line, `The code has ${codeLines.length} lines; at most ${CODE_MAX_LINES} stay readable on a phone. Split it over two scenes.`);
          }
          const widest = Math.max(...codeLines.map((l) => l.replace(/\t/g, "  ").length));
          if (widest > CODE_MAX_CHARS) {
            err(s.line, `A code line is ${widest} characters wide; at most ${CODE_MAX_CHARS} fit across a phone. Break it up.`);
          } else if (widest > CODE_COMFORT_CHARS) {
            warn(s.line, `A code line is ${widest} characters wide, so the code is drawn smaller. ${CODE_COMFORT_CHARS} or fewer reads best.`);
          }
        }
      }
      break;
    }
    case "stat":
      scene.value = asText("value");
      scene.label = asText("label");
      if (scene.value && scene.value.length > 12) {
        warn(settings.get("value")!.line, `"${scene.value}" is long for a big number; 12 characters or fewer.`);
      }
      break;
    case "compare":
      scene.left = asText("left");
      scene.right = asText("right");
      scene.leftItems = asList("leftItems", 1, 4);
      scene.rightItems = asList("rightItems", 1, 4);
      break;
    case "list":
      scene.items = asList("items", 2, 5);
      break;
    case "outro":
      if (narration) warn(narrationLine, `The outro has fixed narration ("${OUTRO_NARRATION}"), so these lines are not read.`);
      scene.narration = OUTRO_NARRATION;
      break;
  }

  if (type !== "outro") {
    if (!narration && type !== "title") {
      err(headerLine, `Scene ${index} (${type}) has no narration: add the lines the narrator reads under the settings.`);
    } else if (narration && !/[\p{L}\p{N}]/u.test(narration.replace(/\*/g, ""))) {
      err(narrationLine, `Scene ${index} narration "${narration}" has no words to read aloud. Write a sentence for the narrator.`);
    }
    const words = countWords(narration);
    if (words > 60) warn(narrationLine, `Scene ${index} narration is ${words} words (~${Math.round(words / WORDS_PER_SEC)} s); split it so the picture changes more often.`);
    if (EMOJI_RE.test(narration)) {
      warn(narrationLine, "Emoji in narration are read out oddly or skipped. Put them in on-screen text instead.");
    }
  }

  scene.estimateSec = type === "outro" ? OUTRO_SEC : Math.max(estimateSpeechSec(narration) + SCENE_PAD_SEC, spec.minSec(scene));
  scene.estimateSec = Math.round(scene.estimateSec * 10) / 10;
  return scene;
}
