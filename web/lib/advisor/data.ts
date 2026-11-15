import "server-only";
import { getGames, getPicks, getSlate, assertSnapshot } from "../data";
import { getSchedule } from "../scheduleData";
import { getNhlSlateForDate } from "../nhl/data";
import { getNflSlate } from "../nfl/data";
import { upcomingUfcResearch } from "../ufc/analysis-data";
import { supabaseServer } from "../supabase/server";
import { DEMO } from "../env";
import type { Candidate } from "../quant/types";
import type { CrossSport } from "../quant/capture";
import type { AdvisorData, AdvisorEvent, AdvisorSport } from "./types";
import { advisorDate, attachCrossCaptures, nbaAdvisorEvents, nflAdvisorEvents, nhlAdvisorEvents, ufcAdvisorEvents, validAdvisorDate, verifiedCrossCapture } from "./adapters";
import { createAdvisorDemo } from "./demo";
import { getGameMarketCaptures } from "../markets/game-data";
import { attachNbaGameMarkets, attachNhlGameMarkets } from "./adapters";

export interface AdvisorDataRequest { sports: AdvisorSport[]; date?: string }
const supported: AdvisorSport[] = ["NBA", "NHL", "NFL", "UFC"];

async function storedCaptures(sport: CrossSport, now: number, date?: string) {
  const db = await supabaseServer();
  let query = db.from("quant_reports").select("id,created_at,report").eq("sport", sport.toLowerCase()).eq("kind", "capture").eq("report->>schema", "slide-market-capture-v1");
  // Selected historical dates must not silently return the most recent slate.
  if (date && date < advisorDate(now)) query = query.gte("created_at", new Date(Date.parse(`${date}T00:00:00Z`) - 3 * 86_400_000).toISOString()).lte("created_at", new Date(Date.parse(`${date}T00:00:00Z`) + 2 * 86_400_000).toISOString());
  else query = query.gte("created_at", new Date(now - 7 * 86_400_000).toISOString());
  const result = await query.order("created_at", { ascending: false }).order("id").limit(32).abortSignal(AbortSignal.timeout(6_000));
  if (result.error) throw Error("Stored capture query unavailable.");
  const captures = (result.data ?? []).flatMap(row => { const valid = verifiedCrossCapture(row, sport, now); return valid ? [valid] : []; });
  return { captures, warnings: captures.length !== (result.data?.length ?? 0) ? [`${sport}: some saved captures failed source validation and were withheld.`] : [] };
}

function ufcCandidates(fights: Awaited<ReturnType<typeof upcomingUfcResearch>>): Candidate[] {
  return fights.flatMap(fight => [0, 1].map(side => ({ id: `ufc:${fight.eventId}:${fight.fightId}:${side}`, sport: "UFC" as const, eventId: `${fight.eventId}:${fight.fightId}`, event: fight.names.join(" vs "), participant: fight.names[side], participantId: fight.fighterIds[side],
    label: `${fight.names[side]} to win`, market: "moneyline", selection: String(side), line: null, startsAt: fight.date, book: null, price: null, quotedAt: null, pMarket: null,
    asOf: fight.forecast.evidence.asOf, predictionId: `${fight.fightId}:${fight.forecast.evidence.asOf}`, modelVersion: fight.forecast.evidence.modelVersion,
    pModel: fight.forecast.probability === null ? null : side === 0 ? fight.forecast.probability : 1 - fight.forecast.probability, pPush: 0, samplingInterval: null,
    ufcQuality: { minimumPriorBouts: fight.forecast.sample, unusualInputs: fight.forecast.diagnostics?.unusualInputs.length ?? 999 },
    passReasons: ["No verified sportsbook price is attached.", ...(fight.forecast.probability === null ? [fight.forecast.reason] : [])], source: fight.forecast.evidence.source,
    modelContext: JSON.stringify({ facts: fight.forecast.evidence.facts, limitations: fight.forecast.evidence.limitations }) })));
}

/** Read-only, authenticated source adapters. No odds-provider call or model promotion occurs here. */
export async function getAdvisorData({ sports, date }: AdvisorDataRequest): Promise<AdvisorData> {
  const now = Date.now(), asOf = new Date(now).toISOString(), selected = date ?? advisorDate(now);
  if (!validAdvisorDate(selected)) throw Error("Choose a valid date in YYYY-MM-DD format.");
  if (!Array.isArray(sports) || sports.some(sport => !supported.includes(sport))) throw Error("Unsupported advisor sport.");
  const unique = [...new Set(sports)];
  if (DEMO) return createAdvisorDemo(unique, selected, now);
  const warnings: string[] = ["Research estimates are not validated betting recommendations. Recorded single prices do not establish an available full-ticket quote."], events: AdvisorEvent[] = [];
  const results = await Promise.allSettled(unique.map(async sport => {
    if (sport === "NBA") {
      const [schedule, currentMarkets] = await Promise.all([getSchedule(selected), getGameMarketCaptures("NBA", now)]);
      const loaded = await Promise.allSettled([getSlate(selected), getGames(selected), getPicks(selected)]);
      const slate = loaded[0].status === "fulfilled" ? loaded[0].value : null;
      const games = loaded[1].status === "fulfilled" ? loaded[1].value : [];
      const picks = loaded[2].status === "fulfilled" ? loaded[2].value : [];
      let coherent = loaded.every(r => r.status === "fulfilled");
      if (coherent) try { await assertSnapshot(selected, slate); } catch { coherent = false; }
      const messages = loaded.some(r => r.status === "rejected") || !coherent ? ["NBA: saved analysis could not be read as one coherent snapshot. Schedule facts remain available."] : [];
      if (!slate) messages.push(`NBA: no model publication exists for ${selected}.`);
      if (schedule.status !== "verified") messages.push("NBA: current schedule verification is unavailable; any recorded games are exploration only.");
      return { events: attachNbaGameMarkets(nbaAdvisorEvents(coherent ? slate : null, games, coherent ? picks : [], schedule, now), schedule, currentMarkets.captures, now), warnings: [...messages, ...currentMarkets.warnings] };
    }
    if (sport === "NFL") {
      const slate = await getNflSlate(selected);
      return { events: nflAdvisorEvents(slate, selected, now), warnings: slate.warnings.map(w => `NFL: ${w}`) };
    }
    const captures = await storedCaptures(sport, now, selected).catch(() => ({ captures: [], warnings: [`${sport}: recorded sportsbook captures could not be loaded.`] }));
    if (sport === "NHL") {
      const [slate, currentMarkets] = await Promise.all([getNhlSlateForDate(selected, 8_000), getGameMarketCaptures("NHL", now)]);
      return { events: attachNhlGameMarkets(attachCrossCaptures(nhlAdvisorEvents(slate, now), captures.captures, "NHL", now, selected), slate, currentMarkets.captures, now), warnings: [...captures.warnings, ...currentMarkets.warnings, ...slate.warnings.map(w => `NHL: ${w}`)] };
    }
    // UFC has cards, not a daily game slate. Today's default explicitly shows the next announced card.
    const exactDate = selected === advisorDate(now) ? undefined : selected;
    const fights = await upcomingUfcResearch(false, exactDate).catch(() => []);
    const messages = [...captures.warnings, ...(exactDate ? [] : ["UFC: next announced card; not a today-only slate."])];
    if (!fights.length) messages.push("UFC: no supported upcoming forecast was available for this scope; retained historical captures may still be explored.");
    return { events: attachCrossCaptures(ufcAdvisorEvents(ufcCandidates(fights), now), captures.captures, "UFC", now, exactDate), warnings: messages };
  }));
  results.forEach((result, index) => { if (result.status === "fulfilled") { events.push(...result.value.events); warnings.push(...result.value.warnings); } else warnings.push(`${unique[index]}: source data is temporarily unavailable. Other sports remain available.`); });
  return { asOf, events: events.sort((a, b) => (a.startsAt ?? "").localeCompare(b.startsAt ?? "") || a.id.localeCompare(b.id)), warnings: [...new Set(warnings)], demo: false };
}
