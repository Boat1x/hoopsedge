"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { useMaybeSlip } from "@/components/SlipProvider";
import { MarketComparison } from "@/components/MarketComparison";
import { american, line as fmtLine, pct, signedPct } from "@/lib/format";
import { STATS, statShort, type Leg } from "@/lib/legs";
import type { SimPack } from "@/lib/simpack";
import { matchPick, type SlipLeg } from "@/lib/slip";
import type { Pick, Projection } from "@/lib/types";
import { freshQuote } from "@/lib/market";

export interface WorkbenchGame {
  game_id: string;
  home_abbr: string;
  away_abbr: string;
  book: string | null;
  book_total: number | null;
  proj_home: number | null;
  proj_away: number | null;
}

interface Props {
  date: string;
  game: WorkbenchGame;
  projections: Projection[];
  picks: Pick[];
  minEdge: number;
  initial: SlipLeg[];
}

export default function Workbench(props: Props) {
  const { date, game, projections, picks, minEdge } = props;
  const teams = useMemo(() => ({ home: game.home_abbr, away: game.away_abbr }), [game.home_abbr, game.away_abbr]);
  const slip = useMaybeSlip();
  const live = slip != null && slip.date === date;
  const tipped = live && slip.started(game.game_id);
  const invalidated = !!slip?.invalidated?.[game.game_id];
  const seeded = useRef(false);

  // "Open" on the picks page lands here with that pick: put it in the slip once
  useEffect(() => {
    if (!live || tipped || seeded.current || props.initial.length === 0) return;
    seeded.current = true;
    for (const l of props.initial) if (!slip.has(l)) slip.toggle(l, teams, matchPick(picks, l));
    slip.setOpen(true);
  }, [live, tipped, slip, props.initial, picks, teams]);

  const add = (leg: Leg) => slip?.toggle(leg, teams, matchPick(picks, leg));
  const inSlip = (leg: Leg) => (live ? slip.has(leg) : false);

  return (
    <div className="workbench">
      {invalidated && <p className="analysis-banner">Material model inputs changed or could not be verified. This game needs recomputation before estimates can be used.</p>}
      {!live && (
        <p className="note">This is an earlier slate, so its lines can&rsquo;t go in today&rsquo;s slip.</p>
      )}
      {tipped && (
        <p className="note">
          This game has started or tips off within two minutes. Pricing closes two minutes before tip, so its lines
          can&rsquo;t go in the slip and its edges are hidden.
        </p>
      )}
      {!invalidated && <><QuickLines game={game} onAdd={add} inSlip={inSlip} disabled={!live || tipped} />
      <MarketComparison picks={picks} now={slip?.now ?? 0} disabled={!live || tipped}
        projections={projections} selected={slip?.legs}
        onAdd={(p) => slip?.addQuote(p, teams) ?? false} />
      <PropsTable
        projections={projections}
        picks={picks}
        minEdge={minEdge}
        pack={slip?.packs.get(game.game_id) ?? null}
        onAdd={add}
        inSlip={inSlip}
        disabled={!live || tipped}
        tipped={tipped || !live}
        gameId={game.game_id}
        now={slip?.now ?? 0}
      />
      </>}
    </div>
  );
}

// ------------------------------------------------------------------ game lines

function QuickLines({
  game,
  onAdd,
  inSlip,
  disabled,
}: {
  game: WorkbenchGame;
  onAdd: (l: Leg) => void;
  inSlip: (l: Leg) => boolean;
  disabled: boolean;
}) {
  const g = game.game_id;
  const rows: { label: string; legs: { text: string; leg: Leg }[] }[] = [];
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
        The total starts at {game.book ?? "the book"}&rsquo;s number; team totals start at the model&rsquo;s
        projection. Adjust any line in the slip.
      </p>
      {rows.map((r) => (
        <div className="row" key={r.label}>
          <span>{r.label}</span>
          {r.legs.map(({ text, leg }) => (
            <button key={text} type="button" className="add" aria-pressed={inSlip(leg)} disabled={disabled} onClick={() => onAdd(leg)}>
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
    if (!e.over && !e.under) continue;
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
  disabled,
  tipped,
  gameId,
  now,
}: {
  projections: Projection[];
  picks: Pick[];
  minEdge: number;
  pack: SimPack | null;
  onAdd: (l: Leg) => void;
  inSlip: (l: Leg) => boolean;
  disabled: boolean;
  /** the game has started: its pregame edges no longer mean anything, so none are shown */
  tipped: boolean;
  gameId: string;
  now: number;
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
    .sort((a, b) => (byEdge && !tipped ? edgeOf(b) - edgeOf(a) : 0) || (b.minutes ?? 0) - (a.minutes ?? 0));
  const hidden = projections.filter((p) => (p.minutes ?? 0) < 10 && !lines.has(`${p.athlete_id}:${stat}`)).length;
  const posted = projections.filter((p) => lines.has(`${p.athlete_id}:${stat}`)).length;
  const bookName = books.length === 1 ? books[0] : "the book";

  return (
    <section aria-labelledby="pp-h" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12 }}>
      <h2 id="pp-h">Player lines</h2>
      <p className="note">
        {posted > 0 ? (
          <>
            Lines use available sportsbook quotes; each side can come from a different venue. Compare sportsbooks above for exact prices and timestamps. Unquoted lines are model estimates. Edge is estimated return, not a recommendation.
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
      {posted > 0 && !tipped && (
        <div className="chip-row" role="group" aria-label="Order">
          <button type="button" className="chip" aria-pressed={!byEdge} onClick={() => setByEdge(false)}>
            Most minutes first
          </button>
          <button type="button" className="chip" aria-pressed={byEdge} onClick={() => setByEdge(true)}>
            Snapshot EV first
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
              const side = b && !tipped ? bestSide(b) : undefined;
              const edge = side && freshQuote(side.quoted_at, now) ? side.ev : null;
              const strong = side?.is_pick === true;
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
                          disabled={disabled}
                          aria-label={`${p.player} over ${at} ${statShort(stat)}`}
                          onClick={() => onAdd(leg("over"))}
                        >
                          Over
                        </button>
                        <button
                          type="button"
                          className="add"
                          aria-pressed={inSlip(leg("under"))}
                          disabled={disabled}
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
