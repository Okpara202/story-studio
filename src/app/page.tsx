import { Suspense } from "react";
import { connection } from "next/server";
import { cookies } from "next/headers";
import { MODE_COOKIE } from "@/lib/mode";
import { getStore } from "@/server/storage";
import { listStories } from "@/server/jobs";
import { Dashboard, DashboardSkeleton } from "./dashboard";

export default function Home() {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <StoriesLoader />
    </Suspense>
  );
}

async function StoriesLoader() {
  await connection();
  const store = getStore();
  const mode = (await cookies()).get(MODE_COOKIE)?.value === "explainer" ? "explainer" : "story";
  return <Dashboard stories={await listStories(store)} storageKind={store.kind} initialMode={mode} />;
}
