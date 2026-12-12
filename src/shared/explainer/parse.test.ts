import { test } from "node:test";
import assert from "node:assert/strict";
import { closest, firstSentence, OUTRO_NARRATION, parseExplainer } from "./parse.ts";
import { EXPLAINER_EXAMPLE } from "./examples.ts";

const errors = (src: string) => parseExplainer(src).issues.filter((i) => i.severity === "error");
const warnings = (src: string) => parseExplainer(src).issues.filter((i) => i.severity === "warning");
const front = "---\ntitle: T\npillar: dev-corner\nhook: A hook\n";

test("the example script parses cleanly", () => {
  const p = parseExplainer(EXPLAINER_EXAMPLE);
  assert.deepEqual(p.issues.filter((i) => i.severity === "error"), []);
  assert.equal(p.title, "How WhatsApp delivers your message");
  assert.equal(p.pillar, "how-it-works");
  assert.equal(p.hook, "Your message travels through 3 places before it reaches your friend.");
  assert.deepEqual(p.scenes.map((s) => s.type), ["title", "diagram", "callout", "code", "stat", "outro"]);
  const [, diagram, callout, code, stat, outro] = p.scenes;
  assert.deepEqual(diagram.nodes, ["Your phone", "WhatsApp server", "Friend's phone"]);
  assert.equal(callout.clip, true);
  assert.equal(callout.text, "End-to-end encrypted");
  assert.equal(code.lang, "js");
  assert.equal(code.code, 'const msg = encrypt("hi", key);');
  // The example itself must not trip any warning.
  assert.deepEqual(p.issues.filter((i) => i.severity === "warning"), []);
  assert.equal(code.narration, "Here's the idea in code.");
  assert.equal(stat.value, "2 ticks");
  assert.equal(stat.label, "Delivered to their phone");
  assert.equal(outro.narration, OUTRO_NARRATION);
  assert.ok(p.ok);
});

test("single-line values are literal: colons, percents and yes stay text", () => {
  const p = parseExplainer(`---\ntitle: Git: the basics\npillar: dev-corner\nhook: yes\n---scene type=stat\nvalue: 50%\nlabel: Saved: on data\nHalf your data, gone.\n`);
  assert.equal(p.title, "Git: the basics");
  assert.equal(p.hook, "yes");
  assert.equal(p.scenes[0].value, "50%");
  assert.equal(p.scenes[0].label, "Saved: on data");
});

test("only known keys at the top are settings; the rest is narration", () => {
  const p = parseExplainer(`${front}---scene type=callout\ntext: Free\nNote: this costs nothing.\n`);
  assert.equal(p.scenes[0].text, "Free");
  assert.equal(p.scenes[0].narration, "Note: this costs nothing.");
  assert.deepEqual(warnings(`${front}---scene type=callout\ntext: Free\nNote: this costs nothing.\n`).filter((w) => w.line === 7), []);
});

test("a known key after narration starts is narration", () => {
  const p = parseExplainer(`${front}---scene type=callout\ntext: Free\nIt is free.\ntext: still talking\n`);
  assert.equal(p.scenes[0].narration, "It is free. text: still talking");
});

test("a misplaced setting warns that it will be read aloud", () => {
  const w = warnings(`${front}---scene type=callout\ntext: Free\nlabel: oops\nSpoken.\n`);
  assert.ok(w.some((x) => x.line === 7 && /isn't a setting for a callout/.test(x.message)), JSON.stringify(w));
});

test("a typo in a setting name suggests the right one", () => {
  const e = errors(`${front}---scene type=callout\ntxt: Free\nSpoken.\n`);
  assert.ok(e.some((x) => /needs `text`/.test(x.message)));
  const w = warnings(`${front}---scene type=callout\ntxt: Free\nSpoken.\n`);
  assert.ok(w.some((x) => /Did you mean `text`/.test(x.message)));
});

test("unknown scene type suggests the closest", () => {
  const e = errors(`${front}---scene type=callot\ntext: x\nSpoken.\n`);
  assert.ok(e.some((x) => x.line === 5 && /Did you mean `callout`/.test(x.message)));
  assert.equal(parseExplainer(`${front}---scene type=callot\ntext: x\nSpoken.\n`).scenes[0].invalidType, "callot");
});

test("lists: dash items, flow lists and pipes", () => {
  const p = parseExplainer(
    `${front}---scene type=list\nitems:\n  - Use Wi-Fi\n  - "Turn off, autoplay"\n\n  - Compress photos\nThree ways to save data.\n` +
      `---scene type=compare\nleft: SMS\nright: WhatsApp\nleftItems: [Costs money, No ticks]\nrightItems: Uses data | Blue ticks\nTwo ways to text.\n`,
  );
  assert.deepEqual(p.scenes[0].items, ["Use Wi-Fi", "Turn off, autoplay", "Compress photos"]);
  assert.equal(p.scenes[0].narration, "Three ways to save data.");
  assert.deepEqual(p.scenes[1].leftItems, ["Costs money", "No ticks"]);
  assert.deepEqual(p.scenes[1].rightItems, ["Uses data", "Blue ticks"]);
  assert.ok(p.ok, JSON.stringify(p.issues));
});

test("list item counts are checked", () => {
  assert.ok(errors(`${front}---scene type=list\nitems:\n  - One\nSpoken.\n`).some((x) => /use 2–5/.test(x.message)));
  assert.ok(errors(`${front}---scene type=list\nitems: One, Two\nSpoken.\n`).some((x) => /needs a list/.test(x.message)));
});

test("code blocks keep indentation and blank lines inside", () => {
  const p = parseExplainer(`${front}---scene type=code\nlang: JavaScript\ncode: |\n  if (a) {\n    go();\n\n  }\nThis is code.\n`);
  assert.equal(p.scenes[0].lang, "js");
  assert.equal(p.scenes[0].code, "if (a) {\n  go();\n\n}");
  assert.equal(p.scenes[0].narration, "This is code.");
});

test("unindented code is reported, not silently read aloud", () => {
  const e = errors(`${front}---scene type=code\nlang: js\ncode: |\nconst x = 1;\nSpoken.\n`);
  assert.ok(e.some((x) => /indented by two spaces/.test(x.message)), JSON.stringify(e));
});

test("code size limits", () => {
  const long = Array.from({ length: 15 }, (_, i) => `  line${i}`).join("\n");
  assert.ok(errors(`${front}---scene type=code\nlang: js\ncode: |\n${long}\nSpoken.\n`).some((x) => /at most 14/.test(x.message)));
  const wide = `  ${"x".repeat(40)}`;
  assert.ok(warnings(`${front}---scene type=code\nlang: js\ncode: |\n${wide}\nSpoken.\n`).some((x) => /drawn smaller/.test(x.message)));
});

test("diagram nodes accept -> and →, and are counted", () => {
  const p = parseExplainer(`${front}---scene type=diagram\nnodes: A → B -> C\nSpoken.\n`);
  assert.deepEqual(p.scenes[0].nodes, ["A", "B", "C"]);
  assert.ok(errors(`${front}---scene type=diagram\nnodes: Only one\nSpoken.\n`).some((x) => /use 2–5/.test(x.message)));
});

test("missing outro is added automatically; misplaced outro is an error", () => {
  const p = parseExplainer(`${front}---scene type=title\nHello there.\n`);
  assert.equal(p.scenes.at(-1)?.type, "outro");
  assert.equal(p.scenes.at(-1)?.auto, true);
  assert.ok(p.issues.some((i) => i.severity === "info" && /added at the end/.test(i.message)));
  assert.ok(errors(`${front}---scene type=outro\n---scene type=title\nHello.\n`).some((x) => /must be the last/.test(x.message)));
});

test("clip flags", () => {
  const p = parseExplainer(`${front}---scene type=callout clip=true clipHook="Not even WhatsApp can read it"\ntext: Locked\nSpoken.\n`);
  assert.equal(p.scenes[0].clip, true);
  assert.equal(p.scenes[0].clipHook, "Not even WhatsApp can read it");
  assert.ok(errors(`${front}---scene type=outro clip=true\n`).some((x) => /can't start a snippet/.test(x.message)));
  assert.ok(errors(`${front}---scene type=callout clip=maybe\ntext: x\nSpoken.\n`).some((x) => /clip=true or clip=false/.test(x.message)));
});

test("front matter problems", () => {
  assert.ok(errors("---scene type=title\nHi.\n").some((x) => /Add front matter/.test(x.message)));
  assert.ok(errors("Just some text\n").some((x) => /start with front matter/.test(x.message)));
  assert.ok(errors("---\ntitle: T\npillar: tech-news\n---scene type=title\nHi.\n").some((x) => /Unknown pillar/.test(x.message)));
  assert.ok(errors("---\npillar: dev-corner\n---scene type=title\nHi.\n").some((x) => /Add a title/.test(x.message)));
  assert.ok(warnings("---\ntitle: T\npillar: dev-corner\n---scene type=title\nHi.\n").some((x) => /Add a hook/.test(x.message)));
  assert.ok(errors("").some((x) => /empty/.test(x.message)));
});

test("front matter may close with --- and text before the first scene is an error", () => {
  const p = parseExplainer("---\ntitle: T\npillar: naija-tech\nhook: h\n---\n\n---scene type=title\nHi.\n");
  assert.ok(p.ok, JSON.stringify(p.issues));
  assert.ok(errors("---\ntitle: T\npillar: naija-tech\n---\nStray words\n---scene type=title\nHi.\n").some((x) => x.line === 5));
});

test("a script wrapped in a code fence from an AI draft still parses", () => {
  const p = parseExplainer("```yaml\n" + EXPLAINER_EXAMPLE + "\n```\n");
  assert.ok(p.ok, JSON.stringify(p.issues));
  assert.ok(p.issues.some((i) => /code fence/.test(i.message)));
});

test("Windows line endings and a BOM are fine", () => {
  assert.ok(parseExplainer("﻿" + EXPLAINER_EXAMPLE.replace(/\n/g, "\r\n")).ok);
});

test("length limits: warn above 90 s, error above 140 s", () => {
  const words = (n: number) => Array.from({ length: n }, () => "word").join(" ") + ".";
  const scene = (n: number) => `---scene type=callout\ntext: x\n${words(n)}\n`;
  const long = front + Array.from({ length: 6 }, () => scene(55)).join("");
  assert.ok(warnings(long).some((x) => /aim for 45–90/.test(x.message)));
  const tooLong = front + Array.from({ length: 10 }, () => scene(55)).join("");
  assert.ok(errors(tooLong).some((x) => /2:20/.test(x.message)));
});

test("emoji in narration warn", () => {
  assert.ok(warnings(`${front}---scene type=title\nHello 🚀 world.\n`).some((x) => /Emoji/.test(x.message)));
});

test("estimates count spoken characters for the voice free tier", () => {
  const p = parseExplainer(EXPLAINER_EXAMPLE);
  assert.ok(p.spokenChars > 200 && p.spokenChars < 600, String(p.spokenChars));
  assert.ok(p.estimateSec > 15 && p.estimateSec < 60, String(p.estimateSec));
});

test("helpers", () => {
  assert.equal(firstSentence("Hello *there*. More text."), "Hello there.");
  assert.equal(firstSentence("No full stop"), "No full stop");
  assert.equal(closest("diagarm", ["title", "diagram"]), "diagram");
  assert.equal(closest("zzzzzz", ["title"]), null);
});

test("narration with no words is an error, not a silent voice failure", () => {
  const e = errors(`${front}---scene type=callout\ntext: Hi\n...\n`);
  assert.ok(e.some((i) => i.line === 7 && /no words to read aloud/.test(i.message)), JSON.stringify(e));
});