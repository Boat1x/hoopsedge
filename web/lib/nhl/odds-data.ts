import "server-only";
import { cache } from "react";
import { supabaseServer } from "../supabase/server";
import { nhlRecordedOdds } from "./odds";
import type { NhlSlate } from "./types";

/** Authenticated, RLS-protected stored captures; never an odds-provider request. */
const readCapture = cache(async () => {
  try {
    const db = await supabaseServer();
    const { data, error } = await db.from("quant_reports").select("id,report,created_at")
      .eq("sport", "nhl").eq("kind", "capture").order("created_at", { ascending: false }).limit(1)
      .abortSignal(AbortSignal.timeout(3_000));
    return { capture: data?.[0] ?? null, failed: Boolean(error) };
  } catch { return { capture: null, failed: true }; }
});

export async function attachNhlRecordedOdds(slate: NhlSlate): Promise<NhlSlate> {
  if (slate.source === "demo") return slate;
  const { capture, failed } = await readCapture();
  const games = slate.games.map(row => ({ ...row, odds: nhlRecordedOdds(capture, row.game) }));
  return { ...slate, games, oddsStatus: failed ? "unavailable" : games.some(row => row.odds.length) ? "available" : "empty" };
}
