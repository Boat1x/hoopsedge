"use client";
import { materialVerified } from "@/lib/material";
import Link from "next/link";
import { AddPick } from "./AddToSlip";
import { useMaybeSlip } from "./SlipProvider";
import { american, pct, signedPct, tipTime } from "@/lib/format";
import { freshQuote } from "@/lib/market";
import { pricingClosed } from "@/lib/board";
import { legLabel, type Leg } from "@/lib/legs";
import { americanToDecimal } from "@/lib/odds";
import type { Game, Pick } from "@/lib/types";

/** The chance a price suggests, vig included: what you'd need to beat. */
function implied(price: number | null | undefined): number | null {
  if (price == null || !Number.isFinite(price) || price === 0) return null;
  return 1 / americanToDecimal(price);
}

/**
 * One row per line, read left to right: what it is, the book's price and the
 * chance that price implies, Slide's estimate, and the estimated value. On
 * phones each row becomes a small labelled card.
 */
export function ResearchCandidates({ picks, games, serverNow }: { picks: Pick[]; games: Game[]; serverNow: number }) {
  const slip = useMaybeSlip();
  const now = slip?.now ?? serverNow;
  const shown = picks.filter((p) => p.estimate_status !== "invalidated" && !pricingClosed(games.find((g) => g.game_id === p.game_id)?.start_utc, now));
  if (!shown.length) return <p className="note">No remaining pregame candidates in this view.</p>;
  return <div className="cands" role="table" aria-label="Research candidates">
    <div className="cand cand-head" role="row">
      <span role="columnheader">Line</span>
      <span role="columnheader" className="num">Price</span>
      <span role="columnheader" className="num">Price implies</span>
      <span role="columnheader" className="num">Slide est.</span>
      <span role="columnheader" className="num">Est. EV</span>
      <span role="columnheader"><span className="visually-hidden">Explore candidate</span></span>
    </div>
    {shown.map((p) => {
      const g = games.find((g) => g.game_id === p.game_id)!;
      const teams = { home: g.home_abbr, away: g.away_abbr };
      const fresh = freshQuote(p.quoted_at, now);
      const evShown = fresh && materialVerified(p.extra?.material, now);
      const imp = implied(p.price);
      return <div className="cand" role="row" key={p.id}>
        <div className="cand-what" role="cell">
          <Link href={`/game/${p.game_id}?d=${p.slate_date}`}>{legLabel(p as unknown as Leg, teams)}</Link>
          <span className="quote-meta">{g.away_abbr} at {g.home_abbr} · {p.book} · {p.quoted_at ? `${tipTime(p.quoted_at)} ET` : "time unavailable"}{fresh ? "" : " · expired snapshot"}</span>
        </div>
        <div className="num cand-price" role="cell"><span className="cand-k">Price</span><strong>{american(p.price)}</strong></div>
        <div className="num" role="cell"><span className="cand-k">Price implies</span>{pct(imp, 1)}</div>
        <div className="num" role="cell"><span className="cand-k">Slide est.</span>
          <span className="model-num">{pct(p.p_fair, 1)}</span>
          <span className="quote-meta">Model {pct(p.p_model, 0)} · Mkt {pct(p.p_market, 0)}</span>
        </div>
        <div className="num" role="cell"><span className="cand-k">Est. EV</span>{evShown ? <span className={p.ev > 0 ? "pos" : "neg"}>{signedPct(p.ev)}</span> : <span className="neg">Unavailable</span>}</div>
        <div className="cand-act" role="cell"><AddPick pick={p} teams={teams} /></div>
      </div>;
    })}
  </div>;
}
