import type { AdvisorData, AdvisorEvent, AdvisorSport } from "./types";
import { addResearchLean, advisorDate, ADVISOR_VALIDATION } from "./adapters";

/** Local-only fictional contracts exercise the UI. No real team or provider quote is borrowed. */
export function createAdvisorDemo(sports: AdvisorSport[], date: string, now = Date.now()): AdvisorData {
  const asOf = new Date(now).toISOString(), today = advisorDate(now);
  const startsAt = date === today ? new Date(now + 6 * 3_600_000).toISOString() : `${date}T23:00:00.000Z`;
  const specs: Array<[AdvisorSport, string, string, number]> = [
    ["NBA", "Demo Harbor", "Demo Summit", 100], ["NBA", "Demo Grove", "Demo Canyon", 150],
    ["NHL", "Demo Frost", "Demo Comets", 200], ["NHL", "Demo Glaciers", "Demo Aurora", 200],
    ["NFL", "Demo Valley", "Demo Coast", 4600], ["NFL", "Demo Prairie", "Demo Pines", 100],
    ["UFC", "Demo Fighter North", "Demo Fighter South", 150], ["UFC", "Demo Fighter East", "Demo Fighter West", 200],
  ];
  const events = specs.filter(([sport]) => sports.includes(sport)).map(([sport, home, away, american], i): AdvisorEvent => {
    const id = `demo:${sport}:${i}`, sourceId = `fictional-fixture:${id}`;
    const event: AdvisorEvent = { id, sport, label: `${away} vs ${home}`, startsAt, status: Date.parse(startsAt) > now ? "scheduled" : "unknown", evidenceAt: asOf, aliases: [home, away],
      facts: [{ id: `${id}:fact`, label: "Fictional UI fixture", value: "Invented teams, statistics, forecasts and prices for local acceptance. Not sports advice or real offers.", source: sourceId, asOf }],
      lean: null, warnings: ["DEMO ONLY — all event data and odds are fictional."], selections: [] };
    for (const side of ["home", "away"] as const) {
      const selectionId = `${id}:moneyline:${side}`;
      event.selections.push({ id: selectionId, eventId: id, label: `${side === "home" ? home : away} to win`, market: "moneyline", side, line: null, basis: "observed-market",
        model: sport === "NFL" ? null : { probability: side === "home" ? .57 : .43, pushProbability: 0, kind: sport === "NHL" ? "research-baseline" : "recorded-model", asOf, version: "fictional-ui-fixture-v1", sourceId, runId: sourceId,
          status: "unvalidated", validation: ADVISOR_VALIDATION, limitations: ["Fictional demonstration estimate, not an actual model output."] },
        quotes: ["demo_book", "demo_second_book"].map((bookKey, bookIndex) => ({ id: `${selectionId}:${bookKey}`, bookKey, book: bookIndex ? "Fictional Second Book" : "Fictional Demo Book", american: side === "home" ? american : -american - 20,
          quotedAt: new Date(now - 60_000).toISOString(), capturedAt: new Date(now - 30_000).toISOString(), sourceId: `${sourceId}:simulated-quote`, source: "the-odds-api" as const,
          oppositeAmerican: side === "home" ? -american - 20 : american, oppositeQuotedAt: new Date(now - 60_000).toISOString() })), warnings: ["Simulated capture schema; no provider request was made."] });
    }
    // A visible stale venue proves freshness is calculated, not assigned by the fixture/UI.
    event.selections[0].quotes.push({ ...event.selections[0].quotes[0], id: `${id}:stale`, bookKey: "demo_stale_book", book: "Fictional Stale Book", quotedAt: new Date(now - 3_600_000).toISOString(), capturedAt: new Date(now - 3_540_000).toISOString() });
    if (sport === "NHL") event.selections.push({ id: `${id}:illustrative-shots`, eventId: id, label: "Demo Skater over 2.5 shots on goal", market: "player", side: "over", line: 2.5, participantId: "demo-skater", stat: "shots_on_goal", basis: "research-only",
      model: { ...event.selections[0].model!, probability: .48 }, quotes: [], warnings: ["Illustrative threshold; no sportsbook offer exists."] });
    return addResearchLean(event);
  });
  return { asOf, events, demo: true, warnings: ["LOCAL FICTIONAL DEMO. All teams, forecasts and quotes are invented acceptance fixtures; production never uses them."] };
}
