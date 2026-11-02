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
  return <section className="section" aria-labelledby="compare-heading">
    <h2 id="compare-heading">Compare sportsbooks</h2>
    <p className="note">The same player, market, line and side at each book. Expected value is a model estimate; live calibration is unvalidated. No qualifying bets or recommended stakes until that evidence is available.</p>
    <label className="field">Find a player or market<input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Player or market" /></label>
    {!rows.length && <p className="note">No comparable player prices on this slate.</p>}
    {rows.slice(0, 60).map((p) => <details key={p.id} className="quote-comparison">
      <summary>{p.player} · {p.selection} {p.line} {statShort(p.stat ?? "")} · best {p.book} {american(p.price)}</summary>
      <p className="hint">Model {pct(p.p_model, 1)} · blended win chance {pct(p.p_fair, 1)} · fair odds {american(p.fair_price)} · estimated EV {signedPct(p.ev)}.</p>
      <p className="hint">{p.extra!.uncertainty} Model sampling range: {p.extra!.model_sampling_interval.map((v) => pct(v, 1)).join(" to ")}.</p>
      <div className="table-wrap"><table className="data"><thead><tr><th>Book</th><th>Price</th><th>Est. EV</th><th>Quote time (ET)</th><th>Actions</th></tr></thead><tbody>
        {p.extra!.offers.map((o, i) => {
          const fresh = freshQuote(o.quoted_at, now);
          const url = safeBookLink(o.link) ?? bookHome(o.book_key);
          return <tr key={`${o.book_key}-${i}`}><td>{o.book}</td><td>{american(o.price)}</td><td>{fresh ? signedPct(o.estimated_ev) : "Stale"}</td>
            <td>{new Date(o.quoted_at).toLocaleTimeString("en-US", { timeZone: "America/New_York" })}<span className="sub">The Odds API{fresh ? "" : " · stale"}</span></td>
            <td><button className="add" disabled={disabled || !fresh} onClick={() => onAdd({ ...p, book: o.book, price: o.price, ev: o.estimated_ev, quoted_at: o.quoted_at })}>Add at {o.book}</button>{url && <> <a href={url} target="_blank" rel="noopener noreferrer">Open book</a></>}</td></tr>;
        })}
      </tbody></table></div>
    </details>)}
    {rows.length > 60 && <p className="hint">Showing the first 60 markets. Search to narrow the comparison.</p>}
  </section>;
}
