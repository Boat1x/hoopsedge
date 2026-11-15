import "server-only";
import { cache } from "react";
import { supabaseServer } from "../supabase/server";
import { nhlRecordedOdds } from "./odds";
import type { NhlSlate } from "./types";
import { getGameMarketCaptures } from "../markets/game-data";
import { mergeNhlRecordedOdds, nhlIndependentOdds } from "../markets/nhl";

/** Authenticated, RLS-protected stored captures; never an odds-provider request. */
const readCapture = cache(async () => {
  try {
    const db = await supabaseServer();
    const { data, error } = await db.from("quant_reports").select("id,report,created_at")
      .eq("sport", "nhl").eq("kind", "capture").eq("report->>schema", "slide-market-capture-v1").order("created_at", { ascending: false }).limit(1)
      .abortSignal(AbortSignal.timeout(3_000));
    return { capture: data?.[0] ?? null, failed: Boolean(error) };
  } catch { return { capture: null, failed: true }; }
});

export async function attachNhlRecordedOdds(slate: NhlSlate): Promise<NhlSlate> {
  if (slate.source === "demo") return slate;
  const now = Date.now();
  const [{ capture, failed }, current] = await Promise.all([readCapture(), getGameMarketCaptures("NHL", now)]);
  const games = slate.games.map(row => ({ ...row, odds: mergeNhlRecordedOdds(nhlRecordedOdds(capture, row.game, now), nhlIndependentOdds(row.game, current.captures, now, slate.games.map(item => item.game))) }));
  return { ...slate, games, warnings: [...slate.warnings, ...current.warnings], oddsStatus: games.some(row => row.odds.length) ? "available" : failed || current.warnings.length ? "unavailable" : "empty" };
}
