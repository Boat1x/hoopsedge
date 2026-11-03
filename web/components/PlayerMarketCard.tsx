"use client";
import { useId, useMemo, useState } from "react";
import { analysisLines, finite, lineProbabilities, probability } from "@/lib/analysis";
import { american, pct, signedPct } from "@/lib/format";
import { sameLeg, statName, type Leg } from "@/lib/legs";
import { eligibleOffer, quoteStatus } from "@/lib/market";
import { decimalToAmerican } from "@/lib/odds";
import type { SlipLeg } from "@/lib/slip";
import type { InjuryNote, Pick, Projection } from "@/lib/types";
import { MarketComparison } from "./MarketComparison";
import { PlayerDetails } from "./PlayerDetails";
import styles from "./Analysis.module.css";

export function PlayerMarketCard({ player, stat, picks, note, now, run, disabled, onCandidate, onQuote, selected }: {
  player: Projection; stat: string; picks: Pick[]; note?: InjuryNote; now: number; run: string | null; disabled: boolean;
  onCandidate: (leg: Leg) => boolean; onQuote: (pick: Pick) => boolean; selected: SlipLeg[];
}) {
  const id = useId();
  const [chosen, setChosen] = useState("");
  const [details, setDetails] = useState(false);
  const [compare, setCompare] = useState(false);
  const [message, setMessage] = useState("");
  const options = useMemo(() => analysisLines(picks, player, stat, now), [picks, player, stat, now]);
  const option = options.find(o => o.key === chosen) ?? options[0];
  const [mean, fair] = player.proj[stat];
  const line = option?.line ?? fair;
  const leg: Leg = { game_id: player.game_id, market: "player", athlete_id: player.athlete_id, player: player.player, stat, line, selection: "over" };
  const probabilities = lineProbabilities(picks, leg);
  const availability = note ? `${note.status} · ${note.action === "excluded" ? "excluded from simulation" : "included with uncertainty"}` : player.status_note || "No availability flag recorded; lineup unconfirmed";
  const current = (p: Pick | undefined) => !!p && !!run && p.source_run === run && (!p.estimate_status || p.estimate_status === "compatible") && !disabled &&
    !!p.extra?.offers.some(o => o.book_key === p.book_key && o.book === p.book && o.price === p.price && o.quoted_at === p.quoted_at && eligibleOffer(o, now));
  return <article className={styles.playerCard} aria-label={`${player.player} ${statName(stat)} analysis`}>
    <header className={styles.cardTop}><div className={styles.identity}><h3>{player.player}</h3><span className={styles.muted}>{player.team} · {statName(stat)} · {finite(player.minutes) ? `${player.minutes.toFixed(1)} projected minutes` : "Minutes unavailable"}</span></div><span className={styles.tag}>Model analysis</span></header>
    <p className={styles.muted}>{availability}</p>
    <dl className={styles.facts}><div><dt>Projected average</dt><dd>{mean.toFixed(1)}</dd></div><div><dt>Model fair line</dt><dd>{fair}</dd></div><div><dt>Bookmaker line analyzed</dt><dd>{option ? option.line : "Not available"}</dd></div></dl>
    {option ? <label className={styles.lineChoice}>Exact bookmaker line<select aria-label="Exact bookmaker line" value={option.key} onChange={e => { setChosen(e.target.value); setMessage(""); }}>{options.map(o => <option key={o.key} value={o.key}>{o.book} · {o.line} {statName(stat).toLowerCase()}</option>)}</select></label>
      : <p className={styles.notice}>No bookmaker line is recorded for this market. Candidate threshold: {fair}, the model fair line. It is not an available sportsbook offer.</p>}
    {probabilities.over != null ? <p className={styles.takeaway}>At {line} {statName(stat).toLowerCase()}, the model estimates {pct(probabilities.over, 1)} over and {pct(probabilities.under, 1)} under, conditional on a decisive outcome.</p>
      : <p className={styles.muted}>Exact-line over/under estimates are not published here. The average and fair line above remain available for research.</p>}
    <div className={styles.sides}>{(["over", "under"] as const).map(side => {
      const p = option?.[side];
      const chance = probabilities[side];
      const usable = current(p);
      const candidate = { ...leg, selection: side };
      const added = selected.some(l => sameLeg(l, candidate) && (!usable || (l.book === p?.book && l.price === p?.price && l.quoted_at === p?.quoted_at)));
      const ev = usable && finite(p?.ev) ? p.ev : null;
      return <div className={`${styles.side}${added ? ` ${styles.sideOn}` : ""}`} key={side}>
        <div className={styles.sideHead}><h4>{side === "over" ? "Over" : "Under"} {line}</h4><span className={styles.probK}>est. chance</span></div>
        <span className={styles.prob}>{probability(chance) ? pct(chance, 1) : <span className={styles.probNa}>Unavailable</span>}</span>
        <dl className={styles.sideRows}>
          <div><dt>Model fair odds</dt><dd className={styles.model}>{probability(chance) && chance > 0 && chance < 1 ? american(decimalToAmerican(1 / chance)) : "unavailable"}</dd></div>
          <div><dt>{p ? p.book : "Book price"}</dt><dd>{p ? american(p.price) : "No recorded price"}</dd></div>
          {p && <div><dt>Quote</dt><dd className={styles.sideMeta}>{quoteStatus(p.quoted_at, now)}</dd></div>}
          <div><dt>Est. EV <span className={styles.sideMeta}>({p?.p_market == null ? "model only" : "market-blended"})</span></dt><dd className={ev != null && ev > 0 ? "pos" : undefined}>{ev != null ? signedPct(ev) : "unavailable"}</dd></div>
        </dl>
        <button className="add" type="button" disabled={disabled || added || !finite(line)} onClick={() => {
          if (usable && p) setMessage(onQuote(p) ? `${side} ${line} at ${p.book} added to the slip.` : "Quote could not be added. Refresh the run or check the slip limit.");
          else setMessage(onCandidate(candidate) ? `${side} ${line} added as model analysis without a current bookmaker price.` : "Candidate could not be added. Check the game status or slip limit.");
        }}>{added ? "In slip" : `Add ${side} to slip`}</button>
        {!usable && <span className={styles.muted}>Research candidate only · no current price attached</span>}
      </div>;
    })}</div>
    <p className={styles.legend}>Based on this run’s {finite(player.minutes) ? `${player.minutes.toFixed(1)}-minute projection` : "published player projection"} and simulated {statName(stat).toLowerCase()} outcomes. Fair odds exclude push/void outcomes; EV uses the published market blend and single-leg settlement assumptions. No specific cause of an edge is inferred.</p>
    <div className={styles.actions}><button className={styles.secondary} type="button" aria-expanded={details} aria-controls={`${id}-details`} onClick={() => setDetails(v => !v)}>{details ? "Hide details" : "View details"}</button>
      <button className={styles.secondary} type="button" aria-expanded={compare} aria-controls={`${id}-odds`} onClick={() => setCompare(v => !v)}>{compare ? "Hide odds" : "Compare odds"}</button></div>
    {message && <p className={styles.feedback} role="status">{message}</p>}
    {details && <div id={`${id}-details`}><PlayerDetails player={player} stat={stat} source={option?.over ?? option?.under ?? probabilities.source} note={note} run={run}/></div>}
    {compare && <div id={`${id}-odds`}><MarketComparison picks={picks} market={leg} bothSides now={now} disabled={disabled} run={run} onSelect={onQuote}/></div>}
  </article>;
}
