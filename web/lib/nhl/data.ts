import "server-only";
import { cache } from "react";
import { unstable_cache } from "next/cache";
import { DEMO } from "@/lib/env";
import { createDemoNhlSlate } from "./demo";
import { easternDate, loadNhlSlate, type NhlFeedReader } from "./provider";
import { createNhlTransport, currentNhlReceipt } from "./transport";
import type { NhlHistoryArchive } from "./archive";
import historySeed from "./history-seed.json";

const transport = createNhlTransport();
// The app has not enabled Cache Components. Next's Data Cache persists complete
// receipts across requests/deployments without re-stamping original source age.
const currentFeed = unstable_cache(transport, ["nhl-current-feed-v2"], { revalidate: 180 });
const finalFeed = unstable_cache(transport, ["nhl-final-feed-v3"], { revalidate: 604_800 });
const readFeed: NhlFeedReader = (path, kind) => kind === "final" ? finalFeed(path) : currentNhlReceipt(path, currentFeed, transport);

export const getNhlSlate = cache(async () => {
  const now = new Date();
  if (DEMO) return createDemoNhlSlate(now);
  return loadNhlSlate({ date: easternDate(now), asOf: now.toISOString(), read: readFeed, archive: historySeed as NhlHistoryArchive });
});
