/**
 * A tiny element tree for Satori (no JSX: the worker's .ts files run directly in
 * Node). The worker rasterises these trees into video layers; the app turns the
 * same trees into scene preview images.
 */
export interface El {
  type: string;
  props: { style?: Record<string, unknown>; children?: unknown; src?: string; width?: number; height?: number };
}

type Child = El | string | null | undefined | false;

/** Font names as loaded for Satori (see fonts.ts): each subset is its own name. */
export const TEXT_FONT = "Inter";
export const CODE_FONT = "JetBrains Mono";
export const TEXT_FAMILY = `${TEXT_FONT}, ${TEXT_FONT} Ext`;
export const CODE_FAMILY = `${CODE_FONT}, ${CODE_FONT} Ext, ${TEXT_FONT} Ext`;

/** Element helper. Satori needs an explicit display on any div with several children. */
export function h(style: Record<string, unknown>, ...children: Child[]): El {
  const kids = children.filter((c): c is El | string => Boolean(c));
  return { type: "div", props: { style: { display: "flex", ...style }, children: kids.length === 1 ? kids[0] : kids } };
}

/** An image from a data: URL (Satori can't fetch files). */
export function img(src: string, width: number, height: number, style: Record<string, unknown> = {}): El {
  return { type: "img", props: { src, width, height, style: { width, height, ...style } } };
}
