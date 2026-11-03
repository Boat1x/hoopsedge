import type { Pick } from "./types";

export interface Offer {
  book: string;
  book_key: string;
  price: number;
  quoted_at: string | null;
  fetched_at: string;
  estimated_ev: number;
  link: string | null;
}

export interface MarketDetail {
  source: string;
  p_push: number;
  recommendation_eligible: boolean;
  uncertainty: string;
  model_sampling_interval: [number, number];
  offers: Offer[];
}

export function marketKey(p: Pick): string {
  return [p.game_id, p.market, p.selection, p.line == null ? "" : Number(p.line), p.stat ?? "", p.athlete_id ?? ""].join("|");
}

export function freshQuote(at: string | null | undefined, now = Date.now()): boolean {
  if (!at) return false;
  const age = now - Date.parse(at);
  return Number.isFinite(age) && age >= -60_000 && age < 20 * 60_000;
}

export function quoteTime(at: string | null | undefined): string {
  if (!at || !Number.isFinite(Date.parse(at))) return "Time unavailable";
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short" }).format(new Date(at));
}

export function quoteStatus(at: string | null | undefined, now: number): string {
  if (!at || !Number.isFinite(Date.parse(at))) return "Time unavailable";
  if (Date.parse(at) > now + 60_000) return "Future timestamp";
  return freshQuote(at, now) ? "Fresh" : "Stale";
}

export function eligibleOffer(offer: Offer, now: number): boolean {
  return !!offer.book?.trim() && !!offer.book_key?.trim() && Number.isFinite(offer.price)
    && Math.abs(offer.price) >= 100 && freshQuote(offer.quoted_at, now);
}

export function pickAtOffer(p: Pick, offer: Offer): Pick {
  return { ...p, book: offer.book, book_key: offer.book_key, price: offer.price,
    ev: offer.estimated_ev, quoted_at: offer.quoted_at };
}

export function safeBookLink(link: string | null | undefined): string | null {
  if (!link) return null;
  // Provider links can contain unresolved jurisdiction or wager templates.
  // Do not send the user to a broken link or invent their location/stake.
  if (/[{}]|%7[bd]/i.test(link)) return null;
  try {
    const u = new URL(link);
    const hosts = ["draftkings.com", "fanduel.com", "betmgm.com", "caesars.com", "williamhill.com", "betrivers.com", "fanatics.com", "fanatics.bet", "hardrock.bet", "hardrockbet.com", "ballybet.com", "betparx.com", "bovada.lv"];
    return u.protocol === "https:" && !u.username && !u.password && hosts.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`)) ? u.href : null;
  } catch { return null; }
}

/** Official landing pages when a provider's deep link needs a state or wager. */
export function bookHome(key: string): string | null {
  const homes: Record<string, string> = {
    draftkings: "https://sportsbook.draftkings.com", fanduel: "https://sportsbook.fanduel.com",
    betmgm: "https://www.betmgm.com", williamhill_us: "https://sportsbook.caesars.com",
    betrivers: "https://www.betrivers.com", fanatics: "https://www.fanatics.bet",
    hardrockbet: "https://www.hardrock.bet", ballybet: "https://play.ballybet.com",
    betparx: "https://www.betparx.com", bovada: "https://www.bovada.lv/sports",
  };
  return homes[key] ?? null;
}
