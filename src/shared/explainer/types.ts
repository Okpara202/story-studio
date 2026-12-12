export const PILLARS = ["how-it-works", "naija-tech", "dev-corner"] as const;
export type Pillar = (typeof PILLARS)[number];

export const PILLAR_LABELS: Record<Pillar, string> = {
  "how-it-works": "How it works",
  "naija-tech": "Naija tech",
  "dev-corner": "Dev corner",
};

export const SCENE_TYPES = ["title", "callout", "diagram", "code", "stat", "compare", "list", "outro"] as const;
export type SceneType = (typeof SCENE_TYPES)[number];

export type ExplainerSeverity = "error" | "warning" | "info";

export interface ExplainerIssue {
  severity: ExplainerSeverity;
  /** 1-based source line, or null when the issue concerns the whole script. */
  line: number | null;
  message: string;
}

export interface ExplainerScene {
  /** 1-based scene number. */
  index: number;
  type: SceneType;
  /** Starts a standalone snippet. */
  clip: boolean;
  /** Hook card text for the snippet this scene starts (null: its first sentence). */
  clipHook: string | null;
  /** What the narrator reads, whitespace-normalised. `*word*` marks emphasis. */
  narration: string;
  /** 1-based line of the `---scene` header (of the last line for an automatic outro). */
  sourceLine: number;
  /** The type as written when it isn't a known one ("" if missing); `type` is then only a fallback. */
  invalidType?: string;
  /** True for the outro added because the script had none. */
  auto?: boolean;
  /** On-screen phrase (callout; optional big text for title). */
  text?: string;
  /** Diagram boxes, in order. */
  nodes?: string[];
  lang?: string;
  code?: string;
  value?: string;
  label?: string;
  left?: string;
  right?: string;
  leftItems?: string[];
  rightItems?: string[];
  items?: string[];
  /** Estimated seconds on screen, before real audio exists. */
  estimateSec: number;
}

export interface ParsedExplainer {
  title: string;
  pillar: Pillar | null;
  hook: string | null;
  scenes: ExplainerScene[];
  issues: ExplainerIssue[];
  /** Estimated length of the finished video, hook card and outro included. */
  estimateSec: number;
  /** Words the narrator reads (hook, scenes, outro). */
  wordCount: number;
  /** Characters sent to the voice service, for free-tier estimates. */
  spokenChars: number;
  /** True when there are no error-level issues. */
  ok: boolean;
}
