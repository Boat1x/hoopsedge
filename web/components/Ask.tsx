"use client";

import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { NBA_TEAMS } from "@/lib/teams";
import { payoutTarget } from "@/lib/assistant/intent";
import { targetSummary } from "@/lib/assistant/responses";

import { TicketModes } from "@/components/TicketAnalysis";
import { HideIfStarted } from "@/components/HideIfStarted";
import { ChatMessage } from "@/components/ChatMessage";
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

interface Turn {
  role: "user" | "assistant";
  content: string;
  proposals?: { label: string; legs: SlipLeg[] }[];
  error?: boolean;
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

const SUGGESTIONS = [
  "How good is my slip?",
  "Build me a 3-leg parlay under +400",
  "What are the best rebound props tonight?",
  "How has the model actually done?",
];

export default function Ask({ chatEnabled }: { chatEnabled: boolean }) {
  const slip = useMaybeSlip();
  return (
    <div className="ask">
      <Chat
        enabled={true}
        slip={slip?.legs ?? []}
        onLoad={(legs) => loadIntoSlip(slip, legs)}
        canLoad={slip != null}
        closed={(legs) => !!slip && legs.some((l) => slip.started(l.game_id))}
      />
      {!chatEnabled && <p className="hint">Parlay requests are available. General conversation is not configured yet.</p>}
      <Builder onLoad={(legs) => loadIntoSlip(slip, legs)} canLoad={slip != null} />
    </div>
  );
}

function loadIntoSlip(slip: ReturnType<typeof useMaybeSlip>, legs: SlipLeg[]) {
  // refused when a game in it has closed for pricing; its button is gone by then anyway
  if (slip?.replace(legs)) slip.setOpen(true);
}

/** The games in a parlay, for hiding it once any of them closes for pricing. */
const gamesOf = (legs: SlipLeg[]) => [...new Set(legs.map((l) => l.game_id))];

// ------------------------------------------------------------------ builder (no chat needed)

function Builder({ onLoad, canLoad }: { onLoad: (legs: SlipLeg[]) => void; canLoad: boolean }) {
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
  useEffect(() => { requestVersion.current++; setOut(null); setBusy(false); }, [mode]);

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

function BuiltCard({ p, canLoad, onLoad }: { p: BuiltParlay; canLoad: boolean; onLoad: (legs: SlipLeg[]) => void }) {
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
        <button type="button" className="btn small quiet" onClick={() => onLoad(p.slip_legs)}>
          Put in slip
        </button>
      )}
    </article>
    </HideIfStarted>
  );
}

function SameGameCard({ p, canLoad, onLoad }: { p: SameGameCandidate; canLoad: boolean; onLoad: (legs: SlipLeg[]) => void }) {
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
        <button type="button" className="btn small quiet" onClick={() => onLoad(p.slip_legs)}>
          Explore in slip
        </button>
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

// ------------------------------------------------------------------ chat

const STORE = "hoopsedge:chat:v2";

function Chat({
  enabled,
  slip,
  onLoad,
  canLoad,
  closed,
}: {
  enabled: boolean;
  slip: SlipLeg[];
  onLoad: (legs: SlipLeg[]) => void;
  canLoad: boolean;
  /** a game in these legs has closed for pricing (answers stay on screen after tip-off) */
  closed: (legs: SlipLeg[]) => boolean;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(STORE);
      if (raw) setTurns(JSON.parse(raw));
    } catch {
      /* new conversation */
    }
  }, []);
  useEffect(() => {
    try {
      window.sessionStorage.setItem(STORE, JSON.stringify(turns.slice(-30)));
    } catch {
      /* not kept */
    }
    // follow the conversation, but don't jump past the page heading before anyone has asked anything
    if (turns.length > 0) endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [turns]);

  async function send(q: string) {
    const question = q.trim();
    if (!question || busy) return;
    const next: Turn[] = [...turns, { role: "user", content: question }];
    setTurns(next);
    setText("");
    setBusy(true);
    try {
      const r = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          messages: next.filter((t) => !t.error).map(({ role, content }) => ({ role, content })),
          slip,
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `Failed (${r.status})`);
      setTurns((cur) => [...cur, { role: "assistant", content: j.reply, proposals: j.proposals }]);
    } catch (e) {
      setTurns((cur) => [...cur, { role: "assistant", content: (e as Error).message, error: true }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="section ask-chat" aria-labelledby="chat-h" style={{ marginTop: 0 }}>
      <div className="section-head">
        <h2 id="chat-h">Ask a question</h2>
        <p>
          Answers come from Slide&rsquo;s own numbers: tonight&rsquo;s priced lines and the games&rsquo; simulations.
          When something can&rsquo;t be priced or a number is missing, it says so.
        </p>
      </div>
      {!enabled ? (
        <div className="empty" style={{ textAlign: "left" }}>
          <strong>Chat needs an Anthropic API key</strong>
          <p>
            Whoever runs the app adds it once: create a key in the Claude Console (platform.claude.com), then in Vercel
            open the project, Settings, Environment Variables, add <code>ANTHROPIC_API_KEY</code>, and
            redeploy. Each question costs a cent or two. The parlay builder above works without it.
          </p>
        </div>
      ) : (
        <>
          <div className="chat-log" aria-live="polite">
            {turns.length === 0 && (
              <div className="chip-row">
                {SUGGESTIONS.map((s) => (
                  <button key={s} type="button" className="chip" onClick={() => send(s)}>
                    {s}
                  </button>
                ))}
              </div>
            )}
            {turns.map((t, i) => (
              <div key={i} className={`turn ${t.role}${t.error ? " error" : ""}`}>
                <div className="bubble">{t.role === "assistant" ? <ChatMessage content={t.content} /> : t.content}</div>
                {canLoad &&
                  t.proposals?.slice(0, 5).map((p, k) =>
                    closed(p.legs) ? (
                      <span key={k} className="hint">
                        {p.label}: a game in it has started or tips off within two minutes, so it can&rsquo;t be priced now
                      </span>
                    ) : (
                      <button key={k} type="button" className="btn small quiet" onClick={() => onLoad(p.legs)}>
                        Put {p.label.toLowerCase().startsWith("this") ? p.label.toLowerCase() : p.label} in the slip
                      </button>
                    ),
                  )}
              </div>
            ))}
            {busy && <div className="turn assistant"><div className="bubble hint" role="status">Checking the numbers…</div></div>}
            <div ref={endRef} />
          </div>
          <form
            className="chat-form"
            onSubmit={(e) => {
              e.preventDefault();
              send(text);
            }}
          >
            <label className="visually-hidden" htmlFor="chat-q">
              Question
            </label>
            <input
              id="chat-q"
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={slip.length ? "Ask about your slip, or anything on tonight's slate" : "Ask about tonight's slate"}
              autoComplete="off"
            />
            <button type="submit" className="btn" disabled={busy || !text.trim()}>
              Ask
            </button>
          </form>
          {turns.length > 0 && (
            <button type="button" className="remove" style={{ justifySelf: "start" }} onClick={() => setTurns([])}>
              Start over
            </button>
          )}
        </>
      )}
    </section>
  );
}
