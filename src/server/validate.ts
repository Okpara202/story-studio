import { PROJECT_MODES, type ProjectMode, type Snippet, type StyleSettings } from "../shared/job.ts";
import { MAX_SNIPPETS, SNIPPET_NAME_MAX } from "../shared/snippets.ts";
import { DEFAULT_BRAND, type Brand } from "../shared/explainer/brand.ts";
import { PILLARS } from "../shared/explainer/types.ts";
import { voiceById } from "../shared/voices.ts";

/**
 * Server Actions are public HTTP endpoints, so every input from the browser
 * is checked here before it reaches storage.
 */
export class ValidationError extends Error {}

const MAX_SCRIPT_CHARS = 200_000;

export function str(value: unknown, name: string, max: number): string {
  if (typeof value !== "string") throw new ValidationError(`${name} must be text`);
  if (value.length > max) throw new ValidationError(`${name} is too long (max ${max} characters)`);
  return value;
}

export function sceneNo(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 999) {
    throw new ValidationError("Invalid scene number");
  }
  return value;
}

export function script(value: unknown): string {
  return str(value, "Script", MAX_SCRIPT_CHARS);
}

export function mode(value: unknown): ProjectMode {
  if (!PROJECT_MODES.includes(value as ProjectMode)) throw new ValidationError("Invalid mode");
  return value as ProjectMode;
}

export function voices(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ValidationError("Voices must be an object");
  const entries = Object.entries(value);
  if (entries.length > 100) throw new ValidationError("Too many characters");
  return Object.fromEntries(entries.map(([k, v]) => [str(k, "Speaker", 60), str(v, "Voice", 100)]));
}

export function snippets(value: unknown): Snippet[] {
  if (!Array.isArray(value)) throw new ValidationError("Snippets must be a list");
  if (value.length > MAX_SNIPPETS) throw new ValidationError(`At most ${MAX_SNIPPETS} snippets`);
  return value.map((s: Partial<Snippet>) => {
    const id = str(s?.id, "Snippet id", 12);
    if (!/^[a-z0-9]{4,12}$/.test(id)) throw new ValidationError("Invalid snippet id");
    return {
      id,
      name: str(s.name, "Snippet name", SNIPPET_NAME_MAX).trim() || "Snippet",
      from: sceneNo(s.from),
      to: sceneNo(s.to),
    };
  });
}

function num(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new ValidationError(`${name} must be a number between ${min} and ${max}`);
  }
  return value;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

function color(value: unknown, name: string): string {
  const s = str(value, name, 7);
  if (!HEX.test(s)) throw new ValidationError(`${name} must be a colour like #38BDF8`);
  return s.toUpperCase();
}

/** Tech in 60s brand settings. Colours other than the accents and emphasis stay the defaults. */
export function brand(value: unknown): Brand {
  const v = value as Brand;
  if (!v || typeof v !== "object" || !v.accents || !v.music || !v.pronunciations || typeof v.pronunciations !== "object") {
    throw new ValidationError("Invalid brand settings");
  }
  const voice = str(v.voice, "Voice", 100);
  if (!voiceById(voice)) throw new ValidationError("Unknown voice");
  const entries = Object.entries(v.pronunciations);
  if (entries.length > 200) throw new ValidationError("At most 200 pronunciations");
  const musicFile = v.music.file === null ? null : str(v.music.file, "Music file", 200);
  if (musicFile !== null && !musicFile.startsWith("settings/music/")) throw new ValidationError("Invalid music file");
  const logo = v.logo === null ? null : str(v.logo, "Logo", 200);
  if (logo !== null && !/^settings\/brand\/logo\.(png|jpg|webp)$/.test(logo)) throw new ValidationError("Invalid logo file");
  const handle = str(v.handle, "Handle", 40).trim();
  return {
    ...DEFAULT_BRAND,
    name: str(v.name, "Brand name", 40).trim() || DEFAULT_BRAND.name,
    handle,
    colors: { ...DEFAULT_BRAND.colors, emphasis: color(v.colors?.emphasis ?? DEFAULT_BRAND.colors.emphasis, "Emphasis colour") },
    accents: Object.fromEntries(PILLARS.map((p) => [p, color(v.accents[p], `${p} colour`)])) as Brand["accents"],
    voice,
    pronunciations: Object.fromEntries(
      entries.map(([k, s]) => {
        const key = str(k, "Written form", 40).trim();
        if (!key || /\s/.test(key)) throw new ValidationError(`"${key}" must be one word or symbol`);
        return [key, str(s, "Spoken form", 80).trim()];
      }),
    ),
    readHook: Boolean(v.readHook),
    music: { file: musicFile, volumeDb: num(v.music.volumeDb, "Music level", -40, -6) },
    logo,
    square: Boolean(v.square),
    snippets: Boolean(v.snippets),
  };
}

export function style(value: unknown): StyleSettings {
  const v = value as StyleSettings;
  if (!v || typeof v !== "object" || !v.music || !v.captions) throw new ValidationError("Invalid style settings");
  const musicFile = v.music.file === null ? null : str(v.music.file, "Music file", 200);
  if (musicFile !== null && !musicFile.startsWith("settings/music/")) throw new ValidationError("Invalid music file");
  return {
    artStyle: str(v.artStyle, "Art style", 1000),
    narratorVoice: str(v.narratorVoice, "Narrator voice", 100),
    music: { file: musicFile, volumeDb: num(v.music.volumeDb, "Music level", -40, 0) },
    captions: {
      enabled: Boolean(v.captions.enabled),
      font: str(v.captions.font, "Caption font", 60),
    },
  };
}
