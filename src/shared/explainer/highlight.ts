/**
 * Code colouring for the code template (worker and preview route; server only).
 * Shiki's fine-grained build: only the languages the script format allows, and
 * the JavaScript regex engine, so no WASM and a small footprint.
 */

export interface CodeToken {
  text: string;
  /** CSS colour. */
  color: string;
}

type Highlighter = {
  codeToTokensBase(code: string, opts: { lang: string; theme: string }): { content: string; color?: string }[][];
};

const THEME = "github-dark-default";
/** Script `lang:` value -> Shiki grammar. */
const GRAMMAR: Record<string, string> = {
  js: "javascript",
  ts: "typescript",
  jsx: "jsx",
  tsx: "tsx",
  json: "json",
  bash: "bash",
  html: "html",
  css: "css",
  python: "python",
  sql: "sql",
};

let highlighter: Promise<Highlighter> | null = null;

function load(): Promise<Highlighter> {
  highlighter ??= (async () => {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([
      import("shiki/core"),
      import("shiki/engine/javascript"),
    ]);
    return (await createHighlighterCore({
      themes: [import("@shikijs/themes/github-dark-default")],
      langs: [
        import("@shikijs/langs/javascript"),
        import("@shikijs/langs/typescript"),
        import("@shikijs/langs/jsx"),
        import("@shikijs/langs/tsx"),
        import("@shikijs/langs/json"),
        import("@shikijs/langs/bash"),
        import("@shikijs/langs/html"),
        import("@shikijs/langs/css"),
        import("@shikijs/langs/python"),
        import("@shikijs/langs/sql"),
      ],
      engine: createJavaScriptRegexEngine(),
    })) as unknown as Highlighter;
  })();
  return highlighter;
}

/** One array of coloured tokens per line. Unknown languages (and failures) come back uncoloured. */
export async function highlightCode(code: string, lang: string, plainColor: string): Promise<CodeToken[][]> {
  const lines = code.replace(/\t/g, "  ").split("\n");
  const grammar = GRAMMAR[lang];
  if (grammar) {
    try {
      const tokens = (await load()).codeToTokensBase(lines.join("\n"), { lang: grammar, theme: THEME });
      return tokens.map((line) => line.map((t) => ({ text: t.content, color: t.color ?? plainColor })));
    } catch {
      // Fall through to plain text: colour is nice to have, never worth a failed render.
    }
  }
  return lines.map((l) => [{ text: l, color: plainColor }]);
}
