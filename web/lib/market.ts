import type { Pick } from "./types";

export interface Offer {
  book: string;
  book_key: string;
  price: number;
  quoted_at: string;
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

export function safeBookLink(link: string | null | undefined): string | null {
  if (!link) return null;
  try {
    const u = new URL(link);
    const hosts = ["draftkings.com", "fanduel.com", "betmgm.com", "caesars.com", "williamhill.com", "betrivers.com", "fanatics.com", "fanatics.bet", "hardrock.bet", "hardrockbet.com", "ballybet.com", "betparx.com", "bovada.lv"];
    return u.protocol === "https:" && !u.username && !u.password && hosts.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`)) ? u.href : null;
  } catch { return null; }
}
