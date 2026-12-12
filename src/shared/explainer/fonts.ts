import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { CODE_FONT, TEXT_FONT } from "./el.ts";

export { CODE_FAMILY, CODE_FONT, TEXT_FAMILY, TEXT_FONT } from "./el.ts";

/**
 * Fonts for Satori (Node only: the worker and the app's preview route).
 * Inter for text and JetBrains Mono for code, both OFL, from @fontsource as WOFF
 * (Satori can't read WOFF2).
 *
 * Each subset needs its own font name: with one name Satori only uses the first
 * file and draws "NO GLYPH" for ₦ instead of falling back to latin-ext.
 */
export type FontWeight = 400 | 600 | 700 | 800 | 900;
export interface SatoriFont {
  name: string;
  data: Buffer;
  weight: FontWeight;
  style: "normal";
}

const require = createRequire(import.meta.url);

/** Absolute path of a @fontsource WOFF file. */
export function fontFile(pkg: "inter" | "jetbrains-mono", subset: "latin" | "latin-ext", weight: number): string {
  return path.join(packageDir(`@fontsource/${pkg}`), "files", `${pkg}-${subset}-${weight}-normal.woff`);
}

/**
 * Where a package lives. Inside a Next.js bundle require.resolve returns a module
 * number instead of a path, so fall back to the app's node_modules (where Vercel's
 * file tracing puts these fonts, see next.config.ts).
 */
function packageDir(pkg: string): string {
  try {
    const resolved: unknown = require.resolve(`${pkg}/package.json`);
    if (typeof resolved === "string") return path.dirname(resolved);
  } catch {
    // Fall through.
  }
  return path.join(process.cwd(), "node_modules", ...pkg.split("/"));
}

let cache: Promise<SatoriFont[]> | null = null;

export function loadFonts(): Promise<SatoriFont[]> {
  cache ??= (async () => {
    const out: SatoriFont[] = [];
    const add = async (pkg: "inter" | "jetbrains-mono", name: string, weights: FontWeight[]) => {
      for (const [subset, suffix] of [["latin", ""], ["latin-ext", " Ext"]] as const) {
        for (const weight of weights) {
          out.push({ name: `${name}${suffix}`, data: await readFile(fontFile(pkg, subset, weight)), weight, style: "normal" });
        }
      }
    };
    await add("inter", TEXT_FONT, [400, 600, 800, 900]);
    await add("jetbrains-mono", CODE_FONT, [400, 700]);
    return out;
  })();
  return cache;
}
