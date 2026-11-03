import { describe, expect, it } from "vitest";
import { standaloneResearch } from "@/lib/assistant/education";

describe("data-independent education and explicitly assumed binary arithmetic", () => {
  it.each(["Explain expected value", "What is no-vig probability?", "Explain correlation", "What are pushes and voids?", "Explain model probabilities", "How does implied probability work?"])("answers %s without forecast identity or a slip action", (q) => {
    const result = standaloneResearch(q)!;
    expect(result.reply).toContain("Educational explanation");
    expect(result.artifacts).toEqual([]); expect(result.proposals).toEqual([]);
    expect(result.slipAction).toBeUndefined();
  });
  it.each([["60", "+110", "0.2600"], ["50", "-110", "-0.0455"], ["0", "+100", "-1.0000"], ["100", "-200", "0.5000"]])("calculates %s percent at %s from stated assumptions", (p, odds, ev) => {
    const result = standaloneResearch(`Hypothetical binary win probability ${p}%, odds ${odds}`)!;
    expect(result.reply).toContain(`Expected net return per unit: ${ev}`);
    expect(result.reply).toContain("not a model forecast");
    expect(result.reply).toContain("no pushes or voids");
  });
  it.each(["Hypothetical binary probability 110%, odds +110", "Hypothetical binary probability -1%, odds +110", "Hypothetical binary probability 60%, odds +50"])("rejects invalid assumptions: %s", q => {
    expect(standaloneResearch(q)?.reply).toContain("invalid inputs");
  });
  it.each(["Hypothetical probability 60%, odds +110", "Hypothetical not binary probability 60%, odds +110", "Hypothetical binary probability 60%, odds +110 with pushes"])("withholds EV without unambiguous settlement: %s", q => {
    expect(standaloneResearch(q)?.reply).not.toContain("Expected net return");
    expect(standaloneResearch(q)?.reply).toContain("settlement assumption");
  });
  it("does not select between multiple probabilities or reinterpret a model/ticket request", () => {
    expect(standaloneResearch("Hypothetical binary probability 60% or 70%, odds +110")?.reply).toContain("one win probability");
    for (const q of ["Analyze my slip", "Brunson over 27.5 points", "Build a parlay", "What price do I need?", "Explain spreads"]) expect(standaloneResearch(q)).toBeNull();
  });
});
