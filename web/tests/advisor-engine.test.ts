import { describe, expect, it } from "vitest";
import { advisorQuoteStatus, ADVISOR_MAX_SEARCH_NODES, defaultAdvisorConstraints, rankEventPicks, searchAdvisor } from "@/lib/advisor/engine";
import type { AdvisorConstraints, AdvisorEvent, AdvisorModel, AdvisorQuote } from "@/lib/advisor/types";

const now = Date.parse("2026-11-15T16:00:00Z");
const iso = (offset = 0) => new Date(now + offset).toISOString();
const model = (probability: number): AdvisorModel => ({ probability, pushProbability: 0, kind: "recorded-model", asOf: iso(-60_000),
  version: "frozen-v1", sourceId: "forecast", runId: "run-1", status: "unvalidated", validation: "No prospective profitability established.", limitations: ["Research only."] });
function quote(id: string, american: number, bookKey = "book_a"): AdvisorQuote {
  return { id: `${id}:${bookKey}`, bookKey, book: bookKey === "book_a" ? "Book A" : "Book B", american, quotedAt: iso(-60_000), capturedAt: iso(-30_000), sourceId: "capture-1", source: "the-odds-api" };
}
export function event(id: string, home = 100, away = 200): AdvisorEvent {
  return { id, sport: "NBA", label: `${id} home vs ${id} away`, aliases: [`${id} home`, `${id} away`], startsAt: iso(3_600_000), status: "scheduled", evidenceAt: iso(-60_000), facts: [],
    lean: { selectionId: `${id}:home`, basis: "recorded-model", reasonFactIds: [] }, warnings: [], selections: ["home", "away"].map((side, i) => ({
      id: `${id}:${side}`, eventId: id, label: `${id} ${side} to win`, market: "moneyline", side, line: null, basis: "observed-market", model: model(i ? .4 : .6),
      quotes: [quote(`${id}:${side}`, i ? away : home)], warnings: [] })) };
}
const settings = (overrides: Partial<AdvisorConstraints> = {}): AdvisorConstraints => ({ ...defaultAdvisorConstraints(), minLegs: 2, maxLegs: 2, ...overrides });

describe("advisor evidence and event research", () => {
  it("keeps stale and unpriced events available for research while excluding their target prices", () => {
    const a = event("a"), b = event("b"); a.selections.forEach(s => s.quotes.forEach(q => q.quotedAt = iso(-1_200_000))); b.selections.forEach(s => s.quotes = []);
    expect(rankEventPicks([a, b], now).every(p => p.status === "lean")).toBe(true);
    const result = searchAdvisor([a, b], settings(), now);
    expect(result.status).toBe("unavailable"); expect(result.tickets).toEqual([]);
    expect(result.unavailable.map(r => r.code)).toEqual(expect.arrayContaining(["stale", "unpriced"]));
  });
  it("never calls a market favorite a model pick and keeps conditional probability explicit", () => {
    const nfl = event("nfl"); nfl.sport = "NFL"; nfl.lean!.basis = "market-favorite"; nfl.selections.forEach(s => s.model = null);
    expect(rankEventPicks([nfl], now)[0]).toMatchObject({ status: "pass", probability: null, basis: null });
    const a = event("a"); a.selections.forEach(s => s.model!.pushProbability = .1);
    expect(rankEventPicks([a], now)[0]).toMatchObject({ probability: .6, pushProbability: .1, probabilityMeaning: "conditional-on-no-push", model: { sourceId: "forecast", runId: "run-1" } });
  });
  it.each(["invalidated", "future", "expired", "missing-push", "different-run", "incoherent"])("passes unsupported model evidence: %s", kind => {
    const a = event("a");
    if (kind === "invalidated") a.selections.forEach(s => s.model!.status = "invalidated");
    if (kind === "future") a.selections.forEach(s => s.model!.asOf = iso(1));
    if (kind === "expired") a.selections.forEach(s => s.model!.validUntil = iso());
    if (kind === "missing-push") a.selections.forEach(s => s.model!.pushProbability = null);
    if (kind === "different-run") a.selections[1].model!.runId = "other";
    if (kind === "incoherent") a.selections[1].model!.probability = .9;
    expect(rankEventPicks([a], now)[0].status).toBe("pass");
  });
  it.each(["duplicate-side", "duplicate-id", "wrong-line", "different-source", "different-as-of"])("rejects malformed two-way model identity: %s", kind => {
    const a = event("a");
    if (kind === "duplicate-side") a.selections[1].side = "home";
    if (kind === "duplicate-id") a.selections[1].id = a.selections[0].id;
    if (kind === "wrong-line") a.selections[1].line = 3.5;
    if (kind === "different-source") { a.selections.forEach(s => { delete s.model!.runId; delete s.model!.snapshotId; }); a.selections[1].model!.sourceId = "different-source"; }
    if (kind === "different-as-of") a.selections[1].model!.asOf = iso(-120_000);
    expect(rankEventPicks([a], now)[0].status).toBe("pass");
  });
  it("rejects quote time reversal, future evidence, malformed prices and closed events", () => {
    const a = event("a"), s = a.selections[0], q = s.quotes[0];
    expect(advisorQuoteStatus(a, s, q, now)).toBe("fresh");
    for (const invalid of [{ ...q, quotedAt: iso(1) }, { ...q, capturedAt: iso(1) }, { ...q, capturedAt: iso(-90_000) },
      { ...q, american: Infinity }, { ...q, american: 110.1 }, { ...q, sourceId: "" }, { ...q, bookKey: "" }]) expect(advisorQuoteStatus(a, s, invalid, now)).toBe("invalid");
    expect(advisorQuoteStatus({ ...a, startsAt: iso(120_000) }, s, q, now)).toBe("closed");
    expect(advisorQuoteStatus(a, { ...s, basis: "research-only" }, q, now)).toBe("invalid");
  });
});

describe("deterministic target search", () => {
  it("finds exact boundary products, not rounded near misses or model fair odds", () => {
    const a = event("a", 150), b = event("b", 100);
    const selected = ["a:home", "b:home"];
    const exact = searchAdvisor([a, b], settings({ selectionIds: selected, minAmerican: 400, maxAmerican: 400 }), now);
    expect(exact.tickets[0]).toMatchObject({ calculatedDecimal: 5, calculatedAmerican: 400, fullTicketQuote: null, pricingBasis: "same-book-single-price-product" });
    a.selections[0].quotes[0].american = 149;
    expect(searchAdvisor([a, b], settings({ selectionIds: selected, minAmerican: 400, maxAmerican: 400 }), now).status).toBe("no-match");
    a.selections[0].quotes[0].american = 4600; b.selections[0].quotes[0].american = 200;
    expect(searchAdvisor([a, b], settings({ selectionIds: selected, minAmerican: 14000, maxAmerican: 14000 }), now).tickets[0].calculatedDecimal).toBe(141);
  });
  it("explores both outcomes without changing their model probabilities to reach a target", () => {
    const events = [event("a"), event("b")], before = JSON.stringify(events);
    const result = searchAdvisor(events, settings({ minAmerican: 800, maxAmerican: 800 }), now);
    expect(result.tickets).toHaveLength(1); expect(result.tickets[0].legs.map(l => l.selectionId)).toEqual(["a:away", "b:away"]);
    expect(JSON.stringify(events)).toBe(before); expect(result.tickets[0]).not.toHaveProperty("probability"); expect(result.tickets[0]).not.toHaveProperty("ev");
  });
  it("does not splice best prices from different books or repeat an event", () => {
    const a = event("a"), b = event("b"); b.selections.forEach(s => s.quotes = [quote(s.id, 200, "book_b")]);
    expect(searchAdvisor([a, b], settings(), now).tickets).toEqual([]);
    expect(searchAdvisor([a], settings(), now).tickets).toEqual([]);
    a.selections.forEach(s => s.quotes.push(quote(s.id, 100, "book_b")));
    const result = searchAdvisor([a, b], settings(), now);
    expect(result.tickets.length).toBeGreaterThan(0); expect(result.tickets.every(t => t.bookKey === "book_b" && new Set(t.legs.map(l => l.eventId)).size === t.legs.length)).toBe(true);
  });
  it("preserves locks outside the optional pool and fails conflicting or unpriced locks explicitly", () => {
    const events = [event("a"), event("b"), event("c")];
    const q = settings({ selectionIds: ["b:home", "c:home"], lockedSelectionIds: ["a:away"] });
    expect(searchAdvisor(events, q, now).tickets.every(t => t.legs.some(l => l.selectionId === "a:away"))).toBe(true);
    for (const lockedSelectionIds of [["missing"], ["a:home", "a:away"]]) expect(searchAdvisor(events, { ...q, lockedSelectionIds }, now).status).toBe("invalid");
    events[0].selections[1].quotes = [];
    const result = searchAdvisor(events, q, now); expect(result.tickets).toEqual([]); expect(result.unavailable.map(r => r.code)).toContain("unpriced_lock");
  });
  it("deduplicates receipts, uses latest prices, and rejects same-time price conflicts", () => {
    const a = event("a"), b = event("b"), q = a.selections[0].quotes[0];
    a.selections[0].quotes.push({ ...q, id: "older", quotedAt: iso(-120_000), american: 200 });
    const options = settings({ selectionIds: ["a:home", "b:home"], minAmerican: 300, maxAmerican: 300 });
    expect(searchAdvisor([a, b], options, now).tickets).toHaveLength(1);
    a.selections[0].quotes.push({ ...q, id: "conflict", american: 200 });
    expect(searchAdvisor([a, b], options, now).tickets).toEqual([]);
  });
  it("has stable results independent of source ordering and precise target distance ahead of lean ties", () => {
    const events = [event("a"), event("b"), event("c")], q = settings({ preferredAmerican: 800 });
    const a = searchAdvisor(events, q, now), b = searchAdvisor(events.toReversed().map(e => ({ ...e, selections: e.selections.toReversed() })), q, now);
    expect(a.tickets).toEqual(b.tickets); expect(a.tickets[0].calculatedAmerican).toBe(800);
  });
  it("uses research lean agreement for equal-price ties, never a market-favorite shortcut", () => {
    const events = [event("a", 150, 150), event("b", 100, 100)];
    expect(searchAdvisor(events, settings(), now).tickets[0].legs.map(l => l.selectionId)).toEqual(["a:home", "b:home"]);
    events.forEach(e => { e.lean!.basis = "market-favorite"; e.selections.forEach(s => s.model = null); });
    expect(searchAdvisor(events, settings(), now).tickets[0].legs.map(l => l.selectionId)).toEqual(["a:away", "b:away"]);
  });
  it("expires at the first quote or pregame cutoff and separates entered-stake return from profit", () => {
    const a = event("a", 150), b = event("b", 100); b.startsAt = iso(5 * 60_000);
    const q = settings({ selectionIds: ["a:home", "b:home"], stake: 10 });
    const ticket = searchAdvisor([a, b], q, now).tickets[0];
    expect(ticket).toMatchObject({ expiresAt: iso(3 * 60_000), allWinReturn: 50, allWinProfit: 40 });
    expect(searchAdvisor([a, b], q, now + 3 * 60_000).tickets).toEqual([]);
  });
  it("bounds large searches without claiming no candidates or a global optimum", () => {
    const events = Array.from({ length: 25 }, (_, i) => event(`e${String(i).padStart(2, "0")}`, 100, 100));
    const result = searchAdvisor(events, settings({ maxLegs: 8, maxAmerican: 100000 }), now);
    expect(result.search).toEqual({ visited: ADVISOR_MAX_SEARCH_NODES, complete: false });
    expect(result.tickets.length).toBeGreaterThan(0); expect(result.unavailable.map(r => r.code)).toContain("search_limited");
  });
  it("rejects invalid constraints and fabricated research lines even with an attached price", () => {
    const events = [event("a"), event("b")]; events.forEach(e => e.selections.forEach(s => s.basis = "research-only"));
    expect(searchAdvisor(events, settings(), now).tickets).toEqual([]);
    for (const invalid of [{ minAmerican: 99 }, { maxAmerican: 100001 }, { count: 7 }, { maxLegs: 9 }, { minAmerican: 15000, maxAmerican: 400 }, { stake: NaN }])
      expect(searchAdvisor(events, settings(invalid), now).status).toBe("invalid");
  });
});
