"use client";
import { useId, useState } from "react";
import { matchingMarkets } from "@/lib/analysis";
import { american, signedPct } from "@/lib/format";
import { legLabel, type Leg } from "@/lib/legs";
import { bookHome, eligibleOffer, pickAtOffer, quoteStatus, quoteTime, safeBookLink } from "@/lib/market";
import type { Pick } from "@/lib/types";
import styles from "./MarketComparison.module.css";
import { materialReason } from "@/lib/material";

export function MarketComparison({ picks, market, now, disabled, run, onSelect, bothSides = false }: {
  picks: Pick[]; market: Leg; now: number; disabled: boolean; run: string | null;
  onSelect: (pick: Pick) => boolean; bothSides?: boolean;
}) {
  const id = useId();
  const [message, setMessage] = useState("");
  const rows = matchingMarkets(picks, market, bothSides).filter(p => p.extra?.offers?.length);
  return <section className={styles.panel} aria-labelledby={id}>
    <h4 id={id}>Odds comparison</h4>
    <p className={styles.note}>Each group compares the identical player, market, line and side. Prices belong to individual legs; they are not a full-ticket quote.</p>
    {!rows.length && <p className={styles.note}>No recorded bookmaker offers for this exact market and line. Model analysis remains available.</p>}
    {rows.map(p => <div key={p.id} className={styles.group}>
      <h5>{legLabel(p as unknown as Leg, { home: "Home", away: "Away" })}</h5>
      <div className={styles.offers}>{p.extra!.offers.map((o, i) => {
        const fresh = eligibleOffer(o, now);
        const consistent = !!run && p.source_run === run && (!p.estimate_status || p.estimate_status === "compatible");
        const usable = !disabled && fresh && consistent;
        const url = safeBookLink(o.link) ?? bookHome(o.book_key);
        return <article className={styles.offer} key={`${o.book_key}-${i}`} aria-label={`${o.book} ${p.selection} ${p.line}`}>
          <div className={styles.book}><strong>{o.book}</strong><span>{Number.isFinite(o.price) && Math.abs(o.price) >= 100 ? american(o.price) : "Price unavailable"}</span></div>
          <dl className={styles.facts}>
            <div><dt>Estimated EV · {o.p_market === null ? "model only" : "market-blended"}</dt><dd>{usable && Number.isFinite(o.estimated_ev) ? signedPct(o.estimated_ev) : "Unavailable"}</dd></div>
            <div><dt>Source quote time</dt><dd><time dateTime={o.quoted_at ?? undefined}>{quoteTime(o.quoted_at)}</time></dd></div>
            <div><dt>Fetched at</dt><dd><time dateTime={o.fetched_at || undefined}>{quoteTime(o.fetched_at)}</time></dd></div>
            <div><dt>Source</dt><dd>{p.extra!.source === "the-odds-api" ? "The Odds API" : p.extra!.source || "Unavailable"}</dd></div>
            <div><dt>Input compatibility</dt><dd>{materialReason(o.material, now)}</dd></div>
            <div><dt>Price status</dt><dd>{disabled ? "Pregame pricing unavailable" : !consistent ? "Run mismatch or unavailable" : quoteStatus(o.quoted_at, now)}{!fresh && quoteStatus(o.quoted_at, now) === "Fresh" ? " · invalid offer" : ""}</dd></div>
          </dl>
          <div className={styles.actions}><button type="button" className="add" disabled={!usable} onClick={() => setMessage(onSelect(pickAtOffer(p, o)) ? `${o.book} ${american(o.price)} selected in the slip.` : "This quote could not be selected. Refresh the current run or check the slip limit.")}>Use {o.book} quote</button>
            {url && <a href={url} target="_blank" rel="noopener noreferrer">Open sportsbook <span aria-hidden="true">↗</span></a>}</div>
        </article>;
      })}</div>
    </div>)}
    <p className={styles.note}>Estimated EV assumes the published single-leg push/void treatment. Confirm venue settlement rules. Model validation remains unestablished.</p>
    {message && <p role="status" className={styles.note}>{message}</p>}
  </section>;
}
