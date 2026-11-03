import { verifiedMaterial } from "./fixtures/material";
import { describe, expect, it } from "vitest";
import { analysisLines, gameStatus, gameTakeaway, lineProbabilities, matchingMarkets, RECOMMENDATION_STATUS } from "@/lib/analysis";
import { eligibleOffer, pickAtOffer, quoteStatus, quoteTime, type Offer } from "@/lib/market";
import { legFromPick, matchPick, refreshLegQuote } from "@/lib/slip";
import type { Game, Pick, Projection } from "@/lib/types";
import type { Leg } from "@/lib/legs";

const run = "2026-11-02T22:56:00Z", now = Date.parse("2026-11-02T23:00:00Z");
const offer = (book = "A", quoted_at = run): Offer => ({ book, book_key: book.toLowerCase(), quoted_at, price: -110, fetched_at: run, material: verifiedMaterial(now), estimated_ev: .1, link: null });
const player: Projection = { game_id: "1", athlete_id: "2", player: "Test Player", team: "NYK", minutes: 32, status_note: null, proj: { pts: [23, 22.5, .49] } };
const row = (side = "over", line = 22.5, book = "A"): Pick => ({ id: 1, game_id: "1", market: "player", athlete_id: "2", player: player.player,
  stat: "pts", selection: side, line, book, price: -110, p_model: side === "over" ? .6 : .4, p_fair: .55,
  source_run: run, quoted_at: run, ev: .1, extra: { offers: [offer(book)], p_push: .05, model_sampling_interval: [.58, .62] } } as Pick);
const leg = row() as unknown as Leg;

describe("analysis-first boundaries", () => {
  it("keeps venue/line pairs separate and never builds a two-sided price from different books", () => {
    const groups = analysisLines([row(), row("under", 22.5, "B"), row("over", 23.5)], player, "pts", now);
    expect(groups).toHaveLength(3);
    expect(groups.find(g => g.book === "A" && g.line === 22.5)?.under).toBeUndefined();
    expect(groups.find(g => g.book === "B")?.over).toBeUndefined();
  });
  it("prefers usable recorded lines without ranking by EV", () => {
    const stale = row(); stale.extra!.offers[0] = { ...offer("A", "2026-11-02T20:00:00Z"), estimated_ev: 100 };
    const fresh = row("over", 23.5, "B"); fresh.extra!.offers[0].estimated_ev = -.2;
    expect(analysisLines([stale, fresh], player, "pts", now)[0].book).toBe("B");
  });
  it("compares only identical identities, lines and sides", () => {
    const rows = [row(), row("under"), row("over", 23.5), { ...row(), athlete_id: "other" }, { ...row(), game_id: "other" }];
    expect(matchingMarkets(rows, leg)).toEqual([rows[0]]);
    expect(matchingMarkets(rows, leg, true)).toEqual(rows.slice(0, 2));
    expect(matchingMarkets(rows, { ...leg, market: "spread" })).toEqual([]);
  });
  it("reports conditional model probabilities separately from push frequency and market blend", () => {
    const p = lineProbabilities([row()], leg);
    expect(p.over).toBe(.6); expect(p.under).toBeCloseTo(.4); expect(p.push).toBe(.05);
    expect(lineProbabilities([row()], { ...leg, line: 24.5 }).over).toBeNull();
  });
  it("preserves exact selected quote identity across refreshes and refuses a vanished book", () => {
    const p = row(); p.extra!.offers.push(offer("B"));
    const selected = legFromPick(pickAtOffer(p, p.extra!.offers[1]));
    expect(selected.book_key).toBe("b"); expect(selected.source_run).toBe(run);
    const newRun = { ...p, source_run: "next-run", extra: { ...p.extra!, offers: [offer("B", "2026-11-02T23:01:00Z")] } };
    const refreshed = refreshLegQuote(selected, matchPick([newRun], selected));
    expect(refreshed.book).toBe("B"); expect(refreshed.source_run).toBe("next-run");
    expect(refreshed.quoted_at).toBe("2026-11-02T23:01:00Z");
    expect(matchPick([{ ...p, extra: { ...p.extra!, offers: [offer("A")] } }], selected)).toBeUndefined();
  });
  it("rejects stale/future/invalid offers and formats missing timestamps honestly", () => {
    expect(eligibleOffer(offer(), now)).toBe(true);
    expect(eligibleOffer(offer("A", "2026-11-02T22:40:00Z"), now)).toBe(false);
    expect(eligibleOffer(offer("A", "2026-11-02T23:02:00Z"), now)).toBe(false);
    expect(eligibleOffer({ ...offer(), price: NaN }, now)).toBe(false);
    expect(quoteTime(null)).toBe("Quote time unavailable"); expect(quoteStatus("bad", now)).toBe("Invalid timestamp");
    expect(quoteTime(run)).toMatch(/Nov 2, 2026.*EST/);
  });
  it("does not fabricate live game status and closes pricing at two minutes", () => {
    expect(gameStatus("2026-11-02T23:03:00Z", now)).toBe("Pregame");
    expect(gameStatus("2026-11-02T23:02:00Z", now)).toBe("Pregame · pricing closed");
    expect(gameStatus("2026-11-02T22:00:00Z", now)).toContain("live status unavailable");
    expect(gameStatus(null, now)).toBe("Start time unavailable");
  });
  it("grounds a takeaway only in published outputs and names the global validation gate", () => {
    expect(gameTakeaway({ home_abbr: "NYK", away_abbr: "CHI", p_home_win: .6, proj_total: 220.2 } as Game)).toBe("The model leans NYK (60.0% win probability), with 220.2 combined points projected.");
    expect(gameTakeaway({ p_home_win: null } as Game)).toContain("unavailable");
    expect(RECOMMENDATION_STATUS).toBe("Validated recommendations not yet enabled");
  });
});
