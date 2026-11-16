export const SLATE_ZONE = "America/New_York";
export function easternDate(now: number | Date = Date.now()): string {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: SLATE_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (type: string) => p.find(x => x.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}
export function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().startsWith(value);
}
/** Calendar arithmetic at UTC noon, NOT conversion of the current instant to a date. */
export function shiftDate(date: string, days: number): string {
  if (!validDate(date)) throw new Error("Invalid calendar date");
  const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export function selectedDate(value?: unknown, now = Date.now()) {
  const today = easternDate(now);
  return { date: validDate(value) ? value : today, today, explicit: validDate(value), serverNow: now };
}
export function dateLink(path: string, date?: string | null) {
  if (!validDate(date)) return path;
  const [base, fragment] = path.split('#', 2), [pathname, query] = base.split('?', 2);
  const params = new URLSearchParams(query); params.set('d', date);
  return `${pathname}?${params}${fragment === undefined ? '' : `#${fragment}`}`;
}
