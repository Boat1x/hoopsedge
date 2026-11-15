"use client";

import { useEffect, useState, useTransition } from "react";
import { logBet } from "@/app/actions";
import { useSlip } from "./SlipProvider";
import { american, money, pct, signedPct } from "@/lib/format";
import { legLabel } from "@/lib/legs";
import { decimalToAmerican, parseOdds } from "@/lib/odds";
import { ticketEV, type SlipPrice } from "@/lib/slip";
import { evaluateHypothetical, TICKET_MODES, type SettlementAssumption, type TicketMode } from "@/lib/ticketAnalysis";

export function TicketModes({ value, onChange, allowVerification = true }: { value: TicketMode; onChange: (m: TicketMode) => void; allowVerification?: boolean }) {
  return <div className="ticket-modes" role="group" aria-label="Ticket analysis mode">{TICKET_MODES.filter(m => allowVerification || m.key !== "verified").map(m =>
    <button type="button" className="chip" key={m.key} aria-pressed={value === m.key} onClick={() => onChange(m.key)}>{m.label}</button>)}</div>;
}

export function TicketAnalysis({ price }: { price: SlipPrice }) {
  const s = useSlip();
  const mode = s.mode === "verified" && s.legs.length !== 1 ? "explore" : s.mode;
  const [book, setBook] = useState("");
  const [odds, setOdds] = useState("");
  const [stake, setStake] = useState("");
  const [rule, setRule] = useState<SettlementAssumption>("unknown");
  const [verification, setVerification] = useState<{ status: string; reason: string; price?: number; expiresAt?: string; identity: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [group, setGroup] = useState(s.groups[0]?.id ?? "");
  const [logging, startLogging] = useTransition();
  const identity = JSON.stringify([s.legs.map(({ game_id, market, athlete_id, stat, selection, line }) => ({ game_id, market, athlete_id, stat, selection, line })), book, s.packRun]);
  useEffect(() => { setVerification(null); setMessage(""); }, [identity]);
  const enteredPrice = parseOdds(odds);
  const singlePrice = s.legs.length === 1 ? parseOdds(s.legs[0].priceText) : null;
  const singleEV = singlePrice != null && price.quoteEligible[0] ? ticketEV(price, singlePrice, 1) : null;
  let hypothetical: ReturnType<typeof evaluateHypothetical> | null = null;
  let error = "";
  if (odds && stake && book) {
    try { hypothetical = evaluateHypothetical(price, enteredPrice ?? NaN, Number(stake), book, rule); }
    catch (e) { error = (e as Error).message; }
  }
  const currentVerification = verification?.identity === identity && (!verification.expiresAt || Date.parse(verification.expiresAt) > s.now) ? verification : null;
  async function verify() {
    setBusy(true); setMessage(""); setVerification(null);
    const submitted = identity;
    try {
      const response = await fetch("/api/ticket-quote", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ date: s.date, book, legs: s.legs, run: s.packRun }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Verification could not be completed.");
      setVerification({ ...result.execution, identity: submitted });
    } catch (e) { setMessage((e as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="ticket-analysis" aria-label="Ticket analysis">
    <TicketModes value={mode} onChange={s.setMode} allowVerification={s.legs.length === 1}/>
    <p className="validation-status"><b>Model status: unvalidated</b><br />Estimates for research. No recommendation or suggested stake.</p>
    {mode === "explore" && <>
      <h3>Explore this candidate</h3>
      <dl className="ticket-facts"><div><dt>Model-estimated all-leg win chance</dt><dd>{pct(price.pModel, 2)}</dd></div>
        <div><dt>Model fair odds for the all-win event</dt><dd>{american(price.pModel > 0 && price.pModel < 1 ? decimalToAmerican(1 / price.pModel) : null)}</dd></div>
        <div><dt>Any push or void in the simulation</dt><dd>{pct(price.pAnyPush, 2)}</dd></div></dl>
      {s.legs.length > 1 && <p className="hint">Whole-ticket quote verification is unavailable. Use Hypothetical evaluation to explore a price you enter.</p>}
      <p className="hint">These fair odds describe the all-win event, not an available payout. A ticket&rsquo;s fair value also depends on how pushes and voids settle.</p>
      {s.legs.length === 1 && <p className="hint">Individual-market comparison: {singleEV == null ? "EV withheld; a fresh exact market quote is required." : `${s.legs[0].book} ${american(singlePrice)} · estimated EV ${signedPct(singleEV)} per $1. Unvalidated estimate, no suggested stake.`} A full-parlay quote is not required for a single bet.</p>}
      {!!price.quoteWarnings.length && <p className="hint">{price.quoteWarnings.join(" ")}</p>}
    </>}
    {mode !== "explore" && <label className="field">Bookmaker<input type="text" value={book} onChange={e => setBook(e.target.value)} placeholder="Bookmaker name" maxLength={100} /></label>}
    {mode === "hypothetical" && <>
      <h3>Evaluate an entered price</h3>
      <p className="price-source">User-entered—not independently verified.</p>
      <div className="ticket-inputs"><label className="field">Full-ticket price<input type="text" inputMode="text" placeholder="+500 or 6.00" value={odds} onChange={e => setOdds(e.target.value)} /></label>
        <label className="field">Stake ($)<input type="number" min="0.01" step="0.01" value={stake} onChange={e => setStake(e.target.value)} /></label></div>
      <label className="field">Hypothetical settlement rule<select value={rule} onChange={e => setRule(e.target.value as SettlementAssumption)}>
        <option value="unknown">Unknown — withhold expected return</option>
        <option value="any_void_refund">Any push/void refunds the whole ticket, even with a losing leg</option>
        <option value="loss_overrides_void">Any losing leg loses; otherwise a push/void refunds the whole ticket</option>
        <option value="binary">Binary win/loss — only if no simulated push or void</option>
        <option value="reprice">Remove voided legs and reprice — payouts unavailable</option>
      </select></label>
      <p className="hint">This selects a scenario assumption; it does not confirm the bookmaker&rsquo;s rules. Reduced-leg prices are never inferred from individual prices.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {hypothetical && <div aria-live="polite"><dl className="ticket-facts">
        <div><dt>Return if every leg wins</dt><dd>{money(hypothetical.payout, true)}</dd></div>
        <div><dt>Profit if every leg wins</dt><dd>{money(hypothetical.profitIfAllWin, true)}</dd></div>
        {hypothetical.expectedProfit != null && <><div><dt>Hypothetical model-estimated net return</dt><dd>{money(hypothetical.expectedProfit, true)} ({signedPct(hypothetical.evPerDollar!)})</dd></div><div><dt>Hypothetical average gross return</dt><dd>{money(hypothetical.expectedReturn!, true)}</dd></div></>}
      </dl><p className="hint">{hypothetical.reason}</p></div>}
      <details className="manual-log"><summary>Record a bet you already placed</summary><p className="hint">This only updates your manual log. It does not place a wager or verify this price.</p>
        <label className="field">Share log with<select value={group} onChange={e => setGroup(e.target.value)}>{s.groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}<option value="">Just me</option></select></label>
        <button type="button" className="btn quiet" disabled={!hypothetical || logging} onClick={() => startLogging(async () => {
          if (!hypothetical || enteredPrice == null) return;
          const result = await logBet({ slate_date: s.date, legs: s.legs.map(({ priceText, pickId, teams, ...l }) => ({ ...l, price: parseOdds(priceText) })),
            price: enteredPrice, stake: Number(stake), group_id: group || null, p_fair: price.pModel, pick_id: s.legs.length === 1 ? s.legs[0].pickId : null,
            description: s.legs.map(l => legLabel(l, l.teams ?? { home: "Home", away: "Away" })).join(" + ") });
          setMessage(result.ok ? "Recorded in your manual log." : result.error);
        })}>{logging ? "Recording…" : "Record already placed bet"}</button></details>
    </>}
    {mode === "verified" && <>
      <h3>Verify this single</h3>
      <p className="hint">Checks the bookmaker, every market, line and side, the source run, and quote expiry. Entered prices cannot verify execution.</p>
      <button type="button" className="btn" disabled={busy || !book.trim()} onClick={verify}>{busy ? "Checking…" : "Check verified quote"}</button>
      <p className="price-source" aria-live="polite">Execution status: {currentVerification?.status === "verified" ? "verified current quote" : "unverified"}</p>
      <p className="hint">{currentVerification?.reason ?? (s.legs.length === 1 ? "No current exact individual-market quote has been verified." : "A whole-ticket quote provider is not connected.")}</p>
      {currentVerification?.price != null && <p>Verified single price: <b>{american(currentVerification.price)}</b></p>}
      <p className="hint">A verified price does not validate the model or authorize a recommendation.</p>
    </>}
    {price.games.length > 1 && <p className="hint">Across-game estimates assume conditional independence. Bounds allowing unknown shared dependence: {price.dependenceBounds.map(p => pct(p, 1)).join(" to ")}; these are not confidence intervals.</p>}
    {message && <p className="note" role="status">{message}</p>}
  </section>;
}
