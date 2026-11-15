import type { PersonalTicket, PickSport } from "./personalPicks";

export const personalParlayId = (value: unknown): value is string => typeof value === "string"
  && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
export const personalParlaySport = (value: unknown): value is PickSport => value === "NBA" || value === "NHL" || value === "NFL";
type RecordValue = Record<string, unknown>;
function record(value: unknown): RecordValue | null { return value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : null; }
const text = (value: unknown, max: number): value is string => typeof value === "string" && value.trim().length > 0 && value.length <= max;

/** Only personal selection fields survive. Ownership and saved time are server-owned. */
export function parsePersonalParlay(value: unknown): Omit<PersonalTicket, "createdAt"> | null {
  const ticket = record(value);
  if (!ticket || !personalParlayId(ticket.id) || !personalParlaySport(ticket.sport)
    || !Array.isArray(ticket.legs) || ticket.legs.length < 2 || ticket.legs.length > 8) return null;
  const legs: PersonalTicket["legs"] = [], seen = new Set<string>();
  for (const value of ticket.legs) {
    const leg = record(value);
    if (!leg || typeof leg.gameId !== "string" || !/^[A-Za-z0-9:_-]{1,100}$/.test(leg.gameId) || seen.has(leg.gameId)
      || (leg.side !== "home" && leg.side !== "away") || !text(leg.label, 200) || !text(leg.matchup, 300)
      || typeof leg.startTime !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(leg.startTime) || !Number.isFinite(Date.parse(leg.startTime))) return null;
    const at = new Date(leg.startTime);
    // Date.parse normalizes impossible calendar days; reject those too.
    const date = leg.startTime.slice(0, 10), day = new Date(`${date}T12:00:00Z`);
    if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date) return null;
    seen.add(leg.gameId);
    legs.push({ gameId: leg.gameId, side: leg.side, label: leg.label.trim(), matchup: leg.matchup.trim(), startTime: at.toISOString() });
  }
  return { id: ticket.id, sport: ticket.sport, legs };
}

export interface PersonalParlayRow { id: string; sport: PickSport; legs: PersonalTicket["legs"]; created_at: string }
export function personalParlayTicket(row: PersonalParlayRow): PersonalTicket {
  return { id: row.id, sport: row.sport, legs: row.legs, createdAt: row.created_at };
}
