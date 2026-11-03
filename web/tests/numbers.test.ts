import { describe, expect, it } from "vitest";
import {
  claims,
  unsupportedNumbers,
  unsupportedChatNumbers,
} from "@/lib/assistant/numbers";

it("permits labeled conversation metadata but does not launder it into model probabilities or prices", () => {
  const context = { date: "2026-11-02", legs: 3, stake: 5 };
  expect(
    unsupportedChatNumbers(
      "For 2026-11-02, your three-leg request uses your $5 stake. I need one clarification.",
      context,
    ),
  ).toEqual([]);
  expect(
    unsupportedChatNumbers("It has a 3% chance and pays $5.", context),
  ).toEqual(["3%", "$5"]);
  expect(
    unsupportedChatNumbers(
      "For 2026-11-03, the four-leg ticket is ready.",
      context,
    ).length,
  ).toBeGreaterThan(0);
});

describe("untrusted model numerical prose", () => {
  it("rejects percentages, cash, decimal odds and signed prices", () => {
    expect(
      claims("52.4% at -110, decimal 1.91, stake $5 and return $500").map(
        (c) => c.text,
      ),
    ).toEqual(["52.4%", "-110", "1.91", "$5", "$500"]);
  });
  it("never treats user inputs or unrelated tool numbers as evidence", () => {
    expect(
      unsupportedNumbers("The book pays +9900", [
        "I want +9900",
        { athlete_id: 9900, fair_price: 9900 },
      ]),
    ).toEqual(["+9900"]);
  });
  it("does not launder losses into positive EV", () => {
    expect(
      unsupportedNumbers("Expected return +2.6%", [{ ev_per_dollar: -0.026 }]),
    ).toEqual(["+2.6%"]);
  });
  it("catches spelled numerical probabilities", () => {
    expect(unsupportedNumbers("It has a fifty percent chance")).not.toEqual([]);
  });
  it("allows qualitative explanations without prices or probabilities", () => {
    expect(
      unsupportedNumbers(
        "A same-game parlay needs a full-ticket sportsbook quote.",
      ),
    ).toEqual([]);
  });
});
