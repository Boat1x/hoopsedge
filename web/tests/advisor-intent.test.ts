import { describe, expect, it } from "vitest";
import { defaultAdvisorConstraints } from "@/lib/advisor/engine";
import { parseAdvisorIntent, targetAdvisorConstraints } from "@/lib/advisor/intent";
import type { AdvisorEvent } from "@/lib/advisor/types";

const events: AdvisorEvent[] = [
  { id: "nba:1", sport: "NBA", label: "Los Angeles Lakers at Boston Celtics", aliases: ["Los Angeles Lakers", "Lakers", "Boston Celtics", "Celtics", "LA"],
    startsAt: "2026-11-15T23:00:00Z", status: "scheduled", evidenceAt: "2026-11-15T16:00:00Z", facts: [], lean: null, warnings: [],
    selections: [{ id: "lakers", eventId: "nba:1", label: "Lakers to win", market: "moneyline", side: "away", line: null, basis: "observed-market", model: null, warnings: [],
      quotes: [{ id: "q1", bookKey: "draftkings", book: "DraftKings", american: 100, quotedAt: "2026-11-15T16:00:00Z", capturedAt: "2026-11-15T16:00:00Z", sourceId: "capture", source: "recorded-nba" }] }] },
  { id: "nhl:1", sport: "NHL", label: "Los Angeles Kings at New York Rangers", aliases: ["Los Angeles Kings", "Kings", "New York Rangers", "Rangers", "LA"],
    startsAt: "2026-11-15T23:00:00Z", status: "scheduled", evidenceAt: null, facts: [], lean: null, warnings: [], selections: [] },
];
const previous = () => ({ ...defaultAdvisorConstraints(), minLegs: 4, maxLegs: 4, lockedSelectionIds: ["lakers"] });

describe("deterministic advisor intent", () => {
  it.each([[400, 325, 475], [1000, 835, 1165], [14000, 11885, 16115], [100000, 84985, 100000]])("exposes the default decimal band for +%i", (target, low, high) => {
    expect(targetAdvisorConstraints(target)).toMatchObject({ preferredAmerican: target, minAmerican: low, maxAmerican: high });
    expect(parseAdvisorIntent(`Build target +${target}`, events, previous()).constraints).toMatchObject({ preferredAmerican: target, minAmerican: low, maxAmerican: high, lockedSelectionIds: ["lakers"] });
  });
  it("preserves an explicit range exactly instead of applying a band or an old preferred target", () => {
    const old = { ...previous(), preferredAmerican: 5000 };
    const result = parseAdvisorIntent("build +400 to +14,000", events, old);
    expect(result.action).toBe("build"); expect(result.constraints).toMatchObject({ minAmerican: 400, maxAmerican: 14000 });
    expect(result.constraints.preferredAmerican).toBeUndefined(); expect(old.preferredAmerican).toBe(5000);
  });
  it("distinguishes fewer/more legs and exact counts while preserving locks and target", () => {
    expect(parseAdvisorIntent("fewer legs", events, previous()).constraints).toMatchObject({ minLegs: 3, maxLegs: 3, lockedSelectionIds: ["lakers"] });
    expect(parseAdvisorIntent("more legs", events, previous()).constraints).toMatchObject({ minLegs: 5, maxLegs: 5 });
    expect(parseAdvisorIntent("add one leg", events, previous()).constraints).toMatchObject({ minLegs: 5, maxLegs: 5 });
    expect(parseAdvisorIntent("remove one leg", events, previous()).constraints).toMatchObject({ minLegs: 3, maxLegs: 3 });
    expect(parseAdvisorIntent("build 2 to 6 legs", events, previous()).constraints).toMatchObject({ minLegs: 2, maxLegs: 6 });
    expect(parseAdvisorIntent("three legs", events, previous()).constraints).toMatchObject({ minLegs: 3, maxLegs: 3 });
  });
  it("matches only exact unambiguous available team/event names and canonical books", () => {
    const result = parseAdvisorIntent("build NBA Lakers game on DraftKings target +14000", events, previous());
    expect(result.action).toBe("build"); expect(result.constraints).toMatchObject({ sports: ["NBA"], eventIds: ["nba:1"], bookKey: "draftkings" });
    expect(parseAdvisorIntent("build LA", events, previous()).action).toBe("clarify");
    expect(parseAdvisorIntent("build Los Angeles Kings at New York Rangers", events, previous()).constraints.eventIds).toEqual(["nhl:1"]);
    expect(parseAdvisorIntent("build for nonexistentteam", events, previous()).action).toBe("clarify");
    expect(parseAdvisorIntent("build at FanDuel", events, previous()).action).toBe("clarify");
  });
  it("does not reinterpret a quote, silently delete a lock, or guess a same-event combination", () => {
    for (const text of ["lock Lakers", "unlock Lakers", "build same game parlay", "build guaranteed winners", "build +99", "build +100001", "build nine legs", "build +14000 to +400"]) {
      const original = previous(), result = parseAdvisorIntent(text, events, original);
      expect(result.action, text).toBe("clarify"); expect(result.question, text).toBeTruthy(); expect(result.constraints, text).toEqual(original);
    }
  });
  it("distinguishes total return from profit and recomputes the numeric target", () => {
    const returns = parseAdvisorIntent("build $5 to $500 parlay", events, previous());
    const profit = parseAdvisorIntent("build $5 to win $500 parlay", events, previous());
    expect(returns.constraints).toMatchObject({ stake: 5, minAmerican: 9900, maxAmerican: 9900 });
    expect(profit.constraints).toMatchObject({ stake: 5, minAmerican: 10000, maxAmerican: 10000 });
    expect(returns.summary.join(" ")).toContain("$500 total return and $495 profit");
    expect(parseAdvisorIntent("build $5 to $500 at +14000", events, previous()).action).toBe("clarify");
  });
  it("can clear explicit book/event filters and maintains a distinct selection pool", () => {
    const old = { ...previous(), bookKey: "draftkings", eventIds: ["nba:1"] };
    const result = parseAdvisorIntent("build any book all events", events, old);
    expect(result.action).toBe("build"); expect(result.constraints.bookKey).toBeUndefined(); expect(result.constraints.eventIds).toBeUndefined();
    expect(parseAdvisorIntent("build only moneylines NBA", events, previous()).constraints.selectionIds).toEqual(["lakers"]);
  });
  it("routes an explanation without resetting constraints or taking prose numbers as a new target", () => {
    const old = previous(), result = parseAdvisorIntent("Why is +14000 harder?", events, old);
    expect(result.action).toBe("explain"); expect(result.constraints).toEqual(old);
    expect(parseAdvisorIntent("explain the Lakers research", events, old)).toMatchObject({ action: "explain", constraints: { eventIds: ["nba:1"] } });
    expect(parseAdvisorIntent("why was +400 not matched", events, old)).toMatchObject({ action: "explain", constraints: old });
    expect(parseAdvisorIntent("why was +400 to +14000 not matched", events, { ...old, minAmerican: 500 })).toMatchObject({ action: "explain", constraints: { ...old, minAmerican: 500 } });
  });
  it("treats negated sport names as exclusions rather than switching to them", () => {
    expect(parseAdvisorIntent("build no NFL", events, previous()).constraints.sports).toEqual(["NBA", "NHL", "UFC"]);
    expect(parseAdvisorIntent("exclude NBA", events, previous()).constraints.sports).toEqual(["NHL", "NFL", "UFC"]);
    expect(parseAdvisorIntent("build NBA and NHL but not NFL", events, previous()).constraints.sports).toEqual(["NBA", "NHL"]);
    expect(parseAdvisorIntent("build without NFL or NBA", events, previous()).constraints.sports).toEqual(["NHL", "UFC"]);
  });
  it("clarifies a team-only inclusion without allowing the opposite side", () => {
    for (const text of ["include Celtics", "build with Celtics", "build NBA Lakers target +14000"]) {
      const old = previous(), result = parseAdvisorIntent(text, events, old);
      expect(result.action, text).toBe("clarify"); expect(result.constraints, text).toEqual(old);
    }
    expect(parseAdvisorIntent("build Celtics game", events, previous()).constraints.eventIds).toEqual(["nba:1"]);
  });
  it("excludes skipped events and clarifies unsupported negative book or market requests", () => {
    for (const text of ["skip Celtics game", "excluding Celtics game"]) {
      const result = parseAdvisorIntent(text, events, previous());
      expect(result.action, text).toBe("build"); expect(result.constraints.eventIds, text).toEqual(["nhl:1"]);
    }
    for (const text of ["build without DraftKings", "I want no moneylines", "build excluding player props"]) {
      const old = previous(), result = parseAdvisorIntent(text, events, old);
      expect(result.action, text).toBe("clarify"); expect(result.constraints, text).toEqual(old);
    }
    expect(parseAdvisorIntent("build Celtics game no NFL", events, previous()).constraints.eventIds).toEqual(["nba:1"]);
  });
  it("clarifies contradictory limits without silently broadening the search", () => {
    const old = { ...previous(), minAmerican: 1000, maxAmerican: 14000 };
    const result = parseAdvisorIntent("build under +400", events, old);
    expect(result.action).toBe("clarify"); expect(result.constraints).toEqual(old);
  });
});
