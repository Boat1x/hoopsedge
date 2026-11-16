import { describe, expect, it } from "vitest";
import { advisorDate, attachCrossCaptures, nbaAdvisorEvents, nflAdvisorEvents, nhlAdvisorEvents, ufcAdvisorEvents, validAdvisorDate, verifiedCrossCapture } from "@/lib/advisor/adapters";
import { createAdvisorDemo } from "@/lib/advisor/demo";
import { advisorQuoteStatus, defaultAdvisorConstraints, rankEventPicks, searchAdvisor } from "@/lib/advisor/engine";
import { buildCapture, type QuoteEvent, type StoredCapture } from "@/lib/quant/capture";
import type { Candidate } from "@/lib/quant/types";
import type { Game, Pick, Slate } from "@/lib/types";
import type { ScheduleDay } from "@/lib/schedule";
import { createDemoNhlSlate } from "@/lib/nhl/demo";
import { createDemoNflSlate } from "@/lib/nfl/demo";

const at = Date.parse("2026-11-15T15:00:00Z"), captured = "2026-11-15T14:59:00Z", start = "2026-11-16T00:00:00Z";
function nba() {
  const material = { status: "verified_unchanged" as const, checked_at: captured, valid_until: "2026-11-15T15:03:00Z", material_input_version: "inputs1" };
  const slate: Slate = { slate_date: "2026-11-15", run_at: captured, model_version: "nba-v1", data_through: "2026-11-14", n_sims: 10_000, min_edge: .03, blend_weights: {}, injury_notes: [], meta: { prediction_run_id: "run1", quote_snapshot_id: "snapshot1", material_by_game: { "1": material } } };
  const game = { game_id: "1", home_abbr: "BOS", away_abbr: "NYK", home_name: "Boston Celtics", away_name: "New York Knicks", slate_date: "2026-11-15", start_utc: start, p_home_win: .62, proj_home: 115, proj_away: 109, proj_total: 224 } as Game;
  const schedule: ScheduleDay = { sport: "nba", schedule_date: "2026-11-15", status: "verified", games: [{ ...game, start_utc: start, status: "scheduled" }], source: "ESPN", source_at: captured, received_at: captured, source_hash: "abc", coverage: "complete" };
  const picks = ["home", "away"].map((side, i) => ({ game_id: "1", id: i, slate_date: "2026-11-15", market: "moneyline", selection: side, label: `${side} to win`, line: null, athlete_id: null, stat: null,
    prediction_run_id: "run1", quote_snapshot_id: "snapshot1", p_model: i ? .38 : .62, p_fair: .91, estimate_status: "compatible",
    extra: { prediction_run_id: "run1", analysis_snapshot_id: "snapshot1", p_push: 0, source: "simulation", recommendation_eligible: false, uncertainty: "research", model_sampling_interval: [.6, .64], offers: [
      { book_key: "sample_book", book: "Sample book", price: i ? 130 : -150, quoted_at: "2026-11-15T14:58:30Z", fetched_at: captured, estimated_ev: 0, link: null, prediction_run_id: "run1", quote_snapshot_id: "quote1", material },
    ] } })) as Pick[];
  return { slate, game, schedule, picks };
}
function capture(sport: "NHL" | "UFC" = "UFC"): StoredCapture {
  const estimates: Candidate[] = ["North", "South"].map((participant, i) => ({ id: `${sport.toLowerCase()}:card:bout:${i}`, sport, eventId: "card:bout", event: "North vs South", participant, participantId: `fighter${i}`, label: `${participant} to win`, market: "moneyline", line: null, selection: String(i), book: null, price: null, quotedAt: null, startsAt: start,
    modelVersion: "v1", predictionId: "frozen-run", asOf: captured, pModel: i ? .35 : .65, pPush: 0, pMarket: null, samplingInterval: null, passReasons: ["No verified sportsbook price is attached."], source: "Recorded forecast" }));
  const event: QuoteEvent = { id: "provider1", sport_key: sport === "UFC" ? "mma_mixed_martial_arts" : "icehockey_nhl", commence_time: start, home_team: "North", away_team: "South", bookmakers: [{ key: "sample_book", title: "Sample Book", markets: [{ key: "h2h", last_update: captured, outcomes: [{ name: "North", price: -130 }, { name: "South", price: 120 }] }] }] };
  return { id: "a".repeat(64), created_at: "2026-11-15T14:59:01Z", report: buildCapture(sport, estimates, [event], captured, captured, Date.parse(captured)) };
}

describe("advisor source adapters", () => {
  it('labels unavailable UFC diagnostics instead of displaying the internal sentinel as a count', () => {
    const row = capture();
    row.report.estimates[0].ufcQuality = { minimumPriorBouts:0, unusualInputs:999 };
    const [event] = ufcAdvisorEvents(row.report.estimates, at);
    expect(event.facts[0].value).toContain('model diagnostics unavailable');
    expect(event.facts[0].value).not.toContain('999');
  });
  it("isolates the selected date and distinguishes raw NBA model probabilities from blended values", () => {
    const f = nba(), [event] = nbaAdvisorEvents(f.slate, [f.game], f.picks, f.schedule, at);
    expect(event.selections[0].model?.probability).toBe(.62);
    expect(event.selections[0].quotes).toHaveLength(1);
    expect(event.selections[0].quotes[0]).toMatchObject({ sourceId: "quote1", runId: "run1", snapshotId: "quote1", oppositeAmerican: 130, capturedAt: captured });
    expect(rankEventPicks([event], at)[0]).toMatchObject({ status: "lean", probability: .62 });
    f.slate.slate_date = "2026-11-14";
    expect(nbaAdvisorEvents(f.slate, [f.game], f.picks, f.schedule, at)[0].selections).toEqual([]);
  });
  it("withholds mismatched starts, model identities and opposite quote contracts", () => {
    for (const change of ["start", "run", "opposite", "future", "missing_capture"]) {
      const f = nba();
      if (change === "start") f.game.start_utc = "2026-11-16T01:00:00Z";
      if (change === "run") f.picks[0].prediction_run_id = "wrong";
      if (change === "opposite") f.picks[1].extra!.offers[0].quote_snapshot_id = "other-capture";
      if (change === "future") f.picks[0].extra!.offers[0].quoted_at = "2026-11-15T15:01:00Z";
      if (change === "missing_capture") f.picks[0].extra!.offers[0].quote_snapshot_id = undefined;
      const event = nbaAdvisorEvents(f.slate, [f.game], f.picks, f.schedule, at)[0];
      expect(event.selections[0]?.quotes ?? [], change).toEqual([]);
    }
  });
  it("retains stale odds for exploration and invalidates changed models independently", () => {
    const f = nba();
    f.slate.meta.material_by_game!["1"].status = "material_changed";
    const [event] = nbaAdvisorEvents(f.slate, [f.game], f.picks, f.schedule, at + 3_600_000);
    expect(event.selections[0].model?.status).toBe("invalidated");
    expect(event.selections[0].quotes).toHaveLength(1);
    expect(advisorQuoteStatus(event, event.selections[0], event.selections[0].quotes[0], at + 3_600_000)).toBe("stale");
    expect(rankEventPicks([event], at)[0].status).toBe("pass");
  });
  it("rebuilds cross-sport prices from retained evidence, including a JSONB key-order round trip", () => {
    const row = capture(); row.report.offers[0].price = 9000;
    row.report.sourceEvents[0] = Object.fromEntries(Object.entries(row.report.sourceEvents[0]).reverse()) as unknown as QuoteEvent;
    const verified = verifiedCrossCapture(row, "UFC", at)!;
    expect(verified.report.offers[0].price).toBe(-130);
    for (const mutate of [(r: StoredCapture) => { r.created_at = "2026-11-15T16:00:00Z"; }, (r: StoredCapture) => { r.report.estimates[0].asOf = "2026-11-15T15:01:00Z"; }, (r: StoredCapture) => { r.report.receivedAt = "invalid"; }, (r: StoredCapture) => { r.report.estimates.push(r.report.estimates[0]); }]) {
      const invalid = capture(); mutate(invalid); expect(verifiedCrossCapture(invalid, "UFC", at)).toBeNull();
    }
  });
  it("never substitutes a newer UFC forecast for the frozen quote forecast", () => {
    const row = capture(), current = row.report.estimates.map((c, i) => ({ ...c, pModel: i ? .8 : .2, predictionId: "new-run" }));
    const [event] = attachCrossCaptures(ufcAdvisorEvents(current, at), [verifiedCrossCapture(row, "UFC", at)!], "UFC", at);
    expect(event.selections[0].model).toMatchObject({ probability: .65, runId: "frozen-run", snapshotId: row.id, sourceId: row.id });
    expect(event.selections[0].quotes[0]).toMatchObject({ runId: "frozen-run", sourceId: row.id });
    expect(rankEventPicks([event], at)[0].probability).toBe(.65);
    const bad = capture(); bad.report.estimates[0].passReasons.push("Input coverage is unsupported.");
    const [unsupported] = attachCrossCaptures(ufcAdvisorEvents(current, at), [verifiedCrossCapture(bad, "UFC", at)!], "UFC", at);
    expect(unsupported.selections[0].quotes).toHaveLength(1); // Real price is not model validity.
    expect(rankEventPicks([unsupported], at)[0].status).toBe("pass");
    const noCurrentModel = current.map(c => ({ ...c, pModel: null, passReasons: ["Latest fight statistics unavailable."] }));
    const [outdated] = attachCrossCaptures(ufcAdvisorEvents(noCurrentModel, at), [verifiedCrossCapture(row, "UFC", at)!], "UFC", at);
    expect(outdated.selections[0].model?.probability).toBe(.65);
    expect(outdated.selections[0].model?.status).toBe("unavailable");
    expect(rankEventPicks([outdated], at)[0].status).toBe("pass");
  });
  it("rejects rescheduled capture attachment and keeps historical evidence closed", () => {
    const row = capture(), events = ufcAdvisorEvents(row.report.estimates, at);
    events[0].startsAt = "2026-11-16T01:00:00Z";
    expect(attachCrossCaptures(events, [row], "UFC", at)[0].selections.every(s => !s.quotes.length)).toBe(true);
    expect(attachCrossCaptures([], [row], "UFC", at, "2026-11-14")).toEqual([]);
    const historical = attachCrossCaptures([], [row], "UFC", at + 86_400_000, "2026-11-15");
    expect(historical[0].status).toBe("unknown");
    expect(rankEventPicks(historical, at + 86_400_000)[0].status).toBe("pass");
  });
  it("keeps every NHL illustrative player threshold unpriced", () => {
    const slate = createDemoNhlSlate(new Date(at)), events = nhlAdvisorEvents(slate, at);
    const players = events.flatMap(e => e.selections).filter(s => s.market === "player");
    expect(players.length).toBeGreaterThan(0);
    expect(players.every(s => s.basis === "research-only" && s.quotes.length === 0)).toBe(true);
    expect(players.every(s => s.model?.kind === "research-baseline" && s.model.pushProbability === 0)).toBe(true);
  });
  it("does not infer NFL winner probabilities from descriptive scores or prices", () => {
    const slate = createDemoNflSlate("2026-11-15", new Date(at));
    const row = slate.games[0];
    row.markets = [{ providerEventId: "nfl-provider", home: row.game.home.name, away: row.game.away.name, startsAt: row.game.startsAt, bookKey: "sample_book", book: "Sample Book", market: "h2h", quotedAt: captured,
      sides: [{ selection: "home", price: -120, line: null }, { selection: "away", price: 110, line: null }], captureId: "capture-nfl", receivedAt: captured, capturedAt: captured, state: "fresh" }];
    const events = nflAdvisorEvents(slate, advisorDate(row.game.startsAt), at);
    expect(events.find(e => e.id === `NFL:${row.game.id}`)!.selections).toHaveLength(2);
    expect(events.every(e => e.lean === null && e.selections.every(s => s.model === null))).toBe(true);
    expect(nflAdvisorEvents(slate, "2026-11-01", at)).toEqual([]);
  });
  it("validates real calendar dates", () => { expect(validAdvisorDate("2026-02-29")).toBe(false); expect(validAdvisorDate("2028-02-29")).toBe(true); expect(validAdvisorDate("2026-13-01")).toBe(false); });
  it("labels fictional demo data and can exercise current target and stale-quote paths", () => {
    const data = createAdvisorDemo(["NBA", "NHL", "NFL", "UFC"], "2026-11-15", at);
    expect(data.demo).toBe(true); expect(data.events).toHaveLength(8);
    expect(data.events.every(e => e.label.includes("Demo") && e.warnings.some(w => w.includes("fictional")))).toBe(true);
    const constraints = { ...defaultAdvisorConstraints(), minAmerican: 14_000, maxAmerican: 14_000 };
    const result = searchAdvisor(data.events, constraints, at);
    expect(result.tickets.length).toBeGreaterThan(0);
    expect(result.tickets.every(ticket => Math.abs(ticket.calculatedAmerican - 14_000) < .01 && ticket.bookKey !== "demo_stale_book")).toBe(true);
    expect(rankEventPicks(data.events, at).filter(p => p.sport === "NFL").every(p => p.status === "pass")).toBe(true);
  });
});
