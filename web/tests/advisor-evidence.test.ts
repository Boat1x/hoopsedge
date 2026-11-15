import { describe, expect, it } from "vitest";
import { advisorEventInScope, advisorEvidence, computedAdvisorExplanation } from "@/lib/advisor/evidence";
import { advisorFixture, emptyAdvisorResult } from "./advisor-api-fixtures";

describe("advisor evidence scope and bounds", () => {
  it("uses only interpreted sports and does not retain a previously focused pick", () => {
    const data = advisorFixture(), result = emptyAdvisorResult(["NHL"]);
    const packet = advisorEvidence(data, result, "NBA:1:home");
    expect(packet.sport).toBe("NHL"); expect(JSON.stringify(packet)).not.toContain("NBA-version");
    expect(packet.facts.some(f => f.label.includes("NBA"))).toBe(false);
    expect(packet.facts.some(f => f.label.includes("NHL"))).toBe(true);
    expect(packet.title).toBe("Slide parlay research");
  });
  it("treats an explicit empty event filter as no events and does not substitute other evidence", () => {
    const result = emptyAdvisorResult(); result.constraints.eventIds = [];
    const packet = advisorEvidence(advisorFixture(), result, "NBA:1:home");
    expect(packet.facts.some(f => f.id.startsWith("event"))).toBe(false);
    expect(packet.facts.find(f => f.id === "coverage")?.value).toContain("No other sport or matchup was substituted");
  });
  it("supports exact namespaced event filters and validates a missing selected pick", () => {
    const data = advisorFixture(), result = emptyAdvisorResult(); result.constraints.eventIds = ["NHL:NHL:2"];
    expect(advisorEventInScope(data.events[0], result.constraints)).toBe(false);
    expect(advisorEvidence(data, result).sport).toBe("NHL");
    expect(() => advisorEvidence(data, result, "nonexistent")).toThrow(/unavailable/);
  });
  it("keeps quoted and model provenance separate without inventing an edge", () => {
    const packet = advisorEvidence(advisorFixture(), emptyAdvisorResult(), "NBA:1:home");
    const model = packet.facts.find(f => f.id.endsWith("_selection0"))!;
    const quote = packet.facts.find(f => f.id.endsWith("_quote0"))!;
    expect(model.value).toContain("60.0%"); expect(model.value).toContain("NBA-source");
    expect(quote.value).toContain("NBA-capture"); expect(quote.value).toContain("+150");
    expect(packet.limitations.join(" ")).toContain("No joint ticket win probability or expected value");
  });
  it("bounds oversized source fields while retaining citable deterministic fallback facts", () => {
    const data = advisorFixture(), result = emptyAdvisorResult();
    data.warnings = Array(20).fill("\\\u0000Long warning ".repeat(4000));
    data.events = Array.from({ length: 20 }, () => structuredClone(data.events[0]));
    data.events.forEach(e => { e.label = "Long event ".repeat(4000); e.facts = Array.from({ length: 10 }, (_, i) => ({ id: String(i), label: "Large label ".repeat(4000), value: "Large fact ".repeat(8000), source: "source", asOf: data.asOf })); e.selections.forEach(s => { s.model!.version = "version ".repeat(8000); s.model!.limitations = ["limit ".repeat(8000)]; }); });
    const packet = advisorEvidence(data, result), fallback = computedAdvisorExplanation(packet);
    expect(JSON.stringify(packet).length).toBeLessThanOrEqual(24_000);
    expect(packet.title.length).toBeLessThanOrEqual(400); expect(packet.modelVersion.length).toBeLessThanOrEqual(600);
    expect(fallback.status).toBe("computed");
    const ids = new Set(packet.facts.map(f => f.id));
    expect([...fallback.summary, ...fallback.counterpoints].every(claim => claim.evidenceIds.every(id => ids.has(id)))).toBe(true);
    expect(fallback).toEqual(computedAdvisorExplanation(packet));
  });
});
