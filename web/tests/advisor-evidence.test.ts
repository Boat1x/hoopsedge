import { describe, expect, it } from "vitest";
import { advisorEventInScope, advisorEvidence, computedAdvisorExplanation } from "@/lib/advisor/evidence";
import { searchAdvisor } from "@/lib/advisor/engine";
import { advisorFixture, advisorNow, emptyAdvisorResult } from "./advisor-api-fixtures";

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
  it("uses the latest requested-book quote instead of the first or a newer unrelated book", () => {
    const data = advisorFixture(), result = emptyAdvisorResult(), selection = data.events[0].selections[0], original = selection.quotes[0];
    selection.quotes.push(
      { ...original, id: "fanduel-old", bookKey: "fanduel", book: "FanDuel", american: 200, quotedAt: "2026-11-15T15:58:30Z" },
      { ...original, id: "fanduel-new", bookKey: "fanduel", book: "FanDuel", american: 220, quotedAt: "2026-11-15T15:59:30Z", capturedAt: "2026-11-15T15:59:31Z" },
      { ...original, id: "other-newer", bookKey: "other", book: "Other Book", american: 900, quotedAt: "2026-11-15T15:59:45Z", capturedAt: "2026-11-15T15:59:46Z" });
    result.constraints.bookKey = "fanduel";
    const before = JSON.stringify(selection.quotes), packet = advisorEvidence(data, result, selection.id);
    const fact = packet.facts.find(f => f.id === "event1_quote0")!;
    expect(fact.value).toContain("FanDuel: +220"); expect(fact.value).toContain("15:59:30Z");
    expect(fact.value).not.toContain("Other Book"); expect(fact.value).not.toContain("+200");
    expect(JSON.stringify(selection.quotes)).toBe(before);
    delete result.constraints.bookKey;
    expect(advisorEvidence(data, result, selection.id).facts.find(f => f.id === "event1_quote0")!.value).toContain("Other Book: +900");
  });
  it("states a missing requested bookmaker explicitly without substituting a price", () => {
    const data = advisorFixture(), result = emptyAdvisorResult(); result.constraints.bookKey = "fanduel";
    const packet = advisorEvidence(data, result, "NBA:1:home"), fact = packet.facts.find(f => f.id === "event1_quote0")!;
    expect(fact.label).toContain("unavailable"); expect(fact.value).toContain("requested bookmaker fanduel");
    expect(fact.value).toContain("No other bookmaker was substituted");
    expect(fact.value).not.toContain("+150"); expect(fact.value).not.toContain("Recorded Book");
    expect(packet.facts.find(f => f.id === "event1_selection0")!.value).toContain("60.0%");
  });
  it("retains the exact ticket quote even when a newer same-book observation exists", () => {
    const data = advisorFixture(), constraints = emptyAdvisorResult().constraints, result = searchAdvisor(data.events, constraints, advisorNow);
    const selection = data.events[0].selections[0], original = selection.quotes[0];
    expect(result.tickets[0].legs.some(leg => leg.selectionId === selection.id)).toBe(true);
    selection.quotes.push({ ...original, id: "newer", american: 999, quotedAt: "2026-11-15T15:59:30Z", capturedAt: "2026-11-15T15:59:31Z" });
    const fact = advisorEvidence(data, result, selection.id).facts.find(f => f.id === "event1_quote0")!;
    expect(fact.value).toContain("Recorded Book: +150"); expect(fact.value).not.toContain("+999");
    selection.quotes = selection.quotes.filter(quote => quote.id !== original.id);
    expect(advisorEvidence(data, result, selection.id).facts.find(f => f.id === "event1_quote0")!.value).toContain("exact quote used by this ticket is unavailable");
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
