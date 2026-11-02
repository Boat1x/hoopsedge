import { describe, expect, it } from "vitest";

import { claims, unsupportedNumbers } from "@/lib/assistant/numbers";

const tool = {
  hit_chance: 0.423,
  fair_price: 136,
  clears_floor_at_or_better: 141,
  price_used_for_ev: 150,
  ev_per_dollar: 0.031,
  verdict: "Worth it at +150: expected return 3.1%.",
  legs: [{ book_price: "-110", blended_chance: 0.524 }],
};

describe("chat number check", () => {
  it("finds odds and percentages, not lines or dates", () => {
    const c = claims("Over 224.5 at -110 (52.4%) on 2026-11-02, fair +136, 3 legs, +1,250 long shot");
    expect(c.map((x) => x.text).sort()).toEqual(["+1,250", "+136", "-110", "52.4%"].sort());
  });

  it("accepts numbers that come from the tools, with rounding", () => {
    const reply = "Hits 42.3% (about 42%), fair +136. At +150 that's +3.1% expected return. The leg wins 52.4% at -110.";
    expect(unsupportedNumbers(reply, [tool])).toEqual([]);
  });

  it("flags numbers no tool produced", () => {
    const reply = "Hits 45% and the fair price is +120; I'd want +200.";
    expect(unsupportedNumbers(reply, [tool]).sort()).toEqual(["+120", "+200", "45%"].sort());
  });

  it("reads percentages written in tool text and the rules, and typographic minus signs", () => {
    const track = { draftkings_recent: "838 bets at 2%+ returned −2.6% (95% range −9.1% to +3.8%)" };
    const rules = "The app's minimum edge for a recommendation is 2%. Parlays are capped at 0.5% of bankroll.";
    const reply = "Recent DraftKings bets returned −2.6% (−9.1% to +3.8%), so the 2% floor matters; parlays cap at 0.5%.";
    expect(unsupportedNumbers(reply, [rules, track])).toEqual([]);
  });

  it("keeps the sign of odds", () => {
    expect(unsupportedNumbers("Take it at -136.", [tool])).toEqual(["-136"]);
  });
});
