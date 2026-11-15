"use client";
import { useMemo, useState } from "react";
import { calculateNhlScenario } from "@/lib/nhl/scenarios";
import type { NhlGame, NhlProjection } from "@/lib/nhl/types";
import styles from "./NhlBoard.module.css";

export function NhlScenarios({ game, projection }: { game: NhlGame; projection: NhlProjection }) {
  const [homeGoalieId, setHome] = useState("");
  const [awayGoalieId, setAway] = useState("");
  const [playerId, setPlayer] = useState("");
  const [minutes, setMinutes] = useState("");
  const result = useMemo(() => {
    try {
      if (playerId && !minutes.trim()) throw new RangeError("Enter ice time to calculate this scenario.");
      return { value: calculateNhlScenario(game, projection, { homeGoalieId: homeGoalieId || undefined,
        awayGoalieId: awayGoalieId || undefined, minutes: playerId ? { [playerId]: Number(minutes) } : {} }), error: null };
    } catch (error) { return { value: null, error: (error as Error).message }; }
  }, [game, projection, homeGoalieId, awayGoalieId, playerId, minutes]);
  const changed = !!(homeGoalieId || awayGoalieId || playerId);
  const player = result.value?.players.find(p => p.playerId === playerId);
  const skaters = projection.players.filter(player => player.kind === "skater");
  return <>
    <h3>Scenario lab</h3>
    <p className={styles.notice}>Experimental sensitivity only. These choices do not establish who will play. The published baseline remains unchanged. Goalie changes affect game scoring only; ice-time changes affect the selected player's marginals only.</p>
    <div className={styles.filters}>{(["away", "home"] as const).map(side => projection.players.some(player => player.kind === "goalie" && player.teamId === game[side].id && player.goalie) ? <label key={side} className={styles.field}>{game[side].abbrev} starting goalie
      <select value={side === "home" ? homeGoalieId : awayGoalieId} onChange={e => (side === "home" ? setHome : setAway)(e.target.value)}>
        <option value="">Baseline team history</option>
        {projection.players.filter(p => p.kind === "goalie" && p.teamId === game[side].id && p.goalie).map(p => <option key={p.playerId} value={p.playerId}>{p.name} · unconfirmed</option>)}
      </select>
    </label> : <p key={side} className={styles.muted}>{game[side].abbrev}: no goalie history is available for a scenario.</p>)}</div>
    <div className={styles.filters}>
      {skaters.length > 0 ? <label className={styles.field}>Skater ice-time scenario<select value={playerId} onChange={e => {
        setPlayer(e.target.value); setMinutes(String(projection.players.find(p => p.playerId === e.target.value)?.expectedToiMinutes ?? ""));
      }}><option value="">No player adjustment</option>{skaters.map(p => <option key={p.playerId} value={p.playerId}>{p.name}</option>)}</select></label> : <p className={styles.muted}>No skater history is available for an ice-time scenario.</p>}
      {playerId && <label className={styles.field}>Expected ice time (minutes)<input type="number" min="0" max="40" step="0.5" value={minutes} onChange={e => setMinutes(e.target.value)} /></label>}
    </div>
    {playerId && <p className={styles.muted}>Zero minutes represents absence. Replacement minutes, teammate roles and team scoring are not recalculated.</p>}
    {result.error && <p role="alert" className={styles.formError}>{result.error}</p>}
    {result.value && <div aria-live="polite">
      <h3>{changed ? "Experimental scenario versus baseline" : "Baseline comparison"}</h3>
      <dl className={styles.facts}>
        <div><dt>{game.home.abbrev} win probability</dt><dd>{(result.value.scores.moneyline.homeWin * 100).toFixed(1)}%</dd><small>Baseline {(projection.moneyline.homeWin * 100).toFixed(1)}%</small></div>
        <div><dt>Expected final total</dt><dd>{result.value.scores.expectedTotal.toFixed(2)}</dd><small>Baseline {projection.expectedTotal.toFixed(2)}</small></div>
        <div><dt>Regulation goals · away / home</dt><dd>{result.value.awayExpectedGoals.toFixed(2)} / {result.value.homeExpectedGoals.toFixed(2)}</dd><small>Baseline {projection.awayExpectedGoals.toFixed(2)} / {projection.homeExpectedGoals.toFixed(2)}</small></div>
      </dl>
      {player && <><h3>{player.name} · {player.expectedToiMinutes.toFixed(1)} minutes</h3><dl className={styles.playerStats}>{player.markets.map(m => <div key={m.stat}><dt>{m.stat.replaceAll("_", " ")}</dt><dd>{m.mean.toFixed(2)}</dd></div>)}</dl></>}
      <ul className={styles.warnings}>{result.value.assumptions.map(a => <li key={a}>{a}</li>)}</ul>
      <p className={styles.muted}>Scenario version: {result.value.version}. These are separate marginal calculations, not joint game paths.</p>
    </div>}
    {changed && <button className={styles.secondaryButton} type="button" onClick={() => { setHome(""); setAway(""); setPlayer(""); setMinutes(""); }}>Reset scenario</button>}
  </>;
}
