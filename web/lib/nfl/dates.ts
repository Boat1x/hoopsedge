export function easternDate(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function addDays(date: string, days: number): string {
  const parsed = new Date(`${date}T12:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

/** NFL weeks include Wednesday through Tuesday, including holiday and Monday games. */
export function nflWeek(date: string) {
  if (!validDate(date)) throw new Error("Invalid NFL date");
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  const start = addDays(date, -((day - 3 + 7) % 7));
  return { start, end: addDays(start, 6) };
}

export function selectedDate(value: unknown, now = new Date()): string {
  const today = easternDate(now);
  if (!validDate(value)) return today;
  // Bound collection to one year in either direction; arbitrary query strings
  // must not create unbounded upstream cache entries.
  return value >= addDays(today, -370) && value <= addDays(today, 370) ? value : today;
}

export function nflPregame(game: { status: string; startsAt: string }, now: number): boolean {
  return game.status === "scheduled" && Number.isFinite(Date.parse(game.startsAt)) && Date.parse(game.startsAt) > now + 120_000;
}
