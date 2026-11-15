import "server-only";
import { cache } from "react";
import { unstable_cache } from "next/cache";
import { DEMO } from "@/lib/env";
import { selectedDate } from "./dates";
import { loadNflSlate, NFL_SCOREBOARD_URL } from "./provider";
import { createDemoNflSlate } from "./demo";
import { parseNflScoreboard } from "./normalize";
import { getNflMarketCaptures } from "./market-data";
import { nflMarketsForGame } from "./markets";

const readYear = unstable_cache(async (year: number) => {
  const url = `${NFL_SCOREBOARD_URL}?dates=${year}&limit=1000`;
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(12_000), headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`NFL scoreboard returned ${response.status}`);
  // Only normalized schedules and results enter the persistent cache. The
  // scoreboard's unrelated bookmaker payload is discarded at this boundary.
  return { ...parseNflScoreboard(await response.json()), source: { url, fetchedAt: new Date().toISOString() } };
}, ["nfl-scoreboard-v1"], { revalidate: 120 });

export const getNflSlate = cache(async (date?: string) => {
  const now = new Date(), selected = selectedDate(date, now);
  if (DEMO) return createDemoNflSlate(selected, now);
  const [slate, stored] = await Promise.all([loadNflSlate(selected, readYear, now), getNflMarketCaptures(now.getTime())]);
  if (stored.warning) slate.warnings.push(stored.warning);
  slate.games = slate.games.map(row => ({ ...row, markets: nflMarketsForGame(row.game, stored.captures, Date.now()) }));
  return slate;
});
