import { defaultAdvisorConstraints } from "@/lib/advisor/engine";
import type { AdvisorData, AdvisorEvent, AdvisorSearch, AdvisorSport } from "@/lib/advisor/types";
export const advisorNow = Date.parse("2026-11-15T16:00:00Z");
export function advisorEvent(sport: AdvisorSport, id: string): AdvisorEvent {
  return { id: `${sport}:${id}`, sport, label: `${sport} Home at Away`, startsAt: "2026-11-15T23:00:00Z", status: "scheduled",
    evidenceAt: "2026-11-15T15:59:00Z", facts: [{ id: `${id}:history`, label: "Prior games", value: "Eight prior completed games.", source: "Recorded results", asOf: "2026-11-15T15:59:00Z" }],
    lean: { selectionId: `${sport}:${id}:home`, basis: "recorded-model", reasonFactIds: [`${id}:history`] }, warnings: [],
    selections: ["home", "away"].map((side, index) => ({ id: `${sport}:${id}:${side}`, eventId: `${sport}:${id}`, label: `${sport} ${side} to win`,
      market: "moneyline", side, line: null, basis: "observed-market", warnings: [], model: { probability: index ? .4 : .6, pushProbability: 0,
        kind: "recorded-model", asOf: "2026-11-15T15:58:00Z", version: `${sport}-version`, sourceId: `${sport}-source`, runId: `${sport}-run`, snapshotId: `${sport}-snapshot`,
        status: "unvalidated", validation: "No prospective validation.", limitations: ["Research evidence only."] },
      quotes: [{ id: `${sport}:${id}:${side}:quote`, bookKey: "book", book: "Recorded Book", american: 150,
        quotedAt: "2026-11-15T15:59:00Z", capturedAt: "2026-11-15T15:59:01Z", sourceId: `${sport}-capture`, source: "the-odds-api" }] })) };
}
export function advisorFixture(): AdvisorData { return { asOf: new Date(advisorNow).toISOString(), events: [advisorEvent("NBA", "1"), advisorEvent("NHL", "2")], warnings: [] }; }
export function emptyAdvisorResult(sports: AdvisorSport[] = ["NBA", "NHL"]): AdvisorSearch {
  return { asOf: new Date(advisorNow).toISOString(), constraints: defaultAdvisorConstraints(sports), status: "unavailable", tickets: [], unavailable: [], search: { visited: 0, complete: true }, explanationFacts: [] };
}
