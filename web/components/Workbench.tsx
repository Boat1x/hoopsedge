"use client";

import { useEffect, useMemo, useState, useTransition } from "react";

import { logBet } from "@/app/actions";
import { Led } from "@/components/Led";
import { american, line as fmtLine, money, pct, signedPct } from "@/lib/format";
import { STATS, legLabel, sameLeg, statShort, type Leg } from "@/lib/legs";
import { americanToDecimal, expectedValue, fairAmerican, parseOdds, stakeFraction } from "@/lib/odds";
import { decodePack, priceParlay, type MarketHint, type SimPack } from "@/lib/simpack";
import type { SlipLeg } from "@/lib/slip";
import type { Pick, Projection } from "@/lib/types";

export interface WorkbenchGame {
  game_id: string;
  home_abbr: string;
  away_abbr: string;
  book: string | null;
  book_home_spread: number | null;
  book_total: number | null;
  proj_home: number | null;
  proj_away: number | null;
}

interface Props {
  date: string;
  game: WorkbenchGame;
  projections: Projection[];
  picks: Pick[];
  weights: Record<string, number>;
  minEdge: number;
  bankroll: number;
  kellyMult: number;
  groups: { id: string; name: string }[];
  initial: SlipLeg[];
}

const MAX_LEGS = 6;

/** What a leg is about, so over/under (or the two sides) of the same thing replace each other. */
function thingKey(l: Leg): string {
  if (l.market === "player") return `p:${l.athlete_id}:${l.stat}`;
  if (l.market === "team_total") return `tt:${l.selection.split("_")[0]}`;
  return l.market;
}

function matchPick(picks: Pick[], l: Leg): Pick | undefined {
  return picks.find(
    (p) =>
      p.market === l.market &&
      p.selection === l.selection &&
      (p.line ?? null) === (l.line ?? null) &&
      (p.stat ?? null) === (l.stat ?? null) &&
      (p.athlete_id ?? null) === (l.athlete_id ?? null),
  );
}

export default function Workbench(props: Props) {
  const { date, game, projections, picks, weights, minEdge, bankroll, kellyMult, groups } = props;
  const teams = { home: game.home_abbr, away: game.away_abbr };
  const [legs, setLegs] = useState<SlipLeg[]>(props.initial);
  const [pack, setPack] = useState<SimPack | null>(null);
  const [packError, setPackError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/simpack/${date}/${game.game_id}`)
      .then(async (r) => {
        if (!r.ok) throw new Error(r.status === 404 ? "This game has no simulation file yet." : `Couldn't load simulations (${r.status}).`);
        return decodePack(await r.arrayBuffer());
      })
      .then((p) => !cancelled && setPack(p))
      .catch((e: Error) => !cancelled && setPackError(e.message));
    return () => {
      cancelled = true;
    };
  }, [date, game.game_id]);

  function add(leg: Leg) {
    setLegs((cur) => {
      const k = thingKey(leg);
      const existing = cur.find((l) => thingKey(l) === k);
      const pick = matchPick(picks, leg);
      const next: SlipLeg = {
        ...leg,
        price: pick?.price ?? null,
        priceText: pick ? american(pick.price) : "",
        pickId: pick?.id ?? null,
      };
      if (existing && existing.selection === leg.selection && (existing.line ?? null) === (leg.line ?? null)) {
        return cur.filter((l) => l !== existing); // same button again: take it off
      }
      if (existing) return cur.map((l) => (l === existing ? next : l));
      if (cur.length >= MAX_LEGS) return cur;
      return [...cur, next];
    });
  }

  function update(i: number, patch: Partial<SlipLeg>) {
    setLegs((cur) =>
      cur.map((l, j) => {
        if (j !== i) return l;
        const merged = { ...l, ...patch };
        if ("line" in patch || "selection" in patch) {
          // the book's price belonged to the old line or side
          const pick = matchPick(picks, merged);
          merged.price = pick?.price ?? null;
          merged.priceText = pick ? american(pick.price) : "";
          merged.pickId = pick?.id ?? null;
        }
        return merged;
      }),
    );
  }

  const inSlip = (leg: Leg) => legs.some((l) => sameLeg(l, leg));

  return (
    <div className="workbench">
      <div>
        <QuickLines game={game} onAdd={add} inSlip={inSlip} />
        <PropsTable
          projections={projections}
          picks={picks}
          minEdge={minEdge}
          pack={pack}
          onAdd={add}
          inSlip={inSlip}
          gameId={game.game_id}
        />
      </div>
      <Slip
        date={date}
        teams={teams}
        legs={legs}
        setLegs={setLegs}
        update={update}
        pack={pack}
        packError={packError}
        picks={picks}
        weights={weights}
        bankroll={bankroll}
        kellyMult={kellyMult}
        groups={groups}
      />
    </div>
  );
}

// ------------------------------------------------------------------ game lines

function QuickLines({ game, onAdd, inSlip }: { game: WorkbenchGame; onAdd: (l: Leg) => void; inSlip: (l: Leg) => boolean }) {
  const g = game.game_id;
  const rows: { label: string; legs: { text: string; leg: Leg }[] }[] = [];
  if (game.book_home_spread != null) {
    const s = game.book_home_spread;
    rows.push({
      label: "Spread",
      legs: [
        { text: `${game.away_abbr} ${fmtLine(-s, true)}`, leg: { game_id: g, market: "spread", selection: "away", line: -s } },
        { text: `${game.home_abbr} ${fmtLine(s, true)}`, leg: { game_id: g, market: "spread", selection: "home", line: s } },
      ],
    });
  }
  if (game.book_total != null) {
    const t = game.book_total;
    rows.push({
      label: "Total",
      legs: [
        { text: `Over ${fmtLine(t)}`, leg: { game_id: g, market: "total", selection: "over", line: t } },
        { text: `Under ${fmtLine(t)}`, leg: { game_id: g, market: "total", selection: "under", line: t } },
      ],
    });
  }
  rows.push({
    label: "To win",
    legs: [
      { text: game.away_abbr, leg: { game_id: g, market: "moneyline", selection: "away", line: null } },
      { text: game.home_abbr, leg: { game_id: g, market: "moneyline", selection: "home", line: null } },
    ],
  });
  const tt = (proj: number | null) => (proj == null ? null : Math.floor(proj) + 0.5);
  for (const side of ["away", "home"] as const) {
    const l = tt(side === "away" ? game.proj_away : game.proj_home);
    if (l == null) continue;
    const abbr = side === "away" ? game.away_abbr : game.home_abbr;
    rows.push({
      label: `${abbr} points`,
      legs: [
        { text: `Over ${fmtLine(l)}`, leg: { game_id: g, market: "team_total", selection: `${side}_over`, line: l } },
        { text: `Under ${fmtLine(l)}`, leg: { game_id: g, market: "team_total", selection: `${side}_under`, line: l } },
      ],
    });
  }
  return (
    <section className="quick-lines" aria-labelledby="ql-h">
      <h2 id="ql-h">Game lines</h2>
      <p className="note">
        Spread and total start at {game.book ?? "the book"}&rsquo;s numbers; team totals start at the model&rsquo;s
        projection. Adjust any line in the slip.
      </p>
      {rows.map((r) => (
        <div className="row" key={r.label}>
          <span>{r.label}</span>
          {r.legs.map(({ text, leg }) => (
            <button key={text} type="button" className="add" aria-pressed={inSlip(leg)} onClick={() => onAdd(leg)}>
              {text}
            </button>
          ))}
        </div>
      ))}
    </section>
  );
}

// ------------------------------------------------------------------ player props

interface BookLine {
  line: number;
  book: string | null;
  over: Pick | undefined;
  under: Pick | undefined;
}

/** The book's line per player and stat: the one with both sides posted, closest to a coin flip. */
function bookLines(picks: Pick[]): Map<string, BookLine> {
  const byLine = new Map<string, BookLine>();
  for (const p of picks) {
    if (p.market !== "player" || !p.athlete_id || !p.stat || p.line == null) continue;
    if (p.selection !== "over" && p.selection !== "under") continue;
    const k = `${p.athlete_id}:${p.stat}:${p.line}`;
    const e = byLine.get(k) ?? { line: p.line, book: p.book, over: undefined, under: undefined };
    e[p.selection] = p;
    byLine.set(k, e);
  }
  const best = new Map<string, BookLine>();
  for (const [k, e] of byLine) {
    if (!e.over || !e.under) continue;
    const key = k.split(":").slice(0, 2).join(":");
    const cur = best.get(key);
    const dist = (b: BookLine) => Math.abs((b.over?.p_market ?? 0.5) - 0.5);
    if (!cur || dist(e) < dist(cur)) best.set(key, e);
  }
  return best;
}

function bestSide(b: BookLine): Pick | undefined {
  const o = b.over?.ev ?? -Infinity;
  const u = b.under?.ev ?? -Infinity;
  return o >= u ? b.over : b.under;
}

function PropsTable({
  projections,
  picks,
  minEdge,
  pack,
  onAdd,
  inSlip,
  gameId,
}: {
  projections: Projection[];
  picks: Pick[];
  minEdge: number;
  pack: SimPack | null;
  onAdd: (l: Leg) => void;
  inSlip: (l: Leg) => boolean;
  gameId: string;
}) {
  const [stat, setStat] = useState("pts");
  const [showAll, setShowAll] = useState(false);
  const [byEdge, setByEdge] = useState(false);
  const inPack = useMemo(() => new Set(pack?.players.map((p) => p.id) ?? []), [pack]);
  const lines = useMemo(() => bookLines(picks), [picks]);
  const books = useMemo(() => {
    const names = new Set<string>();
    for (const b of lines.values()) if (b.book) names.add(b.book);
    return [...names];
  }, [lines]);
  const edgeOf = (p: Projection) => {
    const b = lines.get(`${p.athlete_id}:${stat}`);
    return b ? (bestSide(b)?.ev ?? -Infinity) : -Infinity;
  };
  const rows = projections
    .filter((p) => p.proj[stat])
    .filter((p) => showAll || (p.minutes ?? 0) >= 10 || lines.has(`${p.athlete_id}:${stat}`))
    .sort((a, b) => (byEdge ? edgeOf(b) - edgeOf(a) : 0) || (b.minutes ?? 0) - (a.minutes ?? 0));
  const hidden = projections.filter((p) => (p.minutes ?? 0) < 10 && !lines.has(`${p.athlete_id}:${stat}`)).length;
  const posted = projections.filter((p) => lines.has(`${p.athlete_id}:${stat}`)).length;
  const bookName = books.length === 1 ? books[0] : "the book";

  return (
    <section aria-labelledby="pp-h" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12 }}>
      <h2 id="pp-h">Player lines</h2>
      <p className="note">
        {posted > 0 ? (
          <>
            Lines are {bookName}&rsquo;s where it posts one, with its prices; elsewhere the model&rsquo;s fair line. Over is
            the chance of the over after blending the model with the book. Edge is the expected return of the better side at
            the book&rsquo;s price.
          </>
        ) : (
          <>
            No book lines for this stat yet, so these are the model&rsquo;s fair lines: the half-point where it sees an even
            split. Over is how often the player goes over it.
          </>
        )}
      </p>
      <div className="chip-row stat-tabs" role="group" aria-label="Stat">
        {STATS.map((s) => (
          <button key={s.key} type="button" className="chip" aria-pressed={stat === s.key} onClick={() => setStat(s.key)}>
            {s.name}
          </button>
        ))}
      </div>
      {posted > 0 && (
        <div className="chip-row" role="group" aria-label="Order">
          <button type="button" className="chip" aria-pressed={!byEdge} onClick={() => setByEdge(false)}>
            Most minutes first
          </button>
          <button type="button" className="chip" aria-pressed={byEdge} onClick={() => setByEdge(true)}>
            Biggest edge first
          </button>
        </div>
      )}
      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th>Player</th>
              <th className="num hide-sm">Min</th>
              <th className="num">Proj</th>
              <th className="num">Line</th>
              <th className="num hide-sm">Over</th>
              <th className="num hide-sm">Edge</th>
              <th className="num">
                <span className="visually-hidden">Add to slip</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const [mean, fair, pOverFair] = p.proj[stat];
              const b = lines.get(`${p.athlete_id}:${stat}`);
              const at = b ? b.line : fair;
              const pOver = b ? (b.over?.p_fair ?? null) : pOverFair;
              const side = b ? bestSide(b) : undefined;
              const edge = side?.ev ?? null;
              const strong = edge != null && edge >= minEdge;
              const simulated = !pack || inPack.has(p.athlete_id);
              const leg = (selection: "over" | "under"): Leg => ({
                game_id: gameId,
                market: "player",
                selection,
                line: at,
                stat,
                athlete_id: p.athlete_id,
                player: p.player,
              });
              const edgeText =
                side && edge != null ? (
                  <span className={strong ? "pos" : "neg"}>
                    {side.selection === "over" ? "O" : "U"} {signedPct(edge)}
                  </span>
                ) : (
                  <span className="neg">&ndash;</span>
                );
              return (
                <tr key={p.athlete_id}>
                  <td>
                    <div className="who">
                      <span>
                        {p.player}
                        {p.status_note && <span className="tag warn">{p.status_note}</span>}
                      </span>
                      <span className="team">
                        {p.team}
                        <span className="only-sm">, {p.minutes?.toFixed(0)} min</span>
                      </span>
                    </div>
                  </td>
                  <td className="num hide-sm">{p.minutes?.toFixed(0)}</td>
                  <td className="num">{mean.toFixed(1)}</td>
                  <td className="num">
                    <div className="line-cell">
                      <strong>{fmtLine(at)}</strong>
                      {b ? (
                        <span className="sub">
                          {american(b.over?.price)} / {american(b.under?.price)}
                        </span>
                      ) : (
                        <span className="sub">fair</span>
                      )}
                      {b && <span className="sub only-sm">{edgeText}</span>}
                    </div>
                  </td>
                  <td className="num hide-sm">{pct(pOver)}</td>
                  <td className="num hide-sm">{b ? edgeText : <span className="neg">&ndash;</span>}</td>
                  <td className="num">
                    {simulated ? (
                      <span className="adds">
                        <button
                          type="button"
                          className="add"
                          aria-pressed={inSlip(leg("over"))}
                          aria-label={`${p.player} over ${at} ${statShort(stat)}`}
                          onClick={() => onAdd(leg("over"))}
                        >
                          Over
                        </button>
                        <button
                          type="button"
                          className="add"
                          aria-pressed={inSlip(leg("under"))}
                          aria-label={`${p.player} under ${at} ${statShort(stat)}`}
                          onClick={() => onAdd(leg("under"))}
                        >
                          Under
                        </button>
                      </span>
                    ) : (
                      <span className="hint">bench</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {hidden > 0 && (
        <button type="button" className="remove" style={{ justifySelf: "start" }} onClick={() => setShowAll((v) => !v)}>
          {showAll ? "Hide players under 10 minutes" : `Show ${hidden} more players under 10 minutes`}
        </button>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ the slip

interface SlipProps {
  date: string;
  teams: { home: string; away: string };
  legs: SlipLeg[];
  setLegs: (f: (cur: SlipLeg[]) => SlipLeg[]) => void;
  update: (i: number, patch: Partial<SlipLeg>) => void;
  pack: SimPack | null;
  packError: string | null;
  picks: Pick[];
  weights: Record<string, number>;
  bankroll: number;
  kellyMult: number;
  groups: { id: string; name: string }[];
}

function Slip(p: SlipProps) {
  const { legs, teams, pack } = p;
  const [open, setOpen] = useState(false);
  const [ticketText, setTicketText] = useState("");
  const [stakeText, setStakeText] = useState("");
  const [groupId, setGroupId] = useState(p.groups[0]?.id ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const single = legs.length === 1;
  const priced = useMemo(() => {
    if (!pack || legs.length === 0) return null;
    try {
      const hints: MarketHint[] = legs.map((l) => {
        const pick = matchPick(p.picks, l);
        const own = parseOdds(l.priceText);
        return { slateFair: pick && (own == null || own === pick.price) ? pick.p_fair : null, price: own };
      });
      return { ok: true as const, v: priceParlay(pack, legs, hints, p.weights) };
    } catch (e) {
      return { ok: false as const, error: (e as Error).message };
    }
  }, [pack, legs, p.picks, p.weights]);

  const ticketPrice = single ? parseOdds(legs[0].priceText) : parseOdds(ticketText);
  const v = priced?.ok ? priced.v : null;
  const fair = v ? fairAmerican(v.pHit, v.pPush) : NaN;
  const dec = ticketPrice != null ? americanToDecimal(ticketPrice) : NaN;
  const ev = v && Number.isFinite(dec) ? expectedValue(v.pHit, dec, v.pPush) : null;
  const frac = v && Number.isFinite(dec) ? stakeFraction(v.pHit, dec, v.pPush, p.kellyMult, legs.length > 1) : 0;
  const suggested = Math.floor(frac * p.bankroll);
  const blended = v?.legs.some((l) => l.marketSource);

  function submit() {
    setMsg(null);
    const stake = Number(stakeText.replace(/[$,\s]/g, ""));
    if (ticketPrice == null) return setMsg({ ok: false, text: "Enter the price your book is giving you first." });
    if (!(stake > 0)) return setMsg({ ok: false, text: "Enter how much you're staking." });
    const description = `${teams.away} at ${teams.home}: ${legs.map((l) => legLabel(l, teams)).join(" + ")}`;
    startTransition(async () => {
      const res = await logBet({
        slate_date: p.date,
        legs: legs.map(({ priceText, pickId, ...l }) => ({ ...l, price: parseOdds(priceText) })),
        price: Math.round(ticketPrice),
        stake,
        group_id: groupId || null,
        p_fair: v?.pHit ?? null,
        pick_id: single ? legs[0].pickId : null,
        description,
      });
      setMsg(res.ok ? { ok: true, text: res.message ?? "Logged." } : { ok: false, text: res.error });
      if (res.ok) {
        setStakeText("");
      }
    });
  }

  const summary =
    legs.length === 0
      ? "Slip is empty"
      : `Slip: ${legs.length} ${legs.length === 1 ? "leg" : "legs"}${Number.isFinite(fair) ? `, fair ${american(fair)}` : ""}`;

  return (
    <aside className={`slip${open ? "" : " collapsed"}`} aria-label="Bet slip">
      <button type="button" className="slip-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span>{summary}</span>
        <span aria-hidden="true">{open ? "Close" : "Open"}</span>
      </button>
      <div className="slip-head">
        <h2>Slip</h2>
        {legs.length > 0 && (
          <button type="button" className="remove" onClick={() => p.setLegs(() => [])}>
            Clear
          </button>
        )}
      </div>
      <div className="slip-body">
        {legs.length === 0 ? (
          <p className="note" style={{ paddingTop: 12 }}>
            Add game lines or player props. Every leg is read off the same 4,000 simulated games, so legs that tend to
            land together are priced together.
          </p>
        ) : (
          <ul className="slip-legs">
            {legs.map((l, i) => (
              <li className="slip-leg" key={`${thingKey(l)}`}>
                <span className="what">{legLabel(l, teams)}</span>
                <button type="button" className="remove" onClick={() => p.setLegs((cur) => cur.filter((_, j) => j !== i))}>
                  Remove
                </button>
                <span className="meta">
                  {l.line != null && (
                    <span className="stepper" role="group" aria-label="Line">
                      <button type="button" aria-label="Lower the line" onClick={() => p.update(i, { line: (l.line ?? 0) - (l.market === "player" ? 1 : 0.5) })}>
                        −
                      </button>
                      <output>{l.market === "spread" ? fmtLine(l.line, true) : fmtLine(l.line)}</output>
                      <button type="button" aria-label="Raise the line" onClick={() => p.update(i, { line: (l.line ?? 0) + (l.market === "player" ? 1 : 0.5) })}>
                        +
                      </button>
                    </span>
                  )}
                  <button type="button" className="chip" onClick={() => p.update(i, flip(l))}>
                    {flipLabel(l, teams)}
                  </button>
                  {legs.length > 1 && (
                    <label>
                      <span className="visually-hidden">Book price for this leg</span>
                      <input
                        className="mini-odds"
                        inputMode="text"
                        placeholder="leg odds"
                        value={l.priceText}
                        onChange={(e) => p.update(i, { priceText: e.target.value })}
                      />
                    </label>
                  )}
                  {v?.legs[i] && (
                    <span>
                      {pct(v.legs[i].pFair, 1)}
                      {v.legs[i].marketSource && Math.abs(v.legs[i].pFair - v.legs[i].pWin) >= 0.02 && (
                        <span className="hint"> (model {pct(v.legs[i].pWin, 1)})</span>
                      )}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}

        {legs.length > 0 && (
          <div className="board price-panel" aria-live="polite">
            {p.packError ? (
              <span className="k">{p.packError}</span>
            ) : !pack ? (
              <span className="k">Loading simulated games…</span>
            ) : priced && !priced.ok ? (
              <span className="k">{priced.error}</span>
            ) : v ? (
              <>
                <div className="big">
                  <span className="k">
                    Fair price
                    <br />
                    hits {pct(v.pHit, 1)}
                  </span>
                  <Led>{american(fair)}</Led>
                </div>
                {legs.length > 1 && (
                  <>
                    <div className="line">
                      <span>If the legs were unrelated</span>
                      <b>{pct(blended ? v.pIndependentFair : v.pIndependent, 1)}</b>
                    </div>
                    <div className="line">
                      <span>Correlation in the simulation</span>
                      <b>×{Number.isFinite(v.lift) ? v.lift.toFixed(2) : "n/a"}</b>
                    </div>
                  </>
                )}
                {blended && (
                  <div className="line">
                    <span>Model alone, no market</span>
                    <b>{pct(v.pJointModel, 1)}</b>
                  </div>
                )}
                {v.pPush > 0.005 && (
                  <div className="line">
                    <span>Push or void</span>
                    <b>{pct(v.pPush, 1)}</b>
                  </div>
                )}
              </>
            ) : null}
          </div>
        )}

        {legs.length > 0 && v && (
          <div className="ev-box">
            <label className="field">
              {single ? "Your book's price" : "Your book's parlay price"}
              <input
                inputMode="text"
                placeholder={single ? "-110" : "+250"}
                value={single ? legs[0].priceText : ticketText}
                onChange={(e) => (single ? p.update(0, { priceText: e.target.value }) : setTicketText(e.target.value))}
              />
            </label>
            {ev != null && (
              <div className="ev-out">
                <span>
                  EV <span className={ev > 0 ? "pos" : "neg"}>{signedPct(ev)}</span>
                </span>
                <span>
                  {ev > 0
                    ? suggested >= 1
                      ? `Kelly says ${money(suggested)} (${pct(frac, 1)} of ${money(p.bankroll)})`
                      : "Edge too thin to stake at your bankroll"
                    : `Needs ${american(fair)} or better`}
                </span>
              </div>
            )}
            <div style={{ display: "grid", gridTemplateColumns: p.groups.length > 1 ? "1fr 1fr" : "1fr", gap: 10 }}>
              <label className="field">
                Stake ($)
                <input inputMode="decimal" placeholder={suggested >= 1 ? String(suggested) : "10"} value={stakeText} onChange={(e) => setStakeText(e.target.value)} />
              </label>
              {p.groups.length > 1 && (
                <label className="field">
                  Share with
                  <select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
                    {p.groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                    <option value="">Just me</option>
                  </select>
                </label>
              )}
            </div>
            <button type="button" className="btn" disabled={pending} onClick={submit}>
              {pending ? "Logging…" : "Log this bet"}
            </button>
            {msg && <p className={msg.ok ? "ok" : "error"}>{msg.text}</p>}
          </div>
        )}
      </div>
    </aside>
  );
}

function flip(l: Leg): Partial<SlipLeg> {
  switch (l.market) {
    case "spread":
      return { selection: l.selection === "home" ? "away" : "home", line: -(l.line ?? 0) };
    case "moneyline":
      return { selection: l.selection === "home" ? "away" : "home" };
    case "team_total": {
      const [side, ou] = l.selection.split("_");
      return { selection: `${side}_${ou === "over" ? "under" : "over"}` };
    }
    default:
      return { selection: l.selection === "over" ? "under" : "over" };
  }
}

function flipLabel(l: Leg, teams: { home: string; away: string }): string {
  if (l.market === "spread" || l.market === "moneyline") return `Switch to ${l.selection === "home" ? teams.away : teams.home}`;
  const under = l.market === "team_total" ? l.selection.endsWith("over") : l.selection === "over";
  return under ? "Switch to under" : "Switch to over";
}
