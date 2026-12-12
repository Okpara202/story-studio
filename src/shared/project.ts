import { modeOf, type JobFile, type ProjectMode } from "./job.ts";
import { parseScript } from "./script/parse.ts";
import { estimateStorySec } from "./timing.ts";
import { parseExplainer } from "./explainer/parse.ts";
import type { Pillar } from "./explainer/types.ts";

/** What listings and checks need from a script, whichever mode wrote it. */
export interface ScriptInfo {
  mode: ProjectMode;
  title: string;
  sceneCount: number;
  /** Story: spoken lines. Explainer: narrated scenes. */
  lineCount: number;
  estimateSec: number;
  firstLine: string | null;
  /** Error messages, first one first. */
  errors: string[];
  /** Explainer only. */
  pillar: Pillar | null;
}

export function scriptInfo(mode: ProjectMode, script: string): ScriptInfo {
  if (mode === "explainer") {
    const p = parseExplainer(script);
    const errors = p.issues.filter((i) => i.severity === "error");
    // An empty draft shouldn't look broken in listings; the editor shows what's missing.
    return {
      mode,
      title: p.title,
      sceneCount: p.scenes.filter((s) => !s.auto).length,
      lineCount: p.scenes.filter((s) => s.narration && s.type !== "outro").length,
      estimateSec: p.estimateSec,
      firstLine: p.hook ?? p.scenes.find((s) => s.narration && s.type !== "outro")?.narration ?? null,
      errors: errors.map((e) => (e.line ? `Line ${e.line}: ${e.message}` : e.message)),
      pillar: p.pillar,
    };
  }
  const s = parseScript(script);
  const lines = s.scenes.flatMap((sc) => sc.lines);
  return {
    mode,
    title: s.title,
    sceneCount: s.scenes.length,
    lineCount: lines.length,
    estimateSec: estimateStorySec(s.scenes),
    firstLine: lines[0]?.text ?? null,
    errors: s.issues.filter((i) => i.severity === "error").map((e) => e.message),
    pillar: null,
  };
}

export const jobInfo = (job: Pick<JobFile, "mode" | "script">) => scriptInfo(modeOf(job), job.script);
