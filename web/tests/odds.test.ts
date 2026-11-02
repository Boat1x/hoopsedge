import { describe, expect, it } from "vitest";

import {
  americanToDecimal,
  blend,
  decimalToAmerican,
  expectedValue,
  fairAmerican,
  kellyFraction,
  parseOdds,
  stakeFraction,
} from "@/lib/odds";
import { american, line, pct } from "@/lib/format";

describe("odds", () => {
  it("converts between American and decimal", () => {
    expect(americanToDecimal(-110)).toBeCloseTo(1.90909, 5);
    expect(americanToDecimal(150)).toBe(2.5);
    expect(decimalToAmerican(2.5)).toBe(150);
    expect(decimalToAmerican(1.5)).toBeCloseTo(-200, 9);
    expect(Number.isNaN(americanToDecimal(50))).toBe(true);
  });

  it("prices break-even and EV with pushes", () => {
    expect(fairAmerican(0.5)).toBeCloseTo(100, 9);
    expect(fairAmerican(0.25)).toBeCloseTo(300, 9);
    // 45% win, 10% push at +110: 0.45*1.1 - 0.45
    expect(expectedValue(0.45, 2.1, 0.1)).toBeCloseTo(0.045, 12);
  });

  it("sizes Kelly like the pipeline", () => {
    // p=0.55 at even money: f* = 0.1
    expect(kellyFraction(0.55, 2.0)).toBeCloseTo(0.1, 12);
    expect(kellyFraction(0.4, 2.0)).toBe(0);
    expect(stakeFraction(0.55, 2.0, 0, 0.25, false)).toBeCloseTo(0.02, 12); // capped at 2%
    expect(stakeFraction(0.3, 4.0, 0, 0.25, true)).toBeCloseTo(0.005, 12); // parlay cap 0.5%
  });

  it("blends in logit space", () => {
    expect(blend(0.7, 0.5, 0)).toBeCloseTo(0.5, 12);
    expect(blend(0.7, 0.5, 1)).toBeCloseTo(0.7, 12);
    expect(blend(0.7, null, 0.2)).toBe(0.7);
  });

  it("parses what people type", () => {
    expect(parseOdds("+150")).toBe(150);
    expect(parseOdds("-110")).toBe(-110);
    expect(parseOdds("1.91")).toBe(-110);
    expect(parseOdds("2.5")).toBe(150);
    expect(parseOdds("50")).toBeNull();
    expect(parseOdds("abc")).toBeNull();
  });

  it("formats", () => {
    expect(american(150)).toBe("+150");
    expect(american(-110.4)).toBe("-110");
    expect(line(-3.5, true)).toBe("-3.5");
    expect(line(0, true)).toBe("PK");
    expect(pct(0.634)).toBe("63%");
  });
});
