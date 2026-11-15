import "server-only";
import { cache } from "react";
import { unstable_cache } from "next/cache";
import { DEMO } from "@/lib/env";
import { createDemoNhlSlate } from "./demo";
import { easternDate, loadNhlSlate, type NhlFeedReader } from "./provider";
import { createNhlTransport, currentNhlReceipt } from "./transport";
import type { NhlHistoryArchive } from "./archive";
import historySeed from "./history-seed.json";
import type { NhlSlate } from "./types";
import { attachNhlRecordedOdds } from "./odds-data";

const transport = createNhlTransport();
// The app has not enabled Cache Components. Next's Data Cache persists complete
// receipts across requests/deployments without re-stamping original source age.
const currentFeed = unstable_cache(transport, ["nhl-current-feed-v2"], { revalidate: 180 });
const finalFeed = unstable_cache(transport, ["nhl-final-feed-v3"], { revalidate: 604_800 });
const readFeed: NhlFeedReader = (path, kind) => kind === "final" ? finalFeed(path) : currentNhlReceipt(path, currentFeed, transport);

const pending = new Map<string, Promise<NhlSlate>>();
export const getNhlSlate = cache(async (collectionMs = 45_000, includeRecordedOdds = false) => {
  const now = new Date();
  if (DEMO) return createDemoNhlSlate(now);
  // Background boards may allow a longer cold-slate collection. Publisher and
  // quant callers retain their existing budget and source-freshness contract.
  const budget = Math.min(150_000, Math.max(1_000, collectionMs));
  const date = easternDate(now), key = `${date}:${budget}`;
  let collection = pending.get(key);
  if (!collection) {
    collection = loadNhlSlate({ date, asOf: now.toISOString(), read: readFeed, archive: historySeed as NhlHistoryArchive,
      deadline: Date.now() + budget }).finally(() => { pending.delete(key); });
    pending.set(key, collection);
  }
  const slate = await collection;
  // Token-authenticated publishers have no user cookie; only the viewer-facing
  // board reads RLS-protected bookmaker captures here. Quant loads its own copy.
  return includeRecordedOdds ? attachNhlRecordedOdds(slate) : slate;
});

export const getNhlSchedule = cache(async () => {
  const now = new Date();
  if (DEMO) return createDemoNhlSlate(now);
  return attachNhlRecordedOdds(await loadNhlSlate({ date: easternDate(now), asOf: now.toISOString(), read: readFeed, scheduleOnly: true }));
});
