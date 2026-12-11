// TEMPORARY: prints the server's environment variables in .env.local format.
// Skips the app login (see src/proxy.ts). Delete this file, the proxy exclusion
// and the deployment that served it as soon as the values are copied.

import { connection } from "next/server";

export const instant = false;

export const metadata = { robots: { index: false, follow: false } };

const KEYS = [
  "APP_PASSWORD",
  "GITHUB_TOKEN",
  "GITHUB_REPO",
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET",
  "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_ACCOUNT_ID",
  "AI_HORDE_API_KEY",
];

export default async function RevealEnvPage() {
  await connection();
  const text = KEYS.map((k) => `${k}=${process.env[k] ?? ""}`).join("\n");
  return (
    <main style={{ padding: 24, fontFamily: "monospace" }}>
      <p>Copy this into .env.local, then delete this page and this deployment.</p>
      <textarea readOnly value={text} rows={KEYS.length + 2} style={{ width: "100%" }} />
    </main>
  );
}
