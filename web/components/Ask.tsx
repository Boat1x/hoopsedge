"use client";

import { useEffect, useRef, useState } from "react";

import { HideIfStarted } from "@/components/HideIfStarted";
import { useMaybeSlip } from "@/components/SlipProvider";
import type { BuiltParlay, SameGameCandidate } from "@/lib/assistant/tools";
import { american, pct, signedPct } from "@/lib/format";
import type { SlipLeg } from "@/lib/slip";

interface BuildResult {
  parlays: BuiltParlay[];
  near_misses: BuiltParlay[];
  same_game: SameGameCandidate[];
  note: string;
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
      <Chat
        enabled={chatEnabled}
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
          count: 5,
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `Failed (${r.status})`);
      setOut({
        parlays: j.parlays ?? [],
        near_misses: j.near_misses ?? [],
        same_game: j.same_game_to_check ?? [],
        note: j.note ?? "",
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
          Searches tonight&rsquo;s priced legs for the combinations with the best expected return, pricing same-game
          legs together from the simulations. Every parlay is at one book, and only ones that clear the edge floor are
          recommended.
        </p>
      </div>
      <div className="build-form">
        <Choice label="Legs" value={String(legsN)} options={["2", "3", "4"].map((v) => ({ key: v, label: v }))} onChange={(v) => setLegsN(Number(v))} />
        <Choice label="Price" value={odds} options={ODDS.map((o) => ({ key: o.key, label: o.label }))} onChange={(v) => setOdds(v as typeof odds)} />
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
          {out.mode !== "only" &&
            (out.parlays.length === 0 ? (
              <p className="note">
                No parlay across games clears the edge floor tonight. Try a wider price range, fewer legs or more kinds of
                bets.
              </p>
            ) : (
              out.parlays.map((p) => <BuiltCard key={p.rank} p={p} canLoad={canLoad} onLoad={onLoad} />)
            ))}
          {out.near_misses.length > 0 && (
            <>
              <h3 className="built-sub">Closest that don&rsquo;t clear the floor (not recommended)</h3>
              {out.near_misses.map((p) => (
                <BuiltCard key={`m${p.rank}`} p={p} canLoad={canLoad} onLoad={onLoad} />
              ))}
            </>
          )}
          {out.same_game.length > 0 && (
            <>
              <h3 className="built-sub">Same game: check your book&rsquo;s price</h3>
              <p className="hint">
                Books price same-game parlays their own way and the app doesn&rsquo;t have that price, so these aren&rsquo;t
                recommendations. Put one in the slip, type the price your book shows, and the slip tells you if it&rsquo;s
                worth it.
              </p>
              {out.same_game.map((p) => (
                <SameGameCard key={`s${p.rank}`} p={p} canLoad={canLoad} onLoad={onLoad} />
              ))}
            </>
          )}
          {out.mode === "only" && out.same_game.length === 0 && (
            <p className="note">No same-game legs worth checking fit those settings tonight.</p>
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
          book pays <b>{american(p.book_price)}</b>
        </span>
        <span className={p.ev_per_dollar > 0 ? "pos" : "neg"}>EV {signedPct(p.ev_per_dollar)}</span>
      </div>
      {!p.recommended && (
        <p className="hint">Not recommended: needs {american(p.clears_floor_at_or_better)} or better to clear the floor.</p>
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
        {p.legs.length} legs, same game, at {p.book}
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
          worth it at <b>{american(p.clears_floor_at_or_better)}</b> or better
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

const STORE = "hoopsedge:chat:v1";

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
                <div className="bubble">{t.content}</div>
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
