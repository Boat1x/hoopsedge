"use client";

import { useState } from "react";
import { american, pct, signedPct } from "@/lib/format";
import { statShort } from "@/lib/legs";
import { bookHome, freshQuote, safeBookLink } from "@/lib/market";
import type { Pick } from "@/lib/types";

export function MarketComparison({ picks, now, disabled, onAdd }: {
  picks: Pick[]; now: number; disabled: boolean; onAdd: (pick: Pick) => void;
}) {
  const [search, setSearch] = useState("");
  const rows = picks.filter((p) => p.market === "player" && p.extra?.offers?.length)
    .filter((p) => `${p.player} ${statShort(p.stat ?? "")}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => b.ev - a.ev);
  return <section className="section market-comparison" aria-labelledby="compare-heading">
    <h2 id="compare-heading">Compare sportsbooks</h2>
    <p className="note">The same player, market, line and side at each book. Expected value is a model estimate; live calibration is unvalidated. No qualifying bets or recommended stakes until that evidence is available.</p>
    <label className="field comparison-search" htmlFor="market-search">Find a player or market<input id="market-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search player or market" /></label>
    {!rows.length && <p className="note">No comparable player prices on this slate.</p>}
    {rows.slice(0, 60).map((p) => <details key={p.id} className="quote-comparison">
      <summary><span>{p.player} · {p.selection} {p.line} {statShort(p.stat ?? "")}</span><span className="comparison-best">Best listed: {p.book} {american(p.price)}</span></summary>
      <p className="hint">Model {pct(p.p_model, 1)} · blended win chance {pct(p.p_fair, 1)} · model fair odds {american(p.fair_price)}{!disabled && freshQuote(p.quoted_at, now) ? ` · estimated EV ${signedPct(p.ev)}` : " · pregame price comparison unavailable"}.</p>
      <p className="hint">{p.extra!.uncertainty} Model sampling range: {p.extra!.model_sampling_interval.map((v) => pct(v, 1)).join(" to ")}.</p>
      <div className="table-wrap comparison-table"><table className="data"><caption className="visually-hidden">Sportsbook offers for {p.player} {p.selection} {p.line} {statShort(p.stat ?? "")}</caption><thead><tr><th scope="col">Book</th><th scope="col">Price</th><th scope="col">Est. EV</th><th scope="col">Quote time (ET)</th><th scope="col">Actions</th></tr></thead><tbody>
        {p.extra!.offers.map((o, i) => {
          const fresh = freshQuote(o.quoted_at, now);
          const url = safeBookLink(o.link) ?? bookHome(o.book_key);
          return <tr key={`${o.book_key}-${i}`}><td className="comparison-book" data-label="Book">{o.book}</td><td data-label="Price">{american(o.price)}</td><td data-label="Est. EV">{disabled ? "Closed" : fresh ? signedPct(o.estimated_ev) : "Stale"}</td>
            <td className="comparison-time" data-label="Quoted"><time dateTime={o.quoted_at}>{new Date(o.quoted_at).toLocaleTimeString("en-US", { timeZone: "America/New_York" })} ET</time><span className="quote-source">The Odds API{fresh ? "" : " · stale"}</span></td>
            <td className="comparison-actions"><div><button type="button" className="add" disabled={disabled || !fresh} onClick={() => onAdd({ ...p, book: o.book, price: o.price, ev: o.estimated_ev, quoted_at: o.quoted_at })}>Add at {o.book}</button>{url && <a className="book-link" href={url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${o.book} in a new tab`}>Open book <span aria-hidden="true">↗</span></a>}</div></td></tr>;
        })}
      </tbody></table></div>
    </details>)}
    {rows.length > 60 && <p className="hint">Showing the first 60 markets. Search to narrow the comparison.</p>}
  </section>;
}
