import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { LocalStore } from "./storage/local.ts";
import { createStory, getStory, keys, listStories, updateStory } from "./jobs.ts";
import { startGeneration } from "./generation.ts";
import { githubConfig } from "./github.ts";
import { EXPLAINER_EXAMPLE, EXPLAINER_STARTER } from "../shared/explainer/examples.ts";
import { modeOf, type JobFile } from "../shared/job.ts";

async function withStore(fn: (store: LocalStore) => Promise<void>) {
  const dir = await mkdtemp(path.join(tmpdir(), "svs-modes-"));
  try {
    await fn(new LocalStore(dir));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const github = { token: "t", repo: "o/r", ref: "main" };

test("stories keep the old shape; explainers record their mode", () =>
  withStore(async (store) => {
    const story = await createStory(store, "# Old\n[scene: x]\nNARRATOR: Hi.");
    const explainer = await createStory(store, EXPLAINER_EXAMPLE, new Date(), "explainer");
    const raw = JSON.parse((await store.getText(keys.job(story.jobId)))!) as JobFile;
    assert.equal("mode" in raw, false);
    assert.equal(modeOf(raw), "story");
    assert.equal(explainer.mode, "explainer");
    assert.equal(explainer.title, "How WhatsApp delivers your message");
  }));

test("listings summarise each project with its own parser", () =>
  withStore(async (store) => {
    await createStory(store, "# A story\n[scene: x]\nNARRATOR: One.\nCLERK: Two.", new Date("2026-12-01"));
    await createStory(store, EXPLAINER_EXAMPLE, new Date("2026-12-02"), "explainer");
    const list = await listStories(store);
    const s = list.find((x) => x.mode === "story")!;
    const e = list.find((x) => x.mode === "explainer")!;
    assert.equal(s.title, "A story");
    assert.equal(s.lineCount, 2);
    assert.equal(s.pillar, null);
    assert.equal(e.pillar, "how-it-works");
    assert.equal(e.sceneCount, 6);
    assert.equal(e.firstLine, "Your message travels through 3 places before it reaches your friend.");
  }));

test("updating an explainer's script updates its title with the explainer parser", () =>
  withStore(async (store) => {
    const job = await createStory(store, EXPLAINER_STARTER, new Date(), "explainer");
    assert.equal(job.title, "");
    const next = await updateStory(store, job.jobId, { script: EXPLAINER_EXAMPLE.replace("How WhatsApp", "Why WhatsApp") });
    assert.equal(next.title, "Why WhatsApp delivers your message");
    assert.equal(next.mode, "explainer");
  }));

/** Capture workflow dispatches instead of calling GitHub. */
async function withFakeGitHub(fn: (calls: { url: string; body: Record<string, unknown> }[]) => Promise<void>) {
  const real = globalThis.fetch;
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  try {
    await fn(calls);
  } finally {
    globalThis.fetch = real;
  }
}

test("an explainer run asks for 9:16 only and takes no story style snapshot", () =>
  withStore((store) =>
    withFakeGitHub(async (calls) => {
      const job = await createStory(store, EXPLAINER_EXAMPLE, new Date(), "explainer");
      await startGeneration(store, job.jobId, { github: { ...github, ref: "explainer" } });
      assert.equal(calls.length, 1);
      assert.match(calls[0].url, /actions\/workflows\/render\.yml\/dispatches$/);
      assert.deepEqual(calls[0].body, { ref: "explainer", inputs: { job_id: job.jobId, formats: "9x16" } });
      const saved = await getStory(store, job.jobId);
      assert.equal(saved?.job.style, undefined);
      assert.equal(saved?.status?.state, "queued");
    }),
  ));

test("a story run still snapshots the style and asks for both framings", () =>
  withStore((store) =>
    withFakeGitHub(async (calls) => {
      const job = await createStory(store, "# S\n[scene: x]\nNARRATOR: Hi.");
      await startGeneration(store, job.jobId, { github });
      assert.equal((calls[0].body.inputs as Record<string, string>).formats, "16x9,9x16");
      assert.ok((await getStory(store, job.jobId))?.job.style);
    }),
  ));

test("explainer snippets are refused until they exist", () =>
  withStore(async (store) => {
    const job = await createStory(store, EXPLAINER_EXAMPLE, new Date(), "explainer");
    await assert.rejects(startGeneration(store, job.jobId, { github, mode: "snippets" }), /Snippets for Tech in 60s/);
  }));

test("the worker runs from the deployed branch", () => {
  assert.equal(githubConfig({ GITHUB_TOKEN: "t", GITHUB_REPO: "o/r", VERCEL_GIT_COMMIT_REF: "explainer" }).ref, "explainer");
  assert.equal(githubConfig({ GITHUB_TOKEN: "t", GITHUB_REPO: "o/r" }).ref, "main");
  assert.equal(githubConfig({ GITHUB_TOKEN: "t", GITHUB_REPO: "o/r", GITHUB_REF_NAME: "x", VERCEL_GIT_COMMIT_REF: "y" }).ref, "x");
});

test("an explainer with script errors reports the first one with its line", () =>
  withStore(async (store) => {
    const job = await createStory(store, "---\ntitle: T\npillar: nope\n---scene type=title\nHi.\n", new Date(), "explainer");
    await assert.rejects(startGeneration(store, job.jobId, { github }), /Fix the script first: Line 3: Unknown pillar/);
  }));
