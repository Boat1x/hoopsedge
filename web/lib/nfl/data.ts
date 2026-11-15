import "server-only";
import { cache } from "react";
import { unstable_cache } from "next/cache";
import { DEMO } from "@/lib/env";
import { selectedDate } from "./dates";
import { loadNflSlate } from "./provider";
import { createDemoNflSlate } from "./demo";
import { createNflTransport, currentNflReceipt } from "./transport";
import { getNflMarketCaptures } from "./market-data";
import { nflMarketsForGame } from "./markets";

const readFreshYear = createNflTransport();
const readCachedYear = unstable_cache(readFreshYear, ["nfl-scoreboard-v2"], { revalidate: 120 });
const readYear = (year: number) => currentNflReceipt(year, readCachedYear, readFreshYear);

export const getNflSlate = cache(async (date?: string) => {
  const now = new Date(), selected = selectedDate(date, now);
  if (DEMO) return createDemoNflSlate(selected, now);
  const [slate, stored] = await Promise.all([loadNflSlate(selected, readYear, now), getNflMarketCaptures(now.getTime())]);
  if (stored.warning) slate.warnings.push(stored.warning);
  slate.games = slate.games.map(row => ({ ...row, markets: nflMarketsForGame(row.game, stored.captures, Date.now()) }));
  return slate;
});
