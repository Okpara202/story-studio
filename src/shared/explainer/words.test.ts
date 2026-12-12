import { test } from "node:test";
import assert from "node:assert/strict";
import {
  alignWords,
  captionWords,
  cueTimes,
  groupCaptions,
  lineBreaks,
  proportionalWords,
  speakWord,
  spokenText,
  writtenWords,
  type Boundary,
} from "./words.ts";

const MAP = { "Next.js": "Next J S", SQL: "sequel", "2FA": "two F A" };

test("spoken form: pronunciation list, naira amounts, emphasis and emoji", () => {
  assert.equal(speakWord("Next.js,", MAP), "Next J S,");
  assert.equal(speakWord("*SQL*", MAP), "sequel");
  assert.equal(speakWord("MySQL", MAP), "MySQL", "only whole words");
  assert.equal(speakWord("₦5,000", MAP), "5,000 naira");
  assert.equal(speakWord("₦2bn.", MAP), "2bn naira.");
  assert.equal(spokenText("Turn on 2FA 🔐 now.", MAP), "Turn on two F A now.");
});

const b = (text: string, start: number, end: number): Boundary => ({ text, start, end });

test("alignment maps spoken boundaries back to written words, one-to-many included", () => {
  const written = writtenWords("Turn on *2FA* today.");
  const words = alignWords(written, [b("Turn", 0.1, 0.3), b("on", 0.3, 0.4), b("two", 0.45, 0.6), b("F", 0.6, 0.7), b("A", 0.7, 0.8), b("today", 0.85, 1.2)], MAP);
  assert.deepEqual(
    words?.map((w) => [w.text, w.start, w.end]),
    [
      ["Turn", 0.1, 0.3],
      ["on", 0.3, 0.4],
      ["*2FA*", 0.45, 0.8],
      ["today.", 0.85, 1.2],
    ],
  );
});

test("alignment tolerates an engine that splits or joins words, and fills small gaps", () => {
  const written = writtenWords("It's end-to-end encrypted — really.");
  const words = alignWords(written, [b("It's", 0, 0.2), b("end", 0.2, 0.35), b("to", 0.35, 0.4), b("end", 0.4, 0.55), b("encrypted", 0.6, 1.1), b("really", 1.3, 1.6)], {})!;
  assert.equal(words.length, 5);
  assert.deepEqual([words[1].start, words[1].end], [0.2, 0.55]);
  assert.equal(words[3].text, "—");
  assert.ok(words[3].start >= words[2].end - 1e-9, "the dash sits between its neighbours");
  assert.deepEqual([words[4].start, words[4].end], [1.3, 1.6]);
});

test("alignment gives up (null) when most words found no boundary", () => {
  assert.equal(alignWords(writtenWords("one two three four"), [b("banana", 0, 1)], {}), null);
  assert.deepEqual(alignWords([], [], {}), []);
});

test("proportional timings fill the clip in order", () => {
  const w = proportionalWords(["a", "longer", "word."], 3);
  assert.equal(w[0].start, 0);
  assert.ok(Math.abs(w[2].end - 3) < 1e-9);
  assert.ok(w[1].end - w[1].start > w[0].end - w[0].start);
});

test("cue times follow the narration, and fall back to an even spread", () => {
  const words = proportionalWords(writtenWords("When you hit send your phone encrypts it and the server stores it until your friend's phone connects"), 6);
  const at = (word: string) => words.find((w) => w.text.startsWith(word))!.start;
  const [phone, server, friend] = cueTimes(["Your phone", "WhatsApp server", "Friend's phone"], words, { start: 0, end: 6 }, { firstMax: 5 });
  assert.equal(phone, at("phone"));
  assert.equal(server, at("server"));
  assert.equal(friend, at("friend"));

  const even = cueTimes(["alpha", "beta", "gamma"], null, { start: 1, end: 4 });
  assert.deepEqual(even, [1, 2, 3]);
  const first = cueTimes(["late"], proportionalWords(writtenWords("a b c d e f g late"), 4), { start: 0, end: 4 });
  assert.ok(first[0] <= 0.8, "the first item never waits long");
});

test("cue times keep order and spacing even when labels are spoken out of order", () => {
  const words = proportionalWords(writtenWords("cache then database then cache again"), 3);
  const t = cueTimes(["database", "cache"], words, { start: 0, end: 3 }, { firstMax: 3 });
  assert.ok(t[1] >= t[0] + 0.35);
});

test("emphasis spans words; emoji and empty words are dropped from captions", () => {
  const ws = captionWords(proportionalWords(["Only", "*your", "friend*", "can", "🔐", "read."], 3));
  assert.deepEqual(
    ws.map((w) => [w.text, w.emphasis]),
    [
      ["Only", false],
      ["your", true],
      ["friend", true],
      ["can", false],
      ["read.", false],
    ],
  );
});

test("caption groups: 2-5 words, break after sentences and at pauses, fit two lines", () => {
  const text = "WhatsApp messages don't go straight to your friend's phone. They stop at a server first.";
  const groups = groupCaptions(captionWords(proportionalWords(writtenWords(text), 6)));
  for (const g of groups) {
    assert.ok(g.words.length >= 1 && g.words.length <= 5);
    assert.ok(lineBreaks(g.words.map((w) => w.text), 20, 2) !== null);
  }
  assert.ok(groups.some((g) => g.words[g.words.length - 1].text === "phone."), "a sentence ends a group");
  for (let i = 1; i < groups.length; i++) assert.ok(groups[i].start >= groups[i - 1].end - 1e-9, "groups never overlap");

  const paused = groupCaptions(captionWords([
    { text: "Wait", start: 0, end: 0.3 },
    { text: "for", start: 0.3, end: 0.4 },
    { text: "it", start: 1.2, end: 1.4 },
  ]));
  assert.deepEqual(paused.map((g) => g.words.map((w) => w.text).join(" ")), ["Wait for", "it"]);
});

test("two caption lines are balanced, never one word left alone", () => {
  assert.deepEqual(lineBreaks(["Two", "grey", "ticks", "mean", "it"], 20, 2), [2]);
  assert.deepEqual(lineBreaks(["Here's", "the", "idea", "in", "code."], 20, 2), [2]);
  assert.deepEqual(lineBreaks(["Short", "line"], 20, 2), []);
  assert.equal(lineBreaks(["aaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbb", "ccccccccccccccc"], 20, 2), null);
});
