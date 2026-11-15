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
import { parseSchedule } from "./normalize";
import { NHL_PREDICTIVE_VERSION } from "./model";
import { validDate } from "../slateDate";

const transport = createNhlTransport();
// The app has not enabled Cache Components. Next's Data Cache persists complete
// receipts across requests/deployments without re-stamping original source age.
const currentFeed = unstable_cache(transport, ["nhl-current-feed-v2"], { revalidate: 180 });
const finalFeed = unstable_cache(transport, ["nhl-final-feed-v3"], { revalidate: 604_800 });
const readFeed: NhlFeedReader = (path, kind) => kind === "final" ? finalFeed(path) : currentNhlReceipt(path, currentFeed, transport);

const pending = new Map<string, Promise<NhlSlate>>();
export const getNhlSlate = cache(async (collectionMs = 45_000, includeRecordedOdds = false) => {
  const slate = await getNhlSlateForDate(easternDate(new Date()), collectionMs);
  return includeRecordedOdds ? attachNhlRecordedOdds(slate) : slate;
});

/** Explicit selected-day research uses the same bounded transport and receipts. */
export const getNhlSlateForDate = cache(async (date: string, collectionMs = 45_000) => {
  const now = new Date();
  if (!validDate(date)) throw new Error("Invalid NHL date.");
  if (DEMO) return createDemoNhlSlate(now);
  if (date !== easternDate(now)) {
    const receipt = await readFeed(`/v1/schedule/${date}`, "current");
    const received = Date.parse(receipt.source.fetchedAt);
    if (receipt.source.url !== `https://api-web.nhle.com/v1/schedule/${date}` || !/^[a-f0-9]{64}$/.test(receipt.source.sha256)
      || !Number.isFinite(received) || received > Date.now() || Date.now() - received >= 600_000) throw new Error("Selected-date NHL schedule receipt is unavailable.");
    const games = parseSchedule(receipt.data, date);
    return { sport: "NHL", date, generatedAt: now.toISOString(), source: "nhl", status: games.length ? "ready" : "empty", modelVersion: NHL_PREDICTIVE_VERSION,
      sources: [receipt.source], warnings: ["Selected-date schedule only. Live NHL analysis is limited to the current day; retained captures are shown separately."],
      games: games.map(game => ({ game, projection: null, warnings: [], unavailableReason: "No live model was generated for this selected date." })) } satisfies NhlSlate;
  }
  // Background boards may allow a longer cold-slate collection. Publisher and
  // quant callers retain their existing budget and source-freshness contract.
  const budget = Math.min(150_000, Math.max(1_000, collectionMs));
  const key = `${date}:${budget}`;
  let collection = pending.get(key);
  if (!collection) {
    collection = loadNhlSlate({ date, asOf: now.toISOString(), read: readFeed, archive: historySeed as NhlHistoryArchive,
      deadline: Date.now() + budget }).finally(() => { pending.delete(key); });
    pending.set(key, collection);
  }
  return collection;
});

export const getNhlSchedule = cache(async () => {
  const now = new Date();
  if (DEMO) return createDemoNhlSlate(now);
  return attachNhlRecordedOdds(await loadNhlSlate({ date: easternDate(now), asOf: now.toISOString(), read: readFeed, scheduleOnly: true }));
});
