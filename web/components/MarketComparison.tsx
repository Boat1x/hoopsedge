"use client";

import { useState } from "react";
import { RefreshQuotes } from "./RefreshQuotes";
import { american, pct, signedPct } from "@/lib/format";
import { sameLeg, statName, statShort, type Leg } from "@/lib/legs";
import { bestOffer, bookHome, eligibleOffer, pickAtOffer, quoteStatus, quoteTime, safeBookLink } from "@/lib/market";
import type { SlipLeg } from "@/lib/slip";
import type { Pick, Projection } from "@/lib/types";
import styles from "./MarketComparison.module.css";

const PAGE_SIZE = 60;
const STAT_SEARCH: Record<string, string> = {
  pra: "points rebounds assists", pr: "points rebounds", pa: "points assists",
  ra: "rebounds assists", fg3m: "three pointers threes 3pm",
};

export function MarketComparison({ picks, now, disabled, onAdd, projections = [], selected = [] }: {
  picks: Pick[]; now: number; disabled: boolean; onAdd: (pick: Pick) => boolean;
  projections?: Projection[]; selected?: SlipLeg[];
}) {
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [message, setMessage] = useState("");
  const teams = new Map(projections.map((p) => [p.athlete_id, p.team]));
  const tokens = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const rows = picks.filter((p) => p.market === "player" && p.extra?.offers?.length)
    .filter((p) => {
      const text = `${p.player} ${teams.get(p.athlete_id ?? "") ?? ""} ${statName(p.stat)} ${statShort(p.stat)} ${STAT_SEARCH[p.stat ?? ""] ?? ""} ${p.selection} ${p.line}`.toLowerCase();
      return tokens.every((token) => text.includes(token));
    }).sort((a, b) => b.ev - a.ev || a.id - b.id);
  return <section className={`section ${styles.comparison}`} aria-labelledby="compare-heading">
    <h2 id="compare-heading">Compare sportsbooks</h2>
    <p className={styles.note}>Compare the same player, market, side and line. Positive estimated EV is not a validated recommendation. Model estimates are available; validated recommendations are not enabled. No suggested stakes.</p>
    <RefreshQuotes />
    <label className={`field ${styles.search}`}>Find a player or market
      <input type="search" value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE_SIZE); }} placeholder="Player, team, points, rebounds, assists…" aria-describedby="comparison-count" />
    </label>
    <p id="comparison-count" className={styles.secondary} role="status">{rows.length} {rows.length === 1 ? "market" : "markets"}{rows.length > limit ? ` · Showing ${limit}` : ""}</p>
    <p className={styles.feedback} role="status">{message}</p>
    {!rows.length && <div className="empty"><strong>{search.trim() ? "No matching markets" : "No comparable player prices on this slate"}</strong>
      {search.trim() && <><p>Try a player, team or stat such as rebounds.</p><button type="button" className="add" onClick={() => { setSearch(""); setLimit(PAGE_SIZE); }}>Clear search</button></>}
    </div>}
    {rows.slice(0, limit).map((p) => {
      const best = disabled ? undefined : bestOffer(p.extra!.offers, now);
      const team = teams.get(p.athlete_id ?? "");
      const inSlip = selected.find((l) => sameLeg(l, p as unknown as Leg));
      const label = `${p.player} ${p.selection} ${p.line} ${statName(p.stat)}`;
      const interval = p.extra!.model_sampling_interval;
      return <details key={p.id} className={styles.market}>
        <summary className={styles.summary}>
          <span className={styles.marketName}><strong>{p.player}{team && <span className={styles.team}> · {team}</span>}</strong>
            <span>{statName(p.stat)} · {p.selection === "over" ? "Over" : "Under"} {p.line}</span></span>
          <span className={styles.best}><span className={styles.secondary}>{disabled ? "Pricing closed" : best ? "Best fresh price" : "No fresh eligible offers"}</span>
            {best && <><strong>{american(best.price)}</strong><span>{best.book}</span></>}</span>
          <span className={styles.expand} aria-hidden="true"><span className={styles.whenClosed}>Compare +</span><span className={styles.whenOpen}>Close −</span></span>
        </summary>
        <div className={styles.content}>
          <div className={styles.estimates}>
            <h3>Model estimates</h3>
            <dl className={styles.metrics}>
              <div><dt>Raw model probability</dt><dd>{pct(p.p_model, 1)}</dd></div>
              <div><dt>Snapshot market-blended probability</dt><dd>{pct(p.p_fair, 1)}</dd></div>
              <div><dt>Snapshot estimated fair odds</dt><dd>{american(p.fair_price)}</dd></div>
            </dl>
            <p className={styles.secondary}>Raw probability is conditional on no push. Fair odds use the market-blended probability and modeled push probability.</p>
            <p className={styles.secondary}>95% Monte Carlo sampling interval for the raw model probability: {interval?.length === 2 && interval.every(Number.isFinite) ? interval.map((v) => pct(v, 1)).join(" to ") : "unavailable"}. This measures simulation sampling only, not overall model confidence or model error.</p>
            {p.extra!.uncertainty && <p className={styles.secondary}>{p.extra!.uncertainty}</p>}
          </div>
          <div className={styles.offersHeading}><h3>Bookmaker offers</h3><p className={styles.secondary}>Est. EV is expected net return per $1: market-blended probability × offered decimal odds + push probability − 1. Adding a quote to the slip does not place a wager.</p></div>
          <div className={styles.offers}>
            <table className={styles.table} role="table" aria-label={`Bookmaker offers for ${label}`}>
              <colgroup><col className={styles.bookCol}/><col className={styles.priceCol}/><col className={styles.evCol}/><col className={styles.quoteCol}/><col className={styles.actionCol}/></colgroup>
              <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Bookmaker</th><th scope="col" role="columnheader" className={styles.num}>Offered odds</th><th scope="col" role="columnheader" className={styles.num}>Est. EV / $1</th><th scope="col" role="columnheader">Quote · Eastern time</th><th scope="col" role="columnheader">Actions</th></tr></thead>
              <tbody role="rowgroup">{p.extra!.offers.map((o, i) => {
                const eligible = eligibleOffer(o, now);
                const status = quoteStatus(o.quoted_at, now);
                const url = safeBookLink(o.link) ?? bookHome(o.book_key);
                const chosen = inSlip?.book === o.book && inSlip?.price === o.price && inSlip?.quoted_at === o.quoted_at && inSlip?.source_run === p.source_run;
                return <tr role="row" key={`${o.book_key}-${i}`} className={chosen ? styles.selected : ""}>
                  <th scope="row" role="rowheader" className={styles.book}>{o.book}{chosen && <span className={styles.secondary}>Selected in slip</span>}</th>
                  <td role="cell" className={styles.num}><span className={styles.cellLabel} aria-hidden="true">Offered odds</span><strong>{Number.isFinite(o.price) && Math.abs(o.price) >= 100 ? american(o.price) : "Unavailable"}</strong></td>
                  <td role="cell" className={styles.num}><span className={styles.cellLabel} aria-hidden="true">Est. EV / $1</span>{eligible && !disabled && Number.isFinite(o.estimated_ev) ? signedPct(o.estimated_ev) : "Unavailable"}</td>
                  <td role="cell"><div className={styles.quote}>
                    {o.quoted_at && Number.isFinite(Date.parse(o.quoted_at)) ? <time dateTime={o.quoted_at}>Quoted {quoteTime(o.quoted_at)}</time> : <span>Quote time unavailable</span>}
                    <span className={styles.secondary}>Fetched {quoteTime(o.fetched_at)}</span>
                    <span className={styles.secondary}>{p.extra!.source === "the-odds-api" ? "The Odds API" : p.extra!.source || "Source unavailable"}</span>
                    <span className={`${styles.freshness} ${eligible ? styles.fresh : styles.stale}`}>{eligible ? "Fresh" : status === "Fresh" ? "Invalid offer" : status}</span>
                  </div></td>
                  <td role="cell"><div className={styles.actions}>
                    <button type="button" className="add" disabled={disabled || chosen || !Number.isFinite(o.price) || Math.abs(o.price) < 100} aria-label={`${chosen ? "In slip" : !eligible ? "Analyze line" : inSlip ? "Use this book" : "Add to slip"}: ${label} at ${o.book} ${american(o.price)}`} onClick={() => setMessage(onAdd(pickAtOffer(p, o)) ? `${o.book} candidate added for analysis. ${eligible ? "Exact quote available." : "Stale quote excluded from EV."} No wager placed.` : "Quote could not be added. Check the slip limit and refresh current prices.")}>{chosen ? "In slip" : !eligible ? "Analyze line" : inSlip ? "Use this book" : "Add to slip"}</button>
                    {url && <a href={url} target="_blank" rel="noopener noreferrer" aria-label={`Open sportsbook: ${o.book} (new tab)`}>Open sportsbook <span aria-hidden="true">↗</span></a>}
                  </div></td>
                </tr>;
              })}</tbody>
            </table>
          </div>
        </div>
      </details>;
    })}
    {rows.length > limit && <button type="button" className={`add ${styles.more}`} onClick={() => setLimit((n) => n + PAGE_SIZE)}>Show {Math.min(PAGE_SIZE, rows.length - limit)} more markets</button>}
  </section>;
}
