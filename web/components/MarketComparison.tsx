"use client";

import { useState } from "react";
import { american, pct, signedPct } from "@/lib/format";
import { statShort } from "@/lib/legs";
import { bookHome, freshQuote, safeBookLink } from "@/lib/market";
import { RefreshQuotes } from "./RefreshQuotes";
import type { Pick } from "@/lib/types";

const time = (iso: string) => Number.isFinite(Date.parse(iso))
  ? new Date(iso).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit", second: "2-digit" }) : "Unavailable";

export function MarketComparison({ picks, now, disabled, onAdd }: {
  picks: Pick[]; now: number; disabled: boolean; onAdd: (pick: Pick) => void;
}) {
  const [search, setSearch] = useState("");
  const rows = picks.filter((p) => p.market === "player" && p.extra?.offers?.length)
    .filter((p) => `${p.player} ${statShort(p.stat ?? "")}`.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => b.ev - a.ev);
  return <section className="section market-comparison" aria-labelledby="compare-heading">
    <div className="section-head"><h2 id="compare-heading">Compare sportsbooks</h2>
      <p>Research candidates at the exact line and side. Model estimates are available; validated recommendations are not enabled. No stake advice.</p></div>
    <div className="comparison-toolbar">
      <label className="field comparison-search" htmlFor="market-search">Find a player or market
        <input id="market-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search player, PTS, REB, AST…" />
      </label>
      <RefreshQuotes />
    </div>
    <p className="hint comparison-count" role="status">{rows.length.toLocaleString()} matching market sides. Quotes expire after 20 minutes; model-only exploration stays available before the cutoff.</p>
    {!rows.length && <p className="note">No matching player prices in this snapshot. Try a player name or stat.</p>}
    {rows.slice(0, 60).map((p) => {
      const live = p.extra!.offers.filter((o) => freshQuote(o.quoted_at, now));
      return <details key={p.id} className="quote-comparison">
        <summary><span className="comparison-market">{p.player}<span>{p.selection} {p.line} {statShort(p.stat ?? "")}</span></span>
          <span className={`quote-badge${live.length ? "" : " expired"}`}>{live.length ? `${live[0].book} ${american(live[0].price)}` : "Snapshot · stale"}</span>
        </summary>
        <div className="comparison-body">
          <div className="comparison-estimates"><span>Model probability <b>{pct(p.p_model, 1)}</b></span><span>Snapshot blended probability <b>{pct(p.p_fair, 1)}</b></span><span>Snapshot blended fair odds <b>{american(p.fair_price)}</b></span></div>
          <p className="note">Live calibration is unvalidated. Model sampling range {p.extra!.model_sampling_interval.map((v) => pct(v, 1)).join(" to ")} measures simulation noise only, excluding model error.</p>
          <div className="comparison-table" role="region" aria-label={`Sportsbook prices for ${p.player} ${p.selection} ${p.line} ${statShort(p.stat ?? "")}`} tabIndex={0}>
            <table className="data"><thead><tr><th>Sportsbook</th><th className="num">Exact price</th><th className="num">Est. EV</th><th>Source time (ET)</th><th>Actions</th></tr></thead><tbody>
              {p.extra!.offers.map((o, i) => {
                const fresh = freshQuote(o.quoted_at, now);
                const url = safeBookLink(o.link) ?? bookHome(o.book_key);
                return <tr key={`${o.book_key}-${i}`}><td><strong>{o.book}</strong></td><td className="num">{american(o.price)}{!fresh && <span className="quote-meta">Expired snapshot</span>}</td><td className="num">{fresh && !disabled ? signedPct(o.estimated_ev) : "Unavailable"}</td>
                  <td><time dateTime={o.quoted_at}>{time(o.quoted_at)}</time><span className="quote-meta">The Odds API</span><span className="quote-meta">Fetched {time(o.fetched_at)}</span></td>
                  <td><div className="quote-actions"><button type="button" className="btn small quiet" disabled={disabled || p.estimate_status === "invalidated"} onClick={() => onAdd({ ...p, book: o.book, price: o.price, ev: o.estimated_ev, quoted_at: o.quoted_at })}>{fresh ? "Add candidate" : "Analyze line"}</button>{url && <a className="venue-action" href={url} target="_blank" rel="noopener noreferrer">Open sportsbook ↗</a>}</div></td></tr>;
              })}
            </tbody></table>
          </div>
          <p className="hint">Confirm availability and settlement terms at the venue. “Analyze line” uses the model and does not make an expired price executable.</p>
        </div>
      </details>;
    })}
    {rows.length > 60 && <p className="hint">Showing the first 60 markets, ordered by snapshot estimated EV. Search to narrow the comparison.</p>}
  </section>;
}
