"use client";

import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { NBA_TEAMS } from "@/lib/teams";
import { payoutTarget } from "@/lib/assistant/intent";
import { targetSummary } from "@/lib/assistant/responses";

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
      <Builder onLoad={(legs) => loadIntoSlip(slip, legs)} canLoad={slip != null} />
      {!chatEnabled && <p className="hint">Parlay requests are available. General conversation is not configured yet.</p>}
      <Chat
        enabled={true}
        slip={slip?.legs ?? []}
        onLoad={(legs) => loadIntoSlip(slip, legs)}
        canLoad={slip != null}
        closed={(legs) => !!slip && legs.some((l) => slip.started(l.game_id))}
      />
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

  async function build() {
    setBusy(true);
    setErr(null);
    const o = ODDS.find((x) => x.key === odds)!;
    const k = KINDS.find((x) => x.key === kind)!;
    try {
      const r = await fetch("/api/parlays", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          legs_min: legsN,
          legs_max: legsN,
          odds_min: o.min,
          odds_max: o.max,
          markets: k.markets,
          same_game: sameGame,
          team: team || undefined,
          scope,
          target: stake || amount ? payoutTarget(Number(stake), Number(amount), returnKind) : undefined,
          count: 5,
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `Failed (${r.status})`);
      setOut({
        parlays: j.parlays ?? [],
        near_misses: j.near_misses ?? [],
        candidates: j.target ? [] : j.candidates ?? [],
        note: j.note ?? "",
        targetSummary: j.target ? targetSummary(j.target) : null,
        mode: sameGame,
      });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="section ask-builder" aria-labelledby="build-h" style={{ marginTop: 0 }}>
      <div className="section-head">
        <h2 id="build-h">Build parlays</h2>
        <p>
          Search current markets by team, leg count and payout target. Joint probabilities come from the simulations.
          A current sportsbook quote for the entire ticket is required to verify a payout. Recommendations also require validated live calibration.
        </p>
      </div>
      <div className="build-form">
        <label className="field">Team
          <select value={team} onChange={(e) => setTeam(e.target.value)}>
            <option value="">All teams</option>
            {NBA_TEAMS.map(([abbr, name]) => <option key={abbr} value={abbr}>{name}</option>)}
          </select>
        </label>
        {team && <Choice label="Team scope" value={scope} options={[{key: "team_players", label: "This team's players"}, {key: "game", label: "Both teams in the game"}]} onChange={(v) => setScope(v as typeof scope)} />}
        <label className="field">Stake ($)<input type="number" min="0.01" step="0.01" value={stake} onChange={(e) => setStake(e.target.value)} /></label>
        <label className="field">Desired amount ($)<input type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <Choice label="Amount means" value={returnKind} options={[{key: "total_return", label: "Total return (includes stake)"}, {key: "profit", label: "Profit (excludes stake)"}]} onChange={(v) => setReturnKind(v as typeof returnKind)} />
        <Choice label="Legs" value={String(legsN)} options={["2", "3", "4", "5", "6"].map((v) => ({ key: v, label: v }))} onChange={(v) => setLegsN(Number(v))} />
        <Choice label="Sportsbook payout odds" value={odds} options={ODDS.map((o) => ({ key: o.key, label: o.label }))} onChange={(v) => setOdds(v as typeof odds)} />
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
          {out.parlays.length === 0 ? (
              <p className="note">
                No verified full-ticket quote clears the edge floor for these constraints.
              </p>
            ) : (
              out.parlays.map((p) => <BuiltCard key={p.rank} p={p} canLoad={canLoad} onLoad={onLoad} />)
            )}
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
              <h3 className="built-sub">Candidates requiring a full-ticket quote</h3>
              <p className="hint">
                Books price same-game parlays their own way and the app doesn&rsquo;t have that price, so these aren&rsquo;t
                recommendations. Typed prices are unverified; no executable EV or stake is shown for an unverified ticket.
              </p>
              {out.candidates.map((p) => (
                <SameGameCard key={`s${p.rank}`} p={p} canLoad={canLoad} onLoad={onLoad} />
              ))}
            </>
          )}
          {out.mode === "only" && out.candidates.length === 0 && out.parlays.length === 0 && out.near_misses.length === 0 && (
            <p className="note">No verified ticket matches these settings.</p>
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
          hits <b>{pct(p.hit_chance, 1)}</b>
        </span>
        <span>
          fair <b>{american(p.fair_price)}</b>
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
          hits <b>{pct(p.hit_chance, 1)}</b>
        </span>
        <span>
          fair <b>{american(p.fair_price)}</b>
        </span>
        <span>
          full-ticket price unavailable
        </span>
      </div>
      {canLoad && (
        <button type="button" className="btn small quiet" onClick={() => onLoad(p.slip_legs)}>
          Put in slip to check {p.book}&rsquo;s price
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
    endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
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
    <section className="section ask-chat" aria-labelledby="chat-h">
      <div className="section-head">
        <h2 id="chat-h">Ask the model</h2>
        <p>
          Answers come from the app&rsquo;s own numbers: tonight&rsquo;s priced lines and the games&rsquo; simulations.
          It says so when something can&rsquo;t be priced.
        </p>
      </div>
      {!enabled ? (
        <div className="empty" style={{ textAlign: "left" }}>
          <strong>Chat needs an Anthropic API key</strong>
          <p>
            Whoever runs the app adds it once: create a key in the Claude Console (platform.claude.com), then in Vercel
            open the hoopsedge project, Settings, Environment Variables, add <code>ANTHROPIC_API_KEY</code>, and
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
            {busy && <div className="turn assistant"><div className="bubble hint">Pricing…</div></div>}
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
