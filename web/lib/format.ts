// Display formatting. Lines to the half point, probabilities as whole or
// one-decimal percents, prices as American odds with an explicit sign.

export function american(a: number | null | undefined): string {
  if (a == null || !Number.isFinite(a)) return "n/a";
  const r = Math.round(a);
  return r > 0 ? `+${r}` : `${r}`;
}

export function line(x: number | null | undefined, signed = false): string {
  if (x == null || !Number.isFinite(x)) return "n/a";
  const s = Number.isInteger(x) ? x.toFixed(0) : x.toFixed(1);
  if (!signed) return s;
  if (x === 0) return "PK";
  return x > 0 ? `+${s}` : s;
}

export function pct(p: number | null | undefined, digits = 0): string {
  if (p == null || !Number.isFinite(p)) return "n/a";
  return `${(p * 100).toFixed(digits)}%`;
}

export function signedPct(p: number | null | undefined, digits = 1): string {
  if (p == null || !Number.isFinite(p)) return "n/a";
  const v = (Math.abs(p) * 100).toFixed(digits);
  if (Number(v) === 0) return `${v}%`;
  return p > 0 ? `+${v}%` : `\u2212${v}%`;
}

export function money(x: number | null | undefined, cents = false): string {
  if (x == null || !Number.isFinite(x)) return "n/a";
  return x.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents ? 2 : 0,
    maximumFractionDigits: cents ? 2 : 0,
  });
}

export function signedMoney(x: number | null | undefined): string {
  if (x == null || !Number.isFinite(x)) return "n/a";
  const m = money(Math.abs(x), true);
  return x > 0 ? `+${m}` : x < 0 ? `−${m}` : m;
}

const ET = "America/New_York";

export function tipTime(iso: string | null | undefined): string {
  if (!iso) return "TBD";
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: ET });
}

export function slateDay(date: string): string {
  // date is YYYY-MM-DD in US Eastern; format without shifting through UTC
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function shortDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function ago(iso: string, now = Date.now()): string {
  const mins = Math.round((now - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h} hr ago`;
  return `${Math.round(h / 24)} days ago`;
}

export function todayET(now = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: ET }); // YYYY-MM-DD
}
