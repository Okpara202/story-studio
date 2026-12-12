import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentFeedback: true,
    agentUpgrade: "security",
  },
  cacheComponents: true,
  // The scene preview route reads these fonts from node_modules at run time.
  outputFileTracingIncludes: {
    "/api/stories/[id]/preview/[scene]": [
      "./node_modules/@fontsource/inter/files/inter-latin*-normal.woff",
      "./node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin*-normal.woff",
    ],
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
