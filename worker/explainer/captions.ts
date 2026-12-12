import type { CaptionGroup } from "../../src/shared/explainer/words.ts";
import { assTime } from "../lib/ass.ts";

/**
 * Word-by-word captions as ASS subtitles (burned in by libass). Every state of a
 * group (word 1 lit, word 2 lit, ...) is its own event with the same text and
 * layout; only colours change, so nothing jumps. Not \k karaoke: that only
 * sweeps colour, it can't keep emphasised words in their own colour.
 */

export interface CaptionLook {
  width: number;
  height: number;
  font: string;
  fontSize: number;
  /** Bottom edge of the caption block, from the bottom of the frame. */
  marginBottom: number;
  marginSide: number;
  text: string;
  active: string;
  emphasis: string;
}

/** "#38BDF8" -> "&H00F8BD38" (ASS is alpha, blue, green, red). */
export function assColor(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const [r, g, b] = m ? [m[1].slice(0, 2), m[1].slice(2, 4), m[1].slice(4, 6)] : ["FF", "FF", "FF"];
  return `&H00${b}${g}${r}`.toUpperCase();
}

/** Characters ASS reads as markup become look-alikes. */
const safe = (s: string) => s.replace(/\\/g, "/").replace(/\{/g, "(").replace(/\}/g, ")");

export function buildWordAss(groups: CaptionGroup[], look: CaptionLook): string {
  const style = [
    "Word", look.font, look.fontSize,
    assColor(look.text), assColor(look.text), "&H00000000", "&H96000000",
    -1, 0, 0, 0, 100, 100, 0, 0,
    1, 5, 2,
    2, look.marginSide, look.marginSide, look.marginBottom, 1,
  ].join(",");
  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${look.width}`,
    `PlayResY: ${look.height}`,
    // Line breaks are chosen by the grouping, not by libass.
    "WrapStyle: 2",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: ${style}`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  const events: string[] = [];
  for (const g of groups) {
    g.words.forEach((_, active) => {
      const start = active === 0 ? g.start : g.words[active].start;
      const end = active === g.words.length - 1 ? g.end : g.words[active + 1].start;
      if (end - start < 0.01) return;
      const body = g.words
        .map((w, k) => {
          const colour = k === active ? look.active : w.emphasis ? look.emphasis : look.text;
          const sep = k === 0 ? "" : g.breaks.includes(k) ? "\\N" : " ";
          return `${sep}{\\c${assColor(colour)}}${safe(w.text)}`;
        })
        .join("");
      // The group pops in slightly when it first appears.
      const pop = active === 0 ? "{\\fscx88\\fscy88\\t(0,90,\\fscx100\\fscy100)}" : "";
      events.push(`Dialogue: 0,${assTime(start)},${assTime(end)},Word,,0,0,0,,${pop}${body}`);
    });
  }
  return [...header, ...events, ""].join("\n");
}
