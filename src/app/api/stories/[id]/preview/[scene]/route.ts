import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import satori from "satori";
import { getStore } from "@/server/storage";
import { getBrand, getStory } from "@/server/jobs";
import { requireSession, UnauthorizedError } from "@/server/session";
import { modeOf } from "@/shared/job";
import { parseExplainer } from "@/shared/explainer/parse";
import { loadFonts } from "@/shared/explainer/fonts";
import { highlightCode } from "@/shared/explainer/highlight";
import { composeFrame, FRAME, hookLayers, sceneLayers, type Look } from "@/shared/explainer/templates";
import type { ObjectStore } from "@/server/storage/types";

/**
 * A still of one explainer scene with everything revealed, drawn by the same
 * templates as the video (SVG from Satori; the browser scales it). Scene "hook"
 * is the hook card. Uses the current brand settings and the saved script.
 */
export async function GET(_req: Request, ctx: RouteContext<"/api/stories/[id]/preview/[scene]">) {
  try {
    await requireSession();
    const { id, scene: which } = await ctx.params;
    const store = getStore();
    const story = await getStory(store, id);
    if (!story || modeOf(story.job) !== "explainer") return notFound();
    const parsed = parseExplainer(story.job.script);
    const brand = await getBrand(store);
    const look: Look = {
      w: FRAME.w,
      h: FRAME.h,
      brand,
      accent: brand.accents[parsed.pillar ?? "how-it-works"],
      logo: brand.logo ? await logoDataUrl(store, brand.logo) : null,
    };

    let layers;
    if (which === "hook") {
      if (!parsed.hook) return notFound();
      layers = hookLayers(look, parsed.hook);
    } else {
      const scene = parsed.scenes.find((s) => String(s.index) === which);
      if (!scene || scene.invalidType !== undefined) return notFound();
      const code = scene.type === "code" ? await highlightCode(scene.code ?? "", scene.lang ?? "text", brand.colors.text) : undefined;
      layers = sceneLayers(look, scene, { code });
    }
    const svg = await satori(composeFrame(look, parsed.pillar, layers.map((l) => l.node)) as never, {
      width: FRAME.w,
      height: FRAME.h,
      fonts: await loadFonts(),
    });
    return new Response(svg, {
      headers: { "Content-Type": "image/svg+xml", "Cache-Control": "private, max-age=300" },
    });
  } catch (err) {
    if (err instanceof UnauthorizedError) return new Response("Please sign in again.", { status: 401 });
    return new Response(err instanceof Error ? err.message : "Preview failed", { status: 500 });
  }
}

const notFound = () => new Response("Not found", { status: 404 });

/** Satori can't fetch: inline the logo. Logos are small (2 MB at most). */
async function logoDataUrl(store: ObjectStore, key: string): Promise<string | null> {
  const dir = await mkdtemp(path.join(tmpdir(), "logo-"));
  try {
    const file = path.join(dir, path.basename(key));
    await store.getToFile(key, file);
    const ext = path.extname(key).slice(1);
    const type = ext === "jpg" ? "image/jpeg" : `image/${ext}`;
    return `data:${type};base64,${(await readFile(file)).toString("base64")}`;
  } catch {
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
