import type { ProjectMode } from "@/shared/job";

/** Remembers which mode the dashboard shows. Not a secret: only a view preference. */
export const MODE_COOKIE = "svs_mode";

export function rememberMode(mode: ProjectMode): void {
  document.cookie = `${MODE_COOKIE}=${mode}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
}

export const MODE_LABELS: Record<ProjectMode, { tab: string; eyebrow: string; heading: string; items: string; newLabel: string }> = {
  story: { tab: "Stories", eyebrow: "Case files", heading: "Your stories", items: "stories", newLabel: "New story" },
  explainer: {
    tab: "Tech in 60s",
    eyebrow: "Tech in 60 seconds",
    heading: "Your explainers",
    items: "explainers",
    newLabel: "New explainer",
  },
};
