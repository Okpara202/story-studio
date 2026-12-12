import { PILLARS, type Pillar } from "./types.ts";
import type { Pronunciations } from "./words.ts";

/**
 * The "Tech in 60 seconds" look and sound. These are the typed defaults; the
 * owner's changes are saved in settings/explainer.json (settings page) and
 * snapshotted into the job when Generate is pressed, like the story style.
 */
export interface Brand {
  name: string;
  /** Shown as a small watermark and on the outro, e.g. "@techin60s". Empty = none. */
  handle: string;
  colors: {
    background: string;
    grid: string;
    text: string;
    muted: string;
    /** Box and card fill. */
    surface: string;
    /** Emphasised (*word*) caption words. */
    emphasis: string;
  };
  accents: Record<Pillar, string>;
  /** Narrator voice id (see src/shared/voices.ts). */
  voice: string;
  /** Written form -> what the narrator says. Captions keep the written form. */
  pronunciations: Pronunciations;
  /** The narrator reads the hook card aloud (otherwise it shows silently for 2 s). */
  readHook: boolean;
  /**
   * Background music, ducked under the narration. In settings: a storage key
   * ("settings/music/x.mp3"); in a job snapshot the worker swaps in a local path.
   */
  music: { file: string | null; volumeDb: number };
  /** Logo shown beside the brand name. Storage key "settings/brand/logo.png" (or .jpg/.webp), or null. */
  logo: string | null;
  /** Also render a 1:1 (1080x1080) version of the full video. */
  square: boolean;
  /** Render a short 9:16 clip from each scene marked clip=true. */
  snippets: boolean;
}

export const DEFAULT_PRONUNCIATIONS: Pronunciations = {
  "Next.js": "Next J S",
  "Node.js": "Node J S",
  SQL: "sequel",
  "2FA": "two F A",
  JSON: "Jason",
  npm: "N P M",
  CLI: "C L I",
  NIN: "N I N",
  BVN: "B V N",
  USSD: "U S S D",
};

export const DEFAULT_BRAND: Brand = {
  name: "Tech in 60 seconds",
  handle: "",
  colors: {
    background: "#0A0E14",
    grid: "rgba(255,255,255,0.045)",
    text: "#F4F6F8",
    muted: "#9AA4B2",
    surface: "#141A23",
    emphasis: "#FBBF24",
  },
  accents: {
    "how-it-works": "#38BDF8",
    "naija-tech": "#22C55E",
    "dev-corner": "#A78BFA",
  },
  voice: "en-NG-AbeoNeural",
  pronunciations: DEFAULT_PRONUNCIATIONS,
  readHook: true,
  music: { file: null, volumeDb: -22 },
  logo: null,
  square: false,
  snippets: true,
};

/** Fill in fields missing from settings saved by an older version. */
export function mergeBrand(saved: Partial<Brand> | null | undefined): Brand {
  const s = saved ?? {};
  return {
    ...DEFAULT_BRAND,
    ...s,
    colors: { ...DEFAULT_BRAND.colors, ...s.colors },
    accents: Object.fromEntries(PILLARS.map((p) => [p, s.accents?.[p] ?? DEFAULT_BRAND.accents[p]])) as Record<Pillar, string>,
    pronunciations: s.pronunciations ?? DEFAULT_BRAND.pronunciations,
    music: { ...DEFAULT_BRAND.music, ...s.music },
  };
}

/** "Next.js = Next J S" lines <-> map, for the settings textarea. */
export function pronunciationsToText(map: Pronunciations): string {
  return Object.entries(map)
    .map(([k, v]) => `${k} = ${v}`)
    .join("\n");
}

export function pronunciationsFromText(text: string): { map: Pronunciations; errors: string[] } {
  const map: Pronunciations = {};
  const errors: string[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const t = line.trim();
    if (!t || t.startsWith("#")) return;
    const eq = t.indexOf("=");
    const k = eq > 0 ? t.slice(0, eq).trim() : "";
    const v = eq > 0 ? t.slice(eq + 1).trim() : "";
    if (!k || !v) errors.push(`Line ${i + 1}: write it as  written = spoken, e.g.  Next.js = Next J S`);
    else if (/\s/.test(k)) errors.push(`Line ${i + 1}: "${k}" has a space; use one word or symbol per line.`);
    else map[k] = v;
  });
  return { map, errors };
}
