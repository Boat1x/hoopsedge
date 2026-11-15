import { describe, expect, it } from "vitest";
import { parsePersonalParlay } from "@/lib/personalParlays";

export const ticket = { id: "00000000-0000-4000-8000-000000000011", sport: "NHL", createdAt: "1999-01-01T00:00:00Z", user_id: "forged",
  legs: [{ gameId: "2026020326", side: "home", label: "Philadelphia Flyers", matchup: "EDM at PHI", startTime: "2026-11-16T00:30:00Z" },
    { gameId: "2026020327", side: "away", label: "Florida Panthers", matchup: "FLA at DAL", startTime: "2026-11-16T01:00:00Z" }] };
describe("personal parlay validation", () => {
  it("retains selection fields while discarding client ownership, timestamps and result claims", () => {
    const parsed = parsePersonalParlay({ ...ticket, status: "won", profit: 100 });
    expect(parsed).toEqual({ id: ticket.id, sport: ticket.sport, legs: ticket.legs.map(leg => ({ ...leg, startTime: new Date(leg.startTime).toISOString() })) });
    expect(parsed).not.toHaveProperty("createdAt");
    expect(parsed).not.toHaveProperty("user_id");
  });
  it("refuses duplicate games, unknown sports, excessive legs and impossible dates", () => {
    expect(parsePersonalParlay({ ...ticket, legs: [ticket.legs[0], ticket.legs[0]] })).toBeNull();
    expect(parsePersonalParlay({ ...ticket, sport: "MLB" })).toBeNull();
    expect(parsePersonalParlay({ ...ticket, legs: Array(9).fill(ticket.legs[0]) })).toBeNull();
    expect(parsePersonalParlay({ ...ticket, legs: ticket.legs.map(leg => ({ ...leg, startTime: "2026-02-30T01:00:00Z" })) })).toBeNull();
    expect(parsePersonalParlay({ ...ticket, id: "not-a-uuid" })).toBeNull();
  });
});
