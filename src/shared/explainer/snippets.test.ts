import { test } from "node:test";
import assert from "node:assert/strict";
import { parseExplainer } from "./parse.ts";
import { explainerClips } from "./snippets.ts";
import { EXPLAINER_EXAMPLE } from "./examples.ts";
import type { ExplainerScene } from "./types.ts";

const front = "---\ntitle: T\npillar: dev-corner\n";
const scene = (clip: boolean, words: number, hook?: string) =>
  `---scene type=callout${clip ? " clip=true" : ""}${hook ? ` clipHook="${hook}"` : ""}\ntext: X\n${"word ".repeat(words).trim()}.\n`;
const lengths = (secs: number[]) => {
  const byIndex = new Map<number, number>();
  return { set: (s: ExplainerScene[]) => s.forEach((x, i) => byIndex.set(x.index, secs[i] ?? 0)), sec: (s: ExplainerScene) => byIndex.get(s.index) ?? 0 };
};

test("each clip=true scene starts a snippet that runs to the next one", () => {
  const p = parseExplainer(front + scene(true, 5) + scene(false, 5) + scene(true, 5) + scene(false, 5));
  const l = lengths([8, 9, 10, 9, 2.5]);
  l.set(p.scenes);
  const { clips, warnings } = explainerClips(p.scenes, l.sec, 5);
  assert.deepEqual(clips.map((c) => [c.id, c.from, c.to, c.sec]), [["c01", 1, 2, 22], ["c03", 3, 4, 24]]);
  assert.deepEqual(warnings, []);
  assert.equal(clips[0].hook, "word word word word word.");
});

test("short snippets take in following scenes; long ones stop at the last boundary under 30 s", () => {
  const p = parseExplainer(front + scene(true, 3, "Wait for it") + scene(true, 3) + scene(false, 3) + scene(false, 3));
  const l = lengths([4, 4, 12, 14]);
  l.set(p.scenes);
  const { clips } = explainerClips(p.scenes, l.sec, 5);
  assert.deepEqual([clips[0].from, clips[0].to], [1, 3], "4+5 = 9 s and 4+4+5 = 13 s are short; with scene 3 it is 25 s");
  assert.equal(clips[0].hook, "Wait for it");
  assert.deepEqual([clips[1].from, clips[1].to], [2, 3], "4+12+5 = 21; adding 14 would pass 30");
});

test("a single scene over 30 s is still a snippet, with a warning; the outro never starts one", () => {
  const p = parseExplainer(front + scene(true, 3) + "---scene type=outro\n");
  const l = lengths([40]);
  l.set(p.scenes);
  const { clips, warnings } = explainerClips(p.scenes, l.sec, 5);
  assert.equal(clips.length, 1);
  assert.match(warnings[0], /shorten that scene/);
});

test("the example script makes one snippet from its clip=true scene", () => {
  const p = parseExplainer(EXPLAINER_EXAMPLE);
  const { clips } = explainerClips(p.scenes, (s) => s.estimateSec, 5);
  assert.equal(clips.length, 1);
  assert.ok(clips[0].sec >= 15 && clips[0].sec <= 30, `${clips[0].sec}`);
});
