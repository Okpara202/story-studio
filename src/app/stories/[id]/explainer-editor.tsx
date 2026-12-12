"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDeferredValue, useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { parseExplainer, TARGET_MAX_SEC, TARGET_MIN_SEC, HARD_MAX_SEC } from "@/shared/explainer/parse";
import { explainerClips } from "@/shared/explainer/snippets";
import type { OutputView } from "@/server/generation";
import { PILLAR_LABELS, SCENE_TYPES, type ExplainerIssue, type ExplainerScene, type SceneType } from "@/shared/explainer/types";
import { EXPLAINER_CHEATSHEET, SCENE_DESCRIPTIONS, SCENE_SNIPPETS } from "@/shared/explainer/examples";
import { formatDuration } from "@/shared/timing";
import type { JobFile } from "@/shared/job";
import type { StoryStatus } from "@/shared/status";
import { Button, plural, SectionLabel, StatusChip } from "@/components/ui";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { deleteStoryAction, markDownloadedAction, saveStoryAction } from "../../actions";
import { useGeneration } from "./use-generation";
import { GenerationPanel } from "./generation-panel";

interface Props {
  job: JobFile;
  status: StoryStatus;
}

const SEVERITY_STYLE: Record<ExplainerIssue["severity"], string> = {
  error: "border-danger/40 text-danger",
  warning: "border-accent/40 text-accent",
  info: "border-line text-muted",
};

export function ExplainerEditor({ job, status }: Props) {
  const [script, setScript] = useState(job.script);
  const [savedScript, setSavedScript] = useState(job.script);
  const [saveError, setSaveError] = useState(false);
  const [tab, setTab] = useState<"script" | "preview">("script");
  const [deleting, startDelete] = useTransition();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const deferred = useDeferredValue(script);
  const parsed = useMemo(() => parseExplainer(deferred), [deferred]);

  // Autosave shortly after typing stops; retries on the next keystroke if it failed.
  const saving = script !== savedScript;
  useEffect(() => {
    if (!saving) return;
    const t = setTimeout(() => {
      saveStoryAction(job.jobId, { script })
        .then(() => {
          setSavedScript(script);
          setSaveError(false);
        })
        .catch(() => setSaveError(true));
    }, 600);
    return () => clearTimeout(t);
  }, [saving, script, job.jobId]);

  useEffect(() => {
    if (!saving) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saving]);

  const jumpToLine = (line: number) => {
    const el = textareaRef.current;
    if (!el) return;
    setTab("script");
    const lines = script.split("\n");
    const start = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
    const end = start + (lines[line - 1]?.length ?? 0);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start, end);
      const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 24;
      el.scrollTop = Math.max(0, (line - 4) * lineHeight);
    });
  };

  /** Add a scene template before the outro (or at the end), then select its first line. */
  const addScene = (type: SceneType) => {
    const lines = script.replace(/\s+$/, "").split("\n");
    const outro = lines.findIndex((l) => /^---\s*scene\b.*\btype\s*=\s*outro\b/i.test(l.trim()));
    const at = type === "outro" || outro < 0 ? lines.length : outro;
    lines.splice(at, 0, ...SCENE_SNIPPETS[type].split("\n"));
    const next = lines.join("\n") + "\n";
    setScript(next);
    const el = textareaRef.current;
    requestAnimationFrame(() => {
      if (!el) return;
      const start = lines.slice(0, at).reduce((n, l) => n + l.length + 1, 0);
      setTab("script");
      el.focus();
      el.setSelectionRange(start, start + lines[at].length);
    });
  };

  // The worker reads the saved script, so pending edits are saved first.
  const flushSave = async () => {
    if (script === savedScript) return;
    await saveStoryAction(job.jobId, { script });
    setSavedScript(script);
  };
  const generation = useGeneration(job.jobId);
  const generate = () => void generation.start(flushSave);
  const outputs = generation.view?.status?.state === "done" ? generation.view.outputs : [];

  // Previews are drawn from the saved script, so they appear once an edit is saved.
  const savedParsed = useMemo(() => parseExplainer(savedScript), [savedScript]);
  const previewVersion = (n: number | "hook") => {
    const scene = n === "hook" ? savedParsed.hook : savedParsed.scenes.find((s) => s.index === n);
    return scene ? hashString(JSON.stringify(scene)) : null;
  };
  const clipPlan = useMemo(() => explainerClips(parsed.scenes, (s) => s.estimateSec, 5), [parsed.scenes]);

  const errors = parsed.issues.filter((i) => i.severity === "error").length;
  const sec = parsed.estimateSec;
  const lengthTone = sec > HARD_MAX_SEC ? "text-danger" : sec > TARGET_MAX_SEC || sec < TARGET_MIN_SEC ? "text-accent" : "text-success";
  const title = parsed.title || "Untitled explainer";
  const issueBadge = parsed.issues.filter((i) => i.severity !== "info").length;

  return (
    <div className="mx-auto flex max-w-6xl flex-col px-4 pb-28 pt-6 sm:px-6 lg:pb-20">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/" className="text-sm text-muted hover:text-ink">
          ← Explainers
        </Link>
        <span className="hidden text-line sm:inline">/</span>
        <h1 className="order-last min-w-0 basis-full truncate font-serif text-2xl sm:order-0 sm:flex-1 sm:basis-auto">
          {parsed.title || <span className="text-muted">Untitled explainer</span>}
        </h1>
        <span className="ml-auto sm:ml-0">
          <StatusChip status={status} />
        </span>
        <span aria-live="polite" className="w-20 text-right font-mono text-xs text-muted">
          {saveError ? <span className="text-danger">Not saved</span> : saving ? "Saving…" : "Saved"}
        </span>
        <Button variant="ghost" onClick={() => setConfirmDelete(true)} disabled={deleting} aria-label="Delete explainer" title="Delete explainer" className="px-2">
          <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
            <path d="M4 7h16M10 11v6m4-6v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
          </svg>
        </Button>
      </div>

      {/* Mobile tabs */}
      <div role="tablist" aria-label="Editor view" className="mt-5 grid grid-cols-2 rounded-control border border-line p-1 lg:hidden">
        {(["script", "preview"] as const).map((t) => (
          <button
            key={t}
            role="tab"
            type="button"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className="rounded-sm py-1.5 text-sm capitalize text-muted aria-selected:bg-raised aria-selected:text-ink"
          >
            {t}
            {t === "preview" && issueBadge > 0 && (
              <span className={`ml-1.5 font-mono text-xs ${errors ? "text-danger" : "text-accent"}`}>{issueBadge}</span>
            )}
          </button>
        ))}
      </div>

      {generation.view?.status && (
        <div className="mt-5 space-y-4">
          <GenerationPanel
            view={generation.view}
            onRetry={generate}
            retrying={generation.starting}
            onJumpToScene={(n) => {
              const scene = parsed.scenes.find((s) => s.index === n);
              if (scene && !scene.auto) jumpToLine(scene.sourceLine);
            }}
          />
          {outputs.length > 0 && <Outputs id={job.jobId} outputs={outputs} />}
        </div>
      )}

      <div className="mt-5 grid gap-6 lg:h-[calc(100dvh-14.5rem)] lg:min-h-112 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        {/* Script pane */}
        <section aria-label="Script" className={`${tab === "script" ? "flex" : "hidden"} relative min-w-0 flex-col lg:flex lg:min-h-0`}>
          <label htmlFor="script" className="sr-only">
            Explainer script
          </label>
          <textarea
            id="script"
            ref={textareaRef}
            value={script}
            onChange={(e) => setScript(e.target.value)}
            spellCheck
            placeholder={"---\ntitle: How WhatsApp delivers your message\npillar: how-it-works\nhook: Your message travels through 3 places.\n---scene type=title\nThe narrator's first line."}
            className="min-h-[60vh] w-full flex-1 resize-y rounded-card lg:min-h-0 lg:resize-none border border-line bg-surface p-5 font-mono text-[14px] leading-6 text-ink placeholder:text-muted/60 focus:border-accent/50 focus:outline-none"
          />
          <details className="mt-3 max-h-48 shrink-0 overflow-y-auto rounded-card border border-line bg-surface px-4 py-3 text-sm">
            <summary className="cursor-pointer text-muted hover:text-ink">Script format</summary>
            <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
              {EXPLAINER_CHEATSHEET.map((row) => (
                <div key={row.code} className="contents">
                  <dt className="whitespace-pre font-mono text-accent">{row.code}</dt>
                  <dd className="text-muted">{row.note}</dd>
                </div>
              ))}
            </dl>
          </details>
        </section>

        {/* Preview pane */}
        <section aria-label="Preview" className={`${tab === "preview" ? "block" : "hidden"} relative min-w-0 space-y-6 lg:block lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:pr-2 scrollbar-gutter-stable scrollbar-thin`}>
          {/* Front matter */}
          <div className="rounded-card border border-line bg-surface p-4">
            <div className="flex flex-wrap items-center gap-2">
              {parsed.pillar ? (
                <span className="rounded-full border border-accent/40 px-2.5 py-0.5 font-mono text-[11px] uppercase tracking-wider text-accent">
                  {PILLAR_LABELS[parsed.pillar]}
                </span>
              ) : (
                <span className="font-mono text-[11px] uppercase tracking-wider text-danger">No pillar</span>
              )}
            </div>
            <div className="mt-3 flex gap-4">
              {parsed.hook && <Preview id={job.jobId} scene="hook" version={previewVersion("hook")} />}
              <div className="min-w-0 flex-1">
                <p className="text-xs uppercase tracking-wider text-muted">Hook card</p>
                <p className="mt-1 text-lg leading-snug">{parsed.hook ?? <span className="text-muted">No hook yet</span>}</p>
              </div>
            </div>
          </div>

          {/* Snippets */}
          {clipPlan.clips.length > 0 && (
            <div>
              <SectionLabel>Snippets</SectionLabel>
              <ul className="mt-2 space-y-2">
                {clipPlan.clips.map((c) => (
                  <li key={c.id} className="rounded-control border border-info/30 px-3 py-2 text-sm">
                    <span className="font-mono text-xs text-info">
                      Scenes {c.from}
                      {c.to > c.from ? `–${c.to}` : ""} · ~{Math.round(c.sec)} s
                    </span>
                    <span className="ml-2 text-ink">{c.hook}</span>
                  </li>
                ))}
                {clipPlan.warnings.map((w) => (
                  <li key={w} className="text-xs text-accent">
                    {w}
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-xs text-muted">Each gets its own hook card and the outro. Set the hook with clipHook=&quot;...&quot;.</p>
            </div>
          )}

          {/* Issues */}
          {parsed.issues.length > 0 && (
            <div>
              <SectionLabel>Checks</SectionLabel>
              <ul className="mt-2 space-y-2">
                {parsed.issues.map((issue, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      disabled={!issue.line}
                      onClick={() => issue.line && jumpToLine(issue.line)}
                      className={`w-full rounded-control border px-3 py-2 text-left text-sm transition enabled:hover:bg-raised ${SEVERITY_STYLE[issue.severity]}`}
                    >
                      <span className="mr-2 font-mono text-[11px] uppercase">{issue.line ? `Line ${issue.line}` : issue.severity}</span>
                      <span className="whitespace-pre-wrap text-ink">{issue.message}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Scenes */}
          <div>
            <div className="flex items-center justify-between gap-3">
              <SectionLabel>Scenes</SectionLabel>
              <AddScene onAdd={addScene} />
            </div>
            {parsed.scenes.length === 0 ? (
              <p className="mt-3 text-sm text-muted">No scenes yet. Add one, or paste a script.</p>
            ) : (
              <ol className="mt-3 space-y-3">
                {parsed.scenes.map((s) => (
                  <li key={`${s.index}-${s.sourceLine}`}>
                    <SceneCard
                      scene={s}
                      onJump={() => !s.auto && jumpToLine(s.sourceLine)}
                      preview={s.invalidType === undefined ? <Preview id={job.jobId} scene={s.index} version={previewVersion(s.index)} /> : null}
                    />
                  </li>
                ))}
              </ol>
            )}
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        danger
        busy={deleting}
        title="Delete this explainer?"
        confirmLabel="Delete explainer"
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => startDelete(() => deleteStoryAction(job.jobId))}
      >
        <p>
          <span className="text-ink">&ldquo;{title}&rdquo;</span> and all its files will be deleted from storage.
        </p>
        <p className="text-danger">This cannot be undone. Download any videos you want to keep first.</p>
      </ConfirmDialog>

      {/* Sticky action bar */}
      <div className="fixed inset-x-0 bottom-16 z-20 border-t border-line bg-surface/95 backdrop-blur sm:bottom-0">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3 sm:px-6">
          <dl className="flex gap-5 font-mono text-xs text-muted">
            <div title={`Target ${TARGET_MIN_SEC}–${TARGET_MAX_SEC} s`}>
              <dt className="sr-only">Estimated length</dt>
              <dd>
                <span className={`text-base ${lengthTone}`}>~{formatDuration(sec)}</span> of {formatDuration(TARGET_MIN_SEC)}–{formatDuration(TARGET_MAX_SEC)}
              </dd>
            </div>
            <div className="hidden self-end sm:block">
              <dt className="sr-only">Scenes</dt>
              <dd>{plural(parsed.scenes.length, "scene")}</dd>
            </div>
            <div className="hidden self-end sm:block" title="Characters sent to the voice service (Azure free tier: 500,000 a month)">
              <dt className="sr-only">Voice characters</dt>
              <dd>~{parsed.spokenChars.toLocaleString()} voice chars</dd>
            </div>
          </dl>
          <div className="ml-auto flex items-center gap-3">
            <span className="hidden text-xs md:inline">
              {generation.error ? (
                <span className="text-danger">{generation.error}</span>
              ) : errors > 0 ? (
                <span className="text-muted">Fix {plural(errors, "error")} to continue</span>
              ) : generation.active ? (
                <span className="text-muted">Running in the cloud…</span>
              ) : (
                <span className="text-muted">Narration, the video{clipPlan.clips.length ? " and snippets" : ""}, in the cloud</span>
              )}
            </span>
            <Button variant="primary" disabled={errors > 0 || generation.active || generation.starting} onClick={generate}>
              {generation.starting
                ? "Starting…"
                : generation.active
                  ? "Generating…"
                  : generation.view?.status?.state === "done"
                    ? "Generate again"
                    : "Generate video"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

function AddScene({ onAdd }: { onAdd: (type: SceneType) => void }) {
  return (
    <label className="flex items-center gap-2 text-xs text-muted">
      <span className="sr-only">Add a scene</span>
      <select
        value=""
        onChange={(e) => {
          if (e.target.value) onAdd(e.target.value as SceneType);
        }}
        className="h-8 rounded-control border border-line bg-raised px-2 text-xs text-ink"
      >
        <option value="">+ Add scene…</option>
        {SCENE_TYPES.map((t) => (
          <option key={t} value={t}>
            {t}: {SCENE_DESCRIPTIONS[t]}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Small djb2 hash: changes the preview URL when a scene changes. */
function hashString(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** A still of the scene as the video draws it (opens full size in a new tab). */
function Preview({ id, scene, version }: { id: string; scene: number | "hook"; version: string | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!version) {
    return <div className="aspect-9/16 w-20 shrink-0 rounded-control border border-dashed border-line" title="Saving…" />;
  }
  const src = `/api/stories/${id}/preview/${scene}?v=${version}`;
  if (failed === src) {
    return <div className="grid aspect-9/16 w-20 shrink-0 place-items-center rounded-control border border-dashed border-line text-center text-[10px] text-muted">No preview</div>;
  }
  return (
    <a href={src} target="_blank" rel="noreferrer" className="block w-20 shrink-0" title="Open the preview full size">
      {/* eslint-disable-next-line @next/next/no-img-element -- an SVG drawn per scene by our own route */}
      <img src={src} alt={scene === "hook" ? "Hook card preview" : `Scene ${scene} preview`} loading="lazy" onError={() => setFailed(src)} className="aspect-9/16 w-full rounded-control border border-line bg-raised object-cover" />
    </a>
  );
}

const OUTPUT_LABEL = (o: OutputView) =>
  o.snippet ? `Snippet · scenes ${o.snippet.from}${o.snippet.to > o.snippet.from ? `–${o.snippet.to}` : ""}` : o.format === "1x1" ? "Full video · 1:1" : "Full video · 9:16";

function Outputs({ id, outputs }: { id: string; outputs: OutputView[] }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const ordered = [...outputs].sort((a, b) => Number(Boolean(a.snippet)) - Number(Boolean(b.snippet)) || a.format.localeCompare(b.format) * -1);
  return (
    <div className="rounded-card border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center gap-3">
        <SectionLabel>Videos</SectionLabel>
        <Button variant="ghost" className="ml-auto h-8 px-3 text-xs" onClick={() => setConfirm(true)}>
          Mark as downloaded
        </Button>
      </div>
      <ul className="mt-3 flex gap-4 overflow-x-auto pb-2">
        {ordered.map((o) => (
          <li key={o.file} className="w-40 shrink-0 space-y-2 text-sm sm:w-44">
            <video src={o.url} controls playsInline preload="metadata" className={`${o.format === "1x1" ? "aspect-square" : "aspect-9/16"} w-full rounded-control bg-black`} />
            <p className="font-medium leading-tight">{OUTPUT_LABEL(o)}</p>
            {o.snippet && <p className="line-clamp-2 text-xs text-muted">{o.snippet.name}</p>}
            <p className="font-mono text-xs text-muted">
              {formatDuration(o.durationSec)} · {(o.bytes / 1e6).toFixed(1)} MB
            </p>
            <a href={o.downloadUrl} className="inline-flex h-8 items-center rounded-control bg-accent px-3 text-xs font-medium text-accent-ink hover:brightness-110">
              Download
            </a>
          </li>
        ))}
      </ul>
      {error && <p className="mt-2 text-sm text-danger">{error}</p>}
      <ConfirmDialog
        open={confirm}
        busy={busy}
        title="Mark as downloaded?"
        confirmLabel="Delete from storage"
        onCancel={() => setConfirm(false)}
        onConfirm={async () => {
          setBusy(true);
          const res = await markDownloadedAction(id);
          setBusy(false);
          setConfirm(false);
          if ("error" in res) setError(res.error);
          else router.refresh();
        }}
      >
        <p>
          The {outputs.length === 1 ? "video is" : `${outputs.length} videos are`} deleted from storage to keep within the free 10 GB. Download
          everything you want first.
        </p>
        <p>The script is kept, and narration stays in the voice cache, so generating again is quick.</p>
      </ConfirmDialog>
    </div>
  );
}

function SceneCard({ scene: s, onJump, preview }: { scene: ExplainerScene; onJump: () => void; preview: ReactNode }) {
  return (
    <div className="flex gap-4 rounded-card border border-line bg-surface p-4">
      {preview}
      <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={onJump} disabled={s.auto} className="font-mono text-xs text-muted enabled:hover:text-ink">
          {String(s.index).padStart(2, "0")}
        </button>
        {s.invalidType !== undefined ? (
          <span className="rounded-full border border-danger/40 px-2 py-0.5 font-mono text-[11px] uppercase tracking-wider text-danger">
            {s.invalidType || "no type"}?
          </span>
        ) : (
          <span className="rounded-full border border-line px-2 py-0.5 font-mono text-[11px] uppercase tracking-wider text-ink">{s.type}</span>
        )}
        {s.clip && (
          <span className="rounded-full border border-info/40 px-2 py-0.5 font-mono text-[11px] uppercase tracking-wider text-info">
            snippet starts
          </span>
        )}
        {s.auto && <span className="text-xs text-muted">added automatically</span>}
        <span className="ml-auto font-mono text-xs text-muted">~{s.estimateSec.toFixed(1)} s</span>
      </div>
      {s.invalidType === undefined && <SceneVisual scene={s} />}
      {s.narration && s.type !== "outro" && <p className="mt-3 text-sm text-muted">{s.narration.replace(/\*/g, "")}</p>}
      {s.clip && s.clipHook && <p className="mt-2 text-xs text-info">Snippet hook: {s.clipHook}</p>}
      </div>
    </div>
  );
}

/** A rough text sketch of what the scene shows, until real previews exist. */
function SceneVisual({ scene: s }: { scene: ExplainerScene }) {
  const box = "mt-3 rounded-control border border-line bg-raised px-3 py-2";
  switch (s.type) {
    case "title":
      return <p className={`${box} font-serif text-lg`}>{s.text ?? s.narration.split(/(?<=[.!?])\s/)[0]?.replace(/\*/g, "")}</p>;
    case "callout":
      return s.text ? <p className={`${box} text-center text-lg font-semibold`}>{s.text}</p> : null;
    case "diagram":
      return s.nodes?.length ? (
        <p className={`${box} flex flex-wrap items-center gap-2 text-sm`}>
          {s.nodes.map((n, i) => (
            <span key={i} className="contents">
              {i > 0 && <span className="text-muted">→</span>}
              <span className="rounded-sm border border-line px-2 py-0.5">{n}</span>
            </span>
          ))}
        </p>
      ) : null;
    case "code":
      return s.code ? (
        <pre className={`${box} overflow-x-auto font-mono text-xs leading-5`}>
          <span className="text-muted">{s.lang}</span>
          {"\n"}
          {s.code}
        </pre>
      ) : null;
    case "stat":
      return s.value ? (
        <div className={`${box} text-center`}>
          <p className="text-3xl font-bold">{s.value}</p>
          {s.label && <p className="text-sm text-muted">{s.label}</p>}
        </div>
      ) : null;
    case "compare":
      return (
        <div className={`${box} grid grid-cols-2 gap-3 text-sm`}>
          {[
            [s.left, s.leftItems],
            [s.right, s.rightItems],
          ].map(([head, items], i) => (
            <div key={i}>
              <p className="font-semibold">{head as string}</p>
              <ul className="mt-1 list-disc pl-4 text-muted">
                {((items as string[] | undefined) ?? []).map((it, k) => (
                  <li key={k}>{it}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      );
    case "list":
      return s.items?.length ? (
        <ol className={`${box} list-decimal pl-8 text-sm`}>
          {s.items.map((it, i) => (
            <li key={i}>{it}</li>
          ))}
        </ol>
      ) : null;
    case "outro":
      return <p className={`${box} text-center text-sm`}>Follow for more tech in 60 seconds</p>;
  }
}
