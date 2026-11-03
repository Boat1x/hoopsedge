"use client";
import { useEffect, useMemo, useRef } from "react";
import { MAX_LEGS, useMaybeSlip } from "./SlipProvider";
import { PlayerAnalysis } from "./PlayerAnalysis";
import { matchPick, thingKey, type SlipLeg } from "@/lib/slip";
import type { Game, InjuryNote, Pick, Projection } from "@/lib/types";
import type { Leg } from "@/lib/legs";
import styles from "./Analysis.module.css";

export default function Workbench({ date, game, projections, picks, initial, run, snapshot, notes }: {
  date: string; game: Game; projections: Projection[]; picks: Pick[]; initial: SlipLeg[]; run: string | null; snapshot: string | null; notes: InjuryNote[];
}) {
  const teams = useMemo(() => ({ home: game.home_abbr, away: game.away_abbr }), [game.home_abbr, game.away_abbr]);
  const slip = useMaybeSlip();
  const live = !!slip && slip.date === date && slip.packRun === run && (slip.quoteSnapshotId ?? slip.pricesAt) === snapshot;
  const invalidated = !!slip?.invalidated?.[game.game_id];
  const closed = !live || invalidated || slip.started(game.game_id);
  const seeded = useRef(false);
  useEffect(() => {
    if (!live || closed || seeded.current || !initial.length) return;
    seeded.current = true;
    for (const leg of initial) if (!slip.has(leg)) slip.toggle(leg, teams, matchPick(picks, leg));
    slip.setOpen(true);
  }, [live, closed, initial, picks, slip, teams]);
  const candidate = (leg: Leg): boolean => {
    if (closed || !slip) return false;
    if (slip.has(leg)) return true;
    if (!slip.legs.some(l => thingKey(l) === thingKey(leg)) && slip.legs.length >= MAX_LEGS) return false;
    slip.toggle(leg, teams, null);
    return true;
  };
  return <div className={styles.workbench}>
    {!live && <p className={styles.notice}>This analysis belongs to a different slate or run. Reload the current slate before adding a candidate.</p>}
    {invalidated ? <p className={styles.notice}>Material inputs changed or could not be verified. Recorded analysis remains visible. Recomputed predictions are required for current analysis.</p> : live && closed && <p className={styles.notice}>Pregame pricing closed two minutes before tip. Recorded model analysis remains visible; current EV and new slip selections are unavailable.</p>}
    <PlayerAnalysis game={game} projections={projections} picks={picks} notes={notes} run={run}
      now={slip?.now ?? 0} disabled={closed} onCandidate={candidate}
      onQuote={p => slip?.addQuote(p, teams) ?? false} selected={slip?.legs ?? []}/>
    <details className={styles.gameMarkets}><summary>Explore game totals and moneylines</summary>
      <p className={styles.muted}>These actions add research candidates, without attaching an executable price. They do not combine bookmaker prices.</p>
      <div className={styles.tabs}>
        {(["away", "home"] as const).map(side => <button className="add" key={side} disabled={closed} onClick={() => candidate({ game_id: game.game_id, market: "moneyline", selection: side, line: null })}>{teams[side]} to win</button>)}
        {game.book_total != null && (["over", "under"] as const).map(side => <button className="add" key={side} disabled={closed} onClick={() => candidate({ game_id: game.game_id, market: "total", selection: side, line: game.book_total })}>{side} {game.book_total} total · recorded line</button>)}
      </div>
    </details>
  </div>;
}
