"use client";
import { useMemo, useState } from "react";
import { finite } from "@/lib/analysis";
import { STATS } from "@/lib/legs";
import type { Leg } from "@/lib/legs";
import type { SlipLeg } from "@/lib/slip";
import type { Game, InjuryNote, Pick, Projection } from "@/lib/types";
import { PlayerMarketCard } from "./PlayerMarketCard";
import styles from "./Analysis.module.css";

export function PlayerAnalysis({ game, projections, picks, notes, now, run, disabled, onCandidate, onQuote, selected }: {
  game: Game; projections: Projection[]; picks: Pick[]; notes: InjuryNote[]; now: number; run: string | null; disabled: boolean;
  onCandidate: (leg: Leg) => boolean; onQuote: (pick: Pick) => boolean; selected: SlipLeg[];
}) {
  const [search, setSearch] = useState("");
  const [team, setTeam] = useState("");
  const [stat, setStat] = useState("pts");
  const supported = STATS.filter(s => projections.some(p => finite(p.proj[s.key]?.[0])));
  const rows = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return projections.filter(p => finite(p.proj[stat]?.[0]) && (!team || p.team === team))
      .filter(p => words.every(w => `${p.player} ${p.team} ${p.team === game.home_abbr ? game.home_name : game.away_name}`.toLowerCase().includes(w)))
      .sort((a, b) => (b.minutes ?? 0) - (a.minutes ?? 0) || a.player.localeCompare(b.player));
  }, [projections, stat, team, search, game]);
  const currentRows = useMemo(() => picks.filter(p => p.source_run === run), [picks, run]);
  return <section className={styles.workbench} aria-labelledby="player-analysis-heading">
    <div className={styles.intro}><span className={styles.eyebrow}>Research workbench</span><h2 id="player-analysis-heading">Player & prop analysis</h2>
      <p className={styles.muted}>A projected average is the simulated mean. A fair line is the half-point threshold nearest a 50/50 split. A bookmaker line is the exact quoted threshold. They answer different questions.</p></div>
    <div className={styles.filters}>
      <label>Search player or team<input type="search" placeholder="Player, team or abbreviation" value={search} onChange={e => setSearch(e.target.value)}/></label>
      <label>Team<select aria-label="Team" value={team} onChange={e => setTeam(e.target.value)}><option value="">Both teams</option><option value={game.away_abbr}>{game.away_name ?? game.away_abbr}</option><option value={game.home_abbr}>{game.home_name ?? game.home_abbr}</option></select></label>
    </div>
    <div className={styles.tabs} role="group" aria-label="Prop statistic">{supported.map(s => <button key={s.key} type="button" className="chip" aria-pressed={stat === s.key} onClick={() => setStat(s.key)}>{s.name}</button>)}</div>
    <p className={styles.muted} role="status">{rows.length} {rows.length === 1 ? "player" : "players"} · ordered by projected minutes · model analysis, not validated recommendations</p>
    <div className={styles.players}>{rows.map(player => <PlayerMarketCard key={`${player.athlete_id}-${stat}`} player={player} stat={stat} picks={currentRows}
      note={notes.find(n => n.athlete_id === player.athlete_id)} now={now} run={run} disabled={disabled} onCandidate={onCandidate} onQuote={onQuote} selected={selected}/>)}</div>
    {!rows.length && <p className={styles.notice}>No published player projections match these filters. Try another player, team or supported statistic.</p>}
  </section>;
}
