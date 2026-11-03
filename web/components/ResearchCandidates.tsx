"use client";
import { materialVerified } from "@/lib/material";
import Link from "next/link";
import { AddPick } from "./AddToSlip";
import { useMaybeSlip } from "./SlipProvider";
import { american, pct, signedPct, tipTime } from "@/lib/format";
import { freshQuote } from "@/lib/market";
import { pricingClosed } from "@/lib/board";
import { legLabel, type Leg } from "@/lib/legs";
import type { Game, Pick } from "@/lib/types";

export function ResearchCandidates({ picks, games, serverNow }: { picks: Pick[]; games: Game[]; serverNow: number }) {
  const slip = useMaybeSlip();
  const now = slip?.now ?? serverNow;
  const shown = picks.filter((p) => p.estimate_status !== "invalidated" && !pricingClosed(games.find((g) => g.game_id === p.game_id)?.start_utc, now));
  return <div className="table-wrap"><table className="data"><thead><tr><th>Candidate / source</th><th className="num">Price</th><th className="num hide-sm">Model</th><th className="num hide-sm">Market</th><th className="num">Blended</th><th className="num">Est. EV</th><th><span className="visually-hidden">Explore candidate</span></th></tr></thead><tbody>{shown.map((p) => {
    const g = games.find((g) => g.game_id === p.game_id)!;
    const teams = { home: g.home_abbr, away: g.away_abbr };
    const fresh = freshQuote(p.quoted_at, now);
    return <tr key={p.id}><td><div className="who"><Link href={`/game/${p.game_id}?d=${p.slate_date}`}>{legLabel(p as unknown as Leg, teams)}</Link><span className="quote-meta">{g.away_abbr} at {g.home_abbr} · {p.book}</span><span className="quote-meta">{p.quoted_at ? `${tipTime(p.quoted_at)} ET` : "Timestamp unavailable"} · The Odds API{fresh ? "" : " · expired snapshot"}</span><span className="quote-meta">Snapshot blended fair odds {american(p.fair_price)}</span></div></td><td className="num">{american(p.price)}</td><td className="num hide-sm">{pct(p.p_model, 1)}</td><td className="num hide-sm">{pct(p.p_market, 1)}</td><td className="num">{pct(p.p_fair, 1)}<span className="quote-meta">Snapshot</span></td><td className="num">{fresh && materialVerified(p.extra?.material, now) ? signedPct(p.ev) : "Unavailable"}</td><td><AddPick pick={p} teams={teams} /></td></tr>;
  })}</tbody></table>{!shown.length && <p className="note">No remaining pregame candidates in this view.</p>}</div>;
}
