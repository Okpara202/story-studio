import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { getStore } from "@/server/storage";
import { getBrand, getStyle } from "@/server/jobs";
import { MODE_COOKIE } from "@/lib/mode";
import { StyleForm } from "./style-form";
import { BrandForm } from "./brand-form";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage({ searchParams }: PageProps<"/settings">) {
  return (
    <Suspense fallback={<div aria-busy className="mx-auto h-96 max-w-3xl animate-pulse px-6 py-10" />}>
      <SettingsLoader searchParams={searchParams} />
    </Suspense>
  );
}

async function SettingsLoader({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const params = await searchParams;
  const remembered = (await cookies()).get(MODE_COOKIE)?.value;
  const tab = params.tab === "explainer" || params.tab === "story" ? params.tab : remembered === "explainer" ? "explainer" : "story";
  const store = getStore();

  const tabs = (
    <nav aria-label="Settings for" className="mx-auto flex max-w-3xl gap-1 px-4 pt-6 sm:px-6">
      {(
        [
          ["story", "Stories"],
          ["explainer", "Tech in 60s"],
        ] as const
      ).map(([t, label]) => (
        <Link
          key={t}
          href={`/settings?tab=${t}`}
          aria-current={tab === t ? "page" : undefined}
          className="rounded-control px-3 py-1.5 text-sm text-muted hover:text-ink aria-[current=page]:bg-raised aria-[current=page]:text-ink"
        >
          {label}
        </Link>
      ))}
    </nav>
  );

  if (tab === "story") {
    const style = await getStyle(store);
    const musicUrl = style.music.file ? await store.presignGet(style.music.file) : null;
    return (
      <>
        {tabs}
        <StyleForm saved={style} musicUrl={musicUrl} />
      </>
    );
  }

  const brand = await getBrand(store);
  const [logoUrl, musicUrl] = await Promise.all([
    brand.logo ? store.presignGet(brand.logo) : null,
    brand.music.file ? store.presignGet(brand.music.file) : null,
  ]);
  return (
    <>
      {tabs}
      <div className="mx-auto max-w-3xl px-4 pb-28 pt-2 sm:px-6 sm:pt-6">
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted">Set once</p>
        <h1 className="mt-1 font-serif text-3xl sm:text-4xl">Tech in 60s brand</h1>
        <p className="mt-2 max-w-xl text-sm text-muted">
          Applies to every explainer from its next Generate. Videos already made keep the brand they were made with.
        </p>
        <BrandForm saved={brand} logoUrl={logoUrl} musicUrl={musicUrl} />
      </div>
    </>
  );
}
