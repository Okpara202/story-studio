import type { SceneType } from "./types.ts";

export const EXPLAINER_EXAMPLE = `---
title: How WhatsApp delivers your message
pillar: how-it-works
hook: "Your message travels through 3 places before it reaches your friend."
---scene type=title
WhatsApp messages don't go straight to your friend's phone.
---scene type=diagram
nodes: Your phone -> WhatsApp server -> Friend's phone
When you hit send, your phone encrypts the message and sends it to WhatsApp's server.
---scene type=callout clip=true
text: End-to-end encrypted
Only your friend's phone holds the key to read it. Not even WhatsApp can.
---scene type=code
lang: js
code: |
  const msg = encrypt("hi", key);
Here's the idea in code.
---scene type=stat
value: 2 ticks
label: Delivered to their phone
Two grey ticks mean it arrived. Blue means they read it.
---scene type=outro`;

/** What a new explainer starts with: the front matter to fill in and one scene. */
export const EXPLAINER_STARTER = `---
title:
pillar: how-it-works
hook:
---scene type=title
`;

/** Inserted by the editor's "Add scene" picker. */
export const SCENE_SNIPPETS: Record<SceneType, string> = {
  title: "---scene type=title\nThe opening line the narrator reads.",
  callout: "---scene type=callout\ntext: One key phrase\nWhat the narrator says about it.",
  diagram: "---scene type=diagram\nnodes: First -> Second -> Third\nWalk through the steps; each box appears as you name it.",
  code: '---scene type=code\nlang: js\ncode: |\n  const greeting = "hello";\n  console.log(greeting);\nWhat this code does, in plain words.',
  stat: "---scene type=stat\nvalue: 2 billion\nlabel: What the number means\nWhy this number matters.",
  compare: "---scene type=compare\nleft: Option A\nright: Option B\nleftItems:\n  - A point\n  - Another point\nrightItems:\n  - A point\n  - Another point\nHow the two differ.",
  list: "---scene type=list\nitems:\n  - First item\n  - Second item\n  - Third item\nIntroduce the list; items appear one by one.",
  outro: "---scene type=outro",
};

export const SCENE_DESCRIPTIONS: Record<SceneType, string> = {
  title: "Big bold opening text",
  callout: "One key phrase that pops in",
  diagram: "Boxes joined by arrows, revealed as you speak",
  code: "Highlighted code, line by line",
  stat: "One big number with a label",
  compare: "Two columns, A vs B",
  list: "2–5 items, one by one",
  outro: "Brand outro (added automatically if missing)",
};

export const EXPLAINER_CHEATSHEET: { code: string; note: string }[] = [
  { code: "---", note: "Front matter opens: title:, pillar: (how-it-works, naija-tech, dev-corner), hook:" },
  { code: "---scene type=callout", note: "Starts a scene. Types: title, callout, diagram, code, stat, compare, list, outro" },
  { code: "clip=true", note: "On the scene line: a snippet starts here. clipHook=\"...\" sets its hook card" },
  { code: "text: Free", note: "Settings come first, one per line, and only the ones that scene type knows" },
  { code: "code: |", note: "Multi-line value: the next lines, indented by two spaces" },
  { code: "items:\n  - One", note: "A list: each item on its own line starting with -" },
  { code: "*word*", note: "Emphasis in narration: shown in the accent colour in captions" },
  { code: "// note", note: "A comment line, never read aloud" },
];
