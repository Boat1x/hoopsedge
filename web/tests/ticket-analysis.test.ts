import { describe, expect, it } from "vitest";
import { evaluateHypothetical } from "@/lib/ticketAnalysis";
import { validAnalysisLegs, verifyTicket } from "@/lib/verifyTicket";
import type { TicketQuote } from "@/lib/ticketQuote";
import type { Leg } from "@/lib/legs";

describe("hypothetical settlement states", () => {
  // 20% all-win, 10% no-loss void, 20% void with a losing leg, 50% loss without void.
  const distribution = { pModel: .2, pAnyPush: .3, pPush: .1 };
  it("calculates payout separately from EV and never invents reduced-leg payouts", () => {
    for (const rule of ["unknown", "reprice", "binary"] as const) {
      const result = evaluateHypothetical(distribution, 500, 10, "Example book", rule);
      expect(result.payout).toBe(60);
      expect(result.profitIfAllWin).toBe(50);
      expect(result.expectedProfit).toBeNull();
    }
  });
  it("distinguishes a full refund on any void from loss-overrides-void settlement", () => {
    expect(evaluateHypothetical(distribution, 500, 10, "Book", "any_void_refund").expectedProfit).toBeCloseTo(5);
    expect(evaluateHypothetical(distribution, 500, 10, "Book", "loss_overrides_void").expectedProfit).toBeCloseTo(3);
    expect(evaluateHypothetical({ pModel: .2, pAnyPush: 0, pPush: 0 }, 500, 10, "Book", "binary").expectedProfit).toBeCloseTo(2);
  });
  it("withholds EV for incoherent distributions and rejects invalid price/stake", () => {
    for (const bad of [{ ...distribution, pModel: NaN }, { ...distribution, pModel: .9 }, { ...distribution, pPush: .4 }])
      expect(evaluateHypothetical(bad, 500, 10, "Book", "any_void_refund").expectedProfit).toBeNull();
    expect(() => evaluateHypothetical(distribution, 50, 10, "Book", "unknown")).toThrow();
    expect(() => evaluateHypothetical(distribution, 500, Infinity, "Book", "unknown")).toThrow();
  });
});

describe("exact quote and independent validation status", () => {
  const now = Date.now(), run = "test-run";
  const legs: Leg[] = [{ game_id: "game", market: "total", selection: "over", line: 220.5 }, { game_id: "game", market: "moneyline", selection: "home", line: null }];
  const quote: TicketQuote = { source: "sportsbook", id: "exact-id", book: "Book A", run, legs, american: 500,
    quotedAt: new Date(now - 30_000).toISOString(), expiresAt: new Date(now + 60_000).toISOString(), settlement: "all_legs_must_play_refund" };
  it("requires exact venue, ticket, run, timestamps and settlement", () => {
    expect(verifyTicket(legs, "Book A", run, now, [quote]).execution.status).toBe("verified");
    for (const bad of [{ ...quote, book: "Book B" }, { ...quote, run: "old" }, { ...quote, quotedAt: new Date(now + 1000).toISOString() },
      { ...quote, expiresAt: new Date(now - 1).toISOString() }, { ...quote, legs: [{ ...legs[0], line: 221.5 }, legs[1]] }])
      expect(verifyTicket(legs, "Book A", run, now, [bad]).execution.status).toBe("unverified");
    const result = verifyTicket(legs, "Book A", run, now, [quote]);
    expect(result.model.status).toBe("unvalidated");
    expect(result.recommendation).toBe(false);
    expect(result.suggestedStake).toBeNull();
  });
  it("refuses spreads, duplicates, malformed and partial tickets", () => {
    expect(validAnalysisLegs(legs)).toBe(true);
    for (const bad of [[], [null], [legs[0], legs[0]], [{ ...legs[0], market: "spread" }], [{ ...legs[0], line: null }], [{ ...legs[0], selection: "invented" }]])
      expect(validAnalysisLegs(bad)).toBe(false);
  });
});
