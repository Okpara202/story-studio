"use client";

import { useRef, useState, useTransition, type ReactNode } from "react";
import {
  DEFAULT_BRAND,
  pronunciationsFromText,
  pronunciationsToText,
  type Brand,
} from "@/shared/explainer/brand";
import { PILLARS, PILLAR_LABELS } from "@/shared/explainer/types";
import { Button, Card } from "@/components/ui";
import { VoicePicker } from "@/components/voice-picker";
import { putWithProgress } from "@/lib/upload";
import { brandFileUrlAction, createLogoUploadAction, saveBrandAction } from "../actions";
import { MusicPicker } from "./music-picker";

interface Props {
  saved: Brand;
  logoUrl: string | null;
  musicUrl: string | null;
}

export function BrandForm({ saved: initial, logoUrl: initialLogoUrl, musicUrl }: Props) {
  const [saved, setSaved] = useState(initial);
  const [brand, setBrand] = useState(initial);
  const [pronText, setPronText] = useState(() => pronunciationsToText(initial.pronunciations));
  const [logoUrl, setLogoUrl] = useState(initialLogoUrl);
  const [logoState, setLogoState] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSave] = useTransition();
  const logoInput = useRef<HTMLInputElement>(null);

  const pron = pronunciationsFromText(pronText);
  const current: Brand = { ...brand, pronunciations: pron.map };
  const dirty = JSON.stringify(current) !== JSON.stringify(saved);

  const patch = (p: Partial<Brand>) => {
    setJustSaved(false);
    setBrand((b) => ({ ...b, ...p }));
  };

  const save = () =>
    startSave(async () => {
      if (pron.errors.length) {
        setError("Fix the pronunciation list first.");
        return;
      }
      const res = await saveBrandAction(current).catch(() => ({ error: "Could not save. Check your connection and try again." }));
      if ("error" in res) {
        setError(res.error);
        return;
      }
      setSaved(current);
      setJustSaved(true);
      setError(null);
    });

  const uploadLogo = async (file: File | undefined) => {
    if (!file) return;
    setLogoState("Uploading…");
    try {
      const res = await createLogoUploadAction({ type: file.type, size: file.size });
      if ("error" in res) {
        setLogoState(res.error);
        return;
      }
      await putWithProgress(res.url, file, (f) => setLogoState(`Uploading… ${Math.round(f * 100)}%`));
      setLogoUrl(`${await brandFileUrlAction(res.key)}`);
      setLogoState(null);
      patch({ logo: res.key });
    } catch (err) {
      setLogoState(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      if (logoInput.current) logoInput.current.value = "";
    }
  };

  return (
    <>
      <div className="mt-8 space-y-5">
        <Section title="Name and handle" hint="Shown at the top of every frame and on the outro card.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Brand name">
              <input value={brand.name} maxLength={40} onChange={(e) => patch({ name: e.target.value })} className={INPUT} />
            </Field>
            <Field label="Handle (optional)">
              <input value={brand.handle} maxLength={40} placeholder="@yourhandle" onChange={(e) => patch({ handle: e.target.value })} className={INPUT} />
            </Field>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-4">
            {brand.logo && logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- short-lived storage URL, not an optimisable asset
              <img src={logoUrl} alt="Logo" className="size-14 rounded-control border border-line bg-raised object-contain" />
            ) : (
              <span className="grid size-14 place-items-center rounded-control border border-dashed border-line text-[10px] text-muted">No logo</span>
            )}
            <input ref={logoInput} id="logo-file" type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => void uploadLogo(e.target.files?.[0])} />
            <label htmlFor="logo-file" className="inline-flex h-9 cursor-pointer items-center rounded-control border border-line bg-raised px-3 text-sm hover:border-muted">
              {brand.logo ? "Replace logo" : "Upload logo"}
            </label>
            {brand.logo && (
              <Button variant="ghost" className="h-9 px-2" onClick={() => patch({ logo: null })}>
                Remove
              </Button>
            )}
            <span className="text-xs text-muted">{logoState ?? "Square PNG, JPG or WebP, up to 2 MB. Transparent PNG looks best."}</span>
          </div>
        </Section>

        <Section title="Colours" hint="One accent per pillar: the highlighted caption word, bars, boxes and the glow. Emphasis is for *words* in the script.">
          <div className="flex flex-wrap gap-5">
            {PILLARS.map((p) => (
              <ColorField key={p} label={PILLAR_LABELS[p]} value={brand.accents[p]} onChange={(c) => patch({ accents: { ...brand.accents, [p]: c } })} />
            ))}
            <ColorField label="Emphasis" value={brand.colors.emphasis} onChange={(c) => patch({ colors: { ...brand.colors, emphasis: c } })} />
          </div>
          <CaptionSample brand={brand} />
        </Section>

        <Section title="Narrator" hint="One voice for every video. Press play to compare; the Nigerian voices suit Naija Tech.">
          <VoicePicker id="explainer-voice" label="Narrator voice" value={brand.voice} onChange={(voice) => patch({ voice })} />
          <label className="mt-4 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={brand.readHook} onChange={(e) => patch({ readHook: e.target.checked })} className="size-4 accent-[var(--accent)]" />
            Read the hook card aloud
            <span className="text-muted">(otherwise it shows silently for 2 seconds)</span>
          </label>
        </Section>

        <Section title="Pronunciation" hint="How the narrator says words it gets wrong. Captions keep what you wrote. One per line: written = spoken.">
          <textarea
            aria-label="Pronunciation list"
            value={pronText}
            onChange={(e) => {
              setJustSaved(false);
              setPronText(e.target.value);
            }}
            rows={8}
            spellCheck={false}
            className="w-full resize-y rounded-control border border-line bg-raised p-3 font-mono text-sm leading-relaxed focus:border-accent/60 focus:outline-none"
          />
          {pron.errors.length > 0 ? (
            <ul className="mt-2 space-y-1 text-xs text-danger">
              {pron.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-xs text-muted">
              Amounts like ₦5,000 are read as &ldquo;5,000 naira&rdquo; automatically. Changing an entry re-voices only the lines that use it.
            </p>
          )}
        </Section>

        <Section title="Background music" hint="Royalty-free only. It dips automatically while the narrator speaks.">
          <MusicPicker
            inputId="brand-music-file"
            file={brand.music.file}
            initialUrl={brand.music.file === initial.music.file ? musicUrl : null}
            onChange={(file) => patch({ music: { ...brand.music, file } })}
          />
          <label className="mt-4 flex items-center gap-4 text-sm">
            <span className="w-24 shrink-0 text-muted">Music level</span>
            <input
              type="range"
              min={-36}
              max={-10}
              step={1}
              value={brand.music.volumeDb}
              onChange={(e) => patch({ music: { ...brand.music, volumeDb: Number(e.target.value) } })}
              className="flex-1 accent-[var(--accent)]"
            />
            <span className="w-16 text-right font-mono text-xs text-muted">{brand.music.volumeDb} dB</span>
          </label>
        </Section>

        <Section title="What each Generate makes" hint="Each extra adds a little cloud render time (about 15 s per clip).">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={brand.snippets} onChange={(e) => patch({ snippets: e.target.checked })} className="size-4 accent-[var(--accent)]" />
            Snippets: a 15–30 s clip from each scene marked <code className="font-mono text-accent">clip=true</code>
          </label>
          <label className="mt-3 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={brand.square} onChange={(e) => patch({ square: e.target.checked })} className="size-4 accent-[var(--accent)]" />
            A 1:1 square version of the full video (for the X and Facebook feeds)
          </label>
        </Section>
      </div>

      <div className="fixed inset-x-0 bottom-16 z-20 border-t border-line bg-surface/95 backdrop-blur sm:bottom-0">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3 sm:px-6">
          <Button
            variant="ghost"
            onClick={() => {
              setBrand(DEFAULT_BRAND);
              setPronText(pronunciationsToText(DEFAULT_BRAND.pronunciations));
            }}
          >
            Reset to defaults
          </Button>
          <span aria-live="polite" className="ml-auto text-xs text-muted">
            {error ? <span className="text-danger">{error}</span> : justSaved && !dirty ? "Saved" : dirty ? "Unsaved changes" : ""}
          </span>
          <Button variant="primary" onClick={save} disabled={!dirty || saving || pron.errors.length > 0}>
            {saving ? "Saving…" : "Save brand"}
          </Button>
        </div>
      </div>
    </>
  );
}

const INPUT = "h-10 w-full rounded-control border border-line bg-raised px-3 text-sm focus:border-accent/60 focus:outline-none";

function Section({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <Card className="p-5">
      <h2 className="font-medium">{title}</h2>
      <p className="mb-4 mt-1 text-sm text-muted">{hint}</p>
      {children}
    </Card>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-muted">{label}</span>
      {children}
    </label>
  );
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (c: string) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="color" value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} className="size-9 cursor-pointer rounded-control border border-line bg-raised p-0.5" />
      <span>
        {label}
        <span className="block font-mono text-[11px] text-muted">{value}</span>
      </span>
    </label>
  );
}

/** How captions will look: one lit word in the pillar colour, an emphasised word, the rest white. */
function CaptionSample({ brand }: { brand: Brand }) {
  return (
    <div className="mt-5 grid gap-3 sm:grid-cols-3">
      {PILLARS.map((p) => (
        <div key={p} className="rounded-control px-3 py-4 text-center font-extrabold leading-tight [text-shadow:0_0_3px_#000,0_2px_3px_#000]" style={{ backgroundColor: brand.colors.background }}>
          <span className="block font-mono text-[10px] font-normal uppercase tracking-wider" style={{ color: brand.accents[p] }}>
            {PILLAR_LABELS[p]}
          </span>
          <span className="mt-2 block text-lg text-white">
            Only <span style={{ color: brand.accents[p] }}>your</span> friend
            <br />
            can read <span style={{ color: brand.colors.emphasis }}>it</span>
          </span>
        </div>
      ))}
    </div>
  );
}
