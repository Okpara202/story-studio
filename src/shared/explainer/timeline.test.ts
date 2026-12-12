import { test } from "node:test";
import assert from "node:assert/strict";
import { explainerTimeline, HOOK_LEAD_SEC, LEAD_SEC } from "./timeline.ts";
import { HOOK_CARD_MIN_SEC, OUTRO_SEC } from "./parse.ts";

const scene = (index: number, type: "title" | "callout" | "diagram" | "outro" = "callout", extra = {}) => ({ index, type, ...extra });

test("segments run back to back in whole frames, audio offset by the lead-in", () => {
  const t = explainerTimeline([scene(1), scene(2)], { hook: 2.5, scenes: [3.01, 4] }, 30);
  assert.deepEqual(t.segments.map((s) => s.kind), ["hook", "scene", "scene"]);
  for (const s of t.segments) {
    assert.ok(Number.isInteger(s.frames));
    // Durations are kept to the millisecond, so they match the frame count within a tiny fraction of a frame.
    assert.ok(Math.abs(s.duration * 30 - s.frames) < 0.05);
  }
  assert.equal(t.segments[1].start, t.segments[0].duration);
  assert.equal(t.segments[0].audioStart, HOOK_LEAD_SEC);
  assert.equal(t.segments[1].audioStart, Math.round((t.segments[1].start + LEAD_SEC) * 1000) / 1000);
  assert.equal(t.totalFrames, t.segments.reduce((n, s) => n + s.frames, 0));
});

test("the hook card lasts at least 2 s even with a short hook", () => {
  const t = explainerTimeline([scene(1)], { hook: 0.6, scenes: [2] });
  assert.ok(t.segments[0].duration >= HOOK_CARD_MIN_SEC);
});

test("no hook, no hook card", () => {
  const t = explainerTimeline([scene(1)], { hook: null, scenes: [2] });
  assert.equal(t.segments[0].kind, "scene");
  assert.equal(t.segments[0].start, 0);
});

test("a visual that needs more time than its narration gets it", () => {
  const nodes = ["A", "B", "C", "D", "E"];
  const t = explainerTimeline([scene(1, "diagram", { nodes })], { hook: null, scenes: [1] });
  assert.ok(t.segments[0].duration >= 1 + nodes.length);
});

test("a silent title and the outro still get screen time", () => {
  const t = explainerTimeline([scene(1, "title"), scene(2, "outro")], { hook: null, scenes: [null, 1] });
  assert.equal(t.segments[0].audioStart, null);
  assert.ok(t.segments[0].duration >= 2);
  assert.ok(t.segments[1].duration >= OUTRO_SEC);
});
