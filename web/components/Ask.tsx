"use client";

import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { NBA_TEAMS } from "@/lib/teams";
import { payoutTarget } from "@/lib/assistant/intent";
import { targetSummary } from "@/lib/assistant/responses";

import { TicketModes } from "@/components/TicketAnalysis";
import { HideIfStarted } from "@/components/HideIfStarted";
import { AskChat } from "@/components/AskChat";
import { useMaybeSlip } from "@/components/SlipProvider";
import type { BuiltParlay, SameGameCandidate } from "@/lib/assistant/tools";
import { american, pct, signedPct } from "@/lib/format";
import type { SlipLeg } from "@/lib/slip";

interface BuildResult {
  parlays: BuiltParlay[];
  near_misses: BuiltParlay[];
  candidates: SameGameCandidate[];
  note: string;
  targetSummary: string | null;
  /** the same-game setting the search ran with */
  mode: "any" | "only" | "never";
}

const ODDS = [
  { key: "any", label: "Any price", min: undefined, max: undefined },
  { key: "short", label: "Up to +300", min: undefined, max: 300 },
  { key: "mid", label: "+300 to +800", min: 300, max: 800 },
  { key: "long", label: "+800 and up", min: 800, max: undefined },
] as const;

const KINDS = [
  { key: "all", label: "Everything", markets: undefined },
  { key: "props", label: "Player props", markets: ["player"] },
  { key: "games", label: "Game lines", markets: ["total", "moneyline", "team_total"] },
] as const;

export default function Ask({ chatEnabled, scopeKey, date, games }: { chatEnabled: boolean; scopeKey: string; date: string | null; games:{id:string;label:string}[] }) {
  const slip = useMaybeSlip();
  return (
    <div className="ask">
      <AskChat chatEnabled={chatEnabled} scopeKey={scopeKey} date={date} games={games} />
      {date && <details className="ask-manual-builder"><summary>Open form-based parlay builder</summary>
      <Builder date={date} onLoad={(legs,addLeg) => loadIntoSlip(slip, legs,addLeg)} canLoad={slip != null && !slip.retained && slip.date === date} /></details>}
    </div>
  );
}

async function loadIntoSlip(slip: ReturnType<typeof useMaybeSlip>, legs: SlipLeg[], addLeg=false) {
  if (!slip) return;
  if (slip.legs.length && !window.confirm(`Replace your current ${slip.legs.length} legs with the displayed ${legs.length}-leg candidate?`)) return;
  try {
    const r=await fetch('/api/chat/slip',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({date:slip.date,modelRun:legs[0]?.source_run??slip.packRun,quoteSnapshot:slip.quoteSnapshotId,legs})});
    const j=await r.json();if(!r.ok)throw new Error(j.error);
    if(slip.replace(j.legs)){slip.setOpen(true);if(addLeg)slip.setLegPickerOpen(true)}
  }catch(e){window.alert((e as Error).message);}
}

/** The games in a parlay, for hiding it once any of them closes for pricing. */
const gamesOf = (legs: SlipLeg[]) => [...new Set(legs.map((l) => l.game_id))];

// ------------------------------------------------------------------ builder (no chat needed)

function Builder({ date, onLoad, canLoad }: { date: string; onLoad: (legs: SlipLeg[],addLeg?:boolean) => void; canLoad: boolean }) {
  const slip = useMaybeSlip();
  const mode = slip?.mode ?? "explore";
  const verified = mode === "verified";
  const [legsN, setLegsN] = useState(3);
  const [odds, setOdds] = useState<(typeof ODDS)[number]["key"]>("any");
  const [kind, setKind] = useState<(typeof KINDS)[number]["key"]>("all");
  const [sameGame, setSameGame] = useState<"any" | "only" | "never">("any");
  const [team, setTeam] = useState("");
  const [scope, setScope] = useState<"team_players" | "game">("team_players");
  const [stake, setStake] = useState("");
  const [amount, setAmount] = useState("");
  const [returnKind, setReturnKind] = useState<"total_return" | "profit">("total_return");
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<BuildResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const requestVersion = useRef(0);
  useEffect(() => { requestVersion.current++; setOut(null); setBusy(false); }, [mode, date]);

  async function build() {
    const version = ++requestVersion.current;
    setBusy(true);
    setErr(null);
    setOut(null);
    const o = ODDS.find((x) => x.key === odds)!;
    const k = KINDS.find((x) => x.key === kind)!;
    try {
      const r = await fetch("/api/parlays", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          date,
          analysis_mode: mode,
          legs_min: legsN,
          legs_max: legsN,
          odds_min: verified ? o.min : undefined,
          odds_max: verified ? o.max : undefined,
          markets: k.markets,
          same_game: sameGame,
          team: team || undefined,
          scope,
          target: verified && (stake || amount) ? payoutTarget(Number(stake), Number(amount), returnKind) : undefined,
          count: 5,
        }),
      });
      const j = await r.json();
      if (version !== requestVersion.current) return;
      if (!r.ok) throw new Error(j.error ?? `Failed (${r.status})`);
      setOut({
        parlays: j.parlays ?? [],
        near_misses: j.near_misses ?? [],
        candidates: j.candidates ?? [],
        note: j.note ?? "",
        targetSummary: j.target ? targetSummary(j.target) : null,
        mode: sameGame,
      });
    } catch (e) {
      if (version === requestVersion.current) setErr((e as Error).message);
    } finally {
      if (version === requestVersion.current) setBusy(false);
    }
  }

  return (
    <section className="section ask-builder" aria-labelledby="build-h">
      <div className="section-head">
        <h2 id="build-h">Build a parlay</h2>
        <p>
          Build a team-specific candidate and explore model estimates, evaluate a price you enter, or check an exact sportsbook quote. Model validation is unestablished in every mode.
        </p>
      </div>
      <TicketModes value={mode} onChange={m => { slip?.setMode(m); setOut(null); }} />
      <p className="hint">{verified ? "Search exact full-ticket quotes by payout. Price verification and model validation are separate." : mode === "hypothetical" ? "Build a candidate, then enter a bookmaker, stake, price, and settlement assumption in the slip." : "No whole-ticket sportsbook quote is needed. Probabilities and all-win fair odds are model estimates, not validated recommendations."}</p>
      <div className="build-form">
        <label className="field">Team
          <select value={team} onChange={(e) => setTeam(e.target.value)}>
            <option value="">All teams</option>
            {NBA_TEAMS.map(([abbr, name]) => <option key={abbr} value={abbr}>{name}</option>)}
          </select>
        </label>
        {team && <Choice label="Team scope" value={scope} options={[{key: "team_players", label: "This team's players"}, {key: "game", label: "Both teams in the game"}]} onChange={(v) => setScope(v as typeof scope)} />}
        {verified && <><label className="field">Stake ($)<input type="number" min="0.01" step="0.01" value={stake} onChange={(e) => setStake(e.target.value)} /></label>
        <label className="field">Desired amount ($)<input type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <Choice label="Amount means" value={returnKind} options={[{key: "total_return", label: "Total return (includes stake)"}, {key: "profit", label: "Profit (excludes stake)"}]} onChange={(v) => setReturnKind(v as typeof returnKind)} /></>}
        <Choice label="Legs" value={String(legsN)} options={["2", "3", "4", "5", "6"].map((v) => ({ key: v, label: v }))} onChange={(v) => setLegsN(Number(v))} />
        {verified && <Choice label="Sportsbook payout odds" value={odds} options={ODDS.map((o) => ({ key: o.key, label: o.label }))} onChange={(v) => setOdds(v as typeof odds)} />}
        <Choice label="Bets" value={kind} options={KINDS.map((o) => ({ key: o.key, label: o.label }))} onChange={(v) => setKind(v as typeof kind)} />
        <Choice
          label="Same game"
          value={sameGame}
          options={[
            { key: "any", label: "Either" },
            { key: "only", label: "Same game only" },
            { key: "never", label: "Different games" },
          ]}
          onChange={(v) => setSameGame(v as typeof sameGame)}
        />
        <button type="button" className="btn" disabled={busy} onClick={build}>
          {busy ? "Searching…" : "Build"}
        </button>
      </div>
      {err && <p className="error">{err}</p>}
      {out && (
        <div className="built">
          {out.targetSummary && <ReactMarkdown>{out.targetSummary}</ReactMarkdown>}
          {verified && (out.parlays.length === 0 ? (
              <p className="note">
                No verified full-ticket quote is available for these constraints. Explore a candidate to view model estimates.
              </p>
            ) : (
              out.parlays.map((p) => <BuiltCard key={p.rank} p={p} canLoad={canLoad} onLoad={onLoad} />)
            ))}
          {out.near_misses.length > 0 && (
            <>
              <h3 className="built-sub">Verified quotes without a recommendation</h3>
              {out.near_misses.map((p) => (
                <BuiltCard key={`m${p.rank}`} p={p} canLoad={canLoad} onLoad={onLoad} />
              ))}
            </>
          )}
          {out.candidates.length > 0 && (
            <>
              <h3 className="built-sub">Research candidates · payout unverified</h3>
              <p className="hint">
                All-win probabilities and fair odds come from the model. They do not establish a sportsbook payout or a validated recommendation. Pushes and voids require explicit settlement rules.
              </p>
              {out.candidates.map((p) => (
                <SameGameCard key={`s${p.rank}`} p={p} canLoad={canLoad} onLoad={onLoad} />
              ))}
            </>
          )}
          {!verified && out.candidates.length === 0 && out.parlays.length === 0 && out.near_misses.length === 0 && (
            <p className="note">No candidate matches these settings and available simulations.</p>
          )}
          <p className="hint">{out.note}</p>
        </div>
      )}
    </section>
  );
}

function BuiltCard({ p, canLoad, onLoad }: { p: BuiltParlay; canLoad: boolean; onLoad: (legs: SlipLeg[],addLeg?:boolean) => void }) {
  return (
    <HideIfStarted gameIds={gamesOf(p.slip_legs)}>
    <article className={`built-card${p.recommended ? "" : " miss"}`}>
      <span className="hint">
        {p.legs.length} legs at {p.book}
      </span>
      <ol>
        {p.legs.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ol>
      <div className="built-nums">
        <span>
          model all-win <b>{pct(p.hit_chance, 1)}</b>
        </span>
        <span>
          model fair <b>{american(p.fair_price)}</b>
        </span>
        <span>
          verified quote <b>{american(p.book_price)}</b>
        </span>
        <span className={p.ev_per_dollar > 0 ? "pos" : "neg"}>EV {signedPct(p.ev_per_dollar)}</span>
      </div>
      {!p.recommended && (
        <p className="hint">No recommendation: calibration or edge requirements have not been met.</p>
      )}
      {canLoad && (
        <><button type="button" className="btn small quiet" onClick={() => onLoad(p.slip_legs)}>
          Put in slip
        </button><button type="button" className="btn small" onClick={()=>{onLoad(p.slip_legs,true)}}>＋ Add leg</button></>
      )}
    </article>
    </HideIfStarted>
  );
}

function SameGameCard({ p, canLoad, onLoad }: { p: SameGameCandidate; canLoad: boolean; onLoad: (legs: SlipLeg[],addLeg?:boolean) => void }) {
  return (
    <HideIfStarted gameIds={gamesOf(p.slip_legs)}>
    <article className="built-card miss">
      <span className="hint">
        {p.legs.length} legs, {p.same_game ? "same game" : "across games"}, {p.book} markets — candidate only
      </span>
      <ol>
        {p.legs.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ol>
      <div className="built-nums">
        <span>
          model all-win <b>{pct(p.hit_chance, 1)}</b>
        </span>
        <span>
          model fair <b>{american(p.fair_price)}</b>
        </span>
        <span>
          full-ticket price unavailable
        </span>
      </div>
      {canLoad && (
        <><button type="button" className="btn small quiet" onClick={() => onLoad(p.slip_legs.map(l=>({...l,researchOnly:true,price:null,priceText:'',book:null,book_key:null,quoted_at:null,pickId:null})))}>
          Explore in slip
        </button><button type="button" className="btn small" onClick={()=>onLoad(p.slip_legs.map(l=>({...l,researchOnly:true,price:null,priceText:"",book:null,book_key:null,quoted_at:null,pickId:null})),true)}>＋ Add leg</button></>
      )}
    </article>
    </HideIfStarted>
  );
}

function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { key: string; label: string }[];
  onChange: (v: string) => void;
}) {
  return (
    <div className="choice" role="group" aria-label={label}>
      <span className="choice-label">{label}</span>
      <div className="chip-row">
        {options.map((o) => (
          <button key={o.key} type="button" className="chip" aria-pressed={value === o.key} onClick={() => onChange(o.key)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
