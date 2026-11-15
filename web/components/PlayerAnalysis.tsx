"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { finite } from "@/lib/analysis";
import { STATS } from "@/lib/legs";
import type { Leg } from "@/lib/legs";
import type { SlipLeg } from "@/lib/slip";
import type { Game, InjuryNote, Pick, Projection } from "@/lib/types";
import { PlayerMarketCard } from "./PlayerMarketCard";
import styles from "./Analysis.module.css";

/** The columns every player row shows; a selected prop outside this set gets its own column. */
const CORE = ["pts", "reb", "ast", "fg3m", "pra"];
const PREVIEW = 12;

/**
 * Two parts that work together: a projection table to scan every player at
 * once, and the selected player's lines in detail. Picking a row (or a stat)
 * changes what the detail panel shows; nothing is hidden behind extra pages.
 */
export function PlayerAnalysis({ game, projections, picks, notes, now, run, disabled, onCandidate, onQuote, selected }: {
  game: Game; projections: Projection[]; picks: Pick[]; notes: InjuryNote[]; now: number; run: string | null; disabled: boolean;
  onCandidate: (leg: Leg) => boolean; onQuote: (pick: Pick) => boolean; selected: SlipLeg[];
}) {
  const [search, setSearch] = useState("");
  const [team, setTeam] = useState("");
  const [selectedStat, setStat] = useState("pts");
  const [chosen, setChosen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const detailRef = useRef<HTMLDivElement>(null);
  const wantScroll = useRef(false);
  const supported = STATS.filter(s => projections.some(p => finite(p.proj[s.key]?.[0])));
  const stat = supported.some(s => s.key === selectedStat) ? selectedStat : supported[0]?.key ?? selectedStat;
  const columns = (CORE.includes(stat) ? CORE : [...CORE, stat]).filter(k => supported.some(s => s.key === k));
  const rows = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return projections.filter(p => finite(p.proj[stat]?.[0]) && (!team || p.team === team))
      .filter(p => words.every(w => `${p.player} ${p.team} ${p.team === game.home_abbr ? game.home_name : game.away_name}`.toLowerCase().includes(w)))
      .sort((a, b) => (b.minutes ?? 0) - (a.minutes ?? 0) || a.player.localeCompare(b.player));
  }, [projections, stat, team, search, game]);
  const filtering = search.trim() !== "" || team !== "";
  const visible = all || filtering ? rows : rows.slice(0, PREVIEW);
  const player = rows.find(p => p.athlete_id === chosen) ?? rows[0];
  const currentRows = useMemo(() => picks.filter(p => p.source_run === run), [picks, run]);
  const outIds = new Set(notes.filter(n => n.action === "excluded").map(n => n.athlete_id));

  useEffect(() => {
    if (!wantScroll.current || !detailRef.current) return;
    wantScroll.current = false;
    // only on narrow screens, where the detail sits below the table
    if (window.matchMedia("(max-width: 1023px)").matches) {
      const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      detailRef.current.scrollIntoView({ block: "start", behavior: smooth ? "smooth" : "auto" });
    }
  }, [player, chosen]);

  if (!supported.length) return <section className={styles.workbench}><h2>Player projections unavailable</h2><p className={styles.muted}>No player projections have been published for this game. Reported team statistics and any recorded game estimates remain available above.</p></section>;

  return <section className={styles.workbench} aria-labelledby="player-analysis-heading">
    <div className={styles.intro}><span className={styles.eyebrow}>Players</span><h2 id="player-analysis-heading">Player & prop analysis</h2>
      <p className={styles.muted}>Projected averages from the model&rsquo;s simulations. Pick a player to see their lines, the model&rsquo;s chance of the over or under, and the book&rsquo;s price.</p></div>
    <div className={styles.filters}>
      <label>Search player or team<input type="search" placeholder="Player, team or abbreviation" value={search} onChange={e => setSearch(e.target.value)}/></label>
      <label>Team<select aria-label="Team" value={team} onChange={e => setTeam(e.target.value)}><option value="">Both teams</option><option value={game.away_abbr}>{game.away_name ?? game.away_abbr}</option><option value={game.home_abbr}>{game.home_name ?? game.home_abbr}</option></select></label>
    </div>
    <div className={styles.tabs} role="group" aria-label="Prop statistic">{supported.map(s => <button key={s.key} type="button" className="chip" aria-pressed={stat === s.key} onClick={() => setStat(s.key)}>{s.name}</button>)}</div>
    <p className="visually-hidden" role="status">{rows.length} {rows.length === 1 ? "player" : "players"} · ordered by projected minutes · model analysis, not validated recommendations</p>
    {rows.length === 0 ? <p className={styles.notice}>No published player projections match these filters. Try another player, team or supported statistic.</p> :
    <div className={styles.playerLayout}>
      <div className={styles.ptableWrap}>
        <table className={styles.ptable}>
          <caption className="visually-hidden">Projected averages by player. Select a player to see their lines.</caption>
          <thead><tr>
            <th scope="col">Player</th>
            <th scope="col" className={styles.n}>Min</th>
            {columns.map(k => <th scope="col" key={k} className={`${styles.n}${k === stat ? ` ${styles.on}` : ""}`}>{STATS.find(s => s.key === k)?.short}</th>)}
          </tr></thead>
          <tbody>{visible.map(p => {
            const on = p.athlete_id === player?.athlete_id;
            return <tr key={p.athlete_id} className={on ? styles.rowOn : undefined}>
              <th scope="row">
                <button type="button" className={styles.pbtn} aria-pressed={on} onClick={() => { if (chosen === p.athlete_id && window.matchMedia("(max-width: 1023px)").matches) detailRef.current?.scrollIntoView({ block: "start", behavior: "auto" }); else { wantScroll.current = true; setChosen(p.athlete_id); } }}>
                  <span className={styles.pname}>{p.player}</span>
                  <span className={styles.pteam}>{p.team}{outIds.has(p.athlete_id) ? " · out" : p.status_note ? ` · ${p.status_note}` : ""}</span>
                </button>
              </th>
              <td className={styles.n}>{finite(p.minutes) ? p.minutes.toFixed(0) : "—"}</td>
              {columns.map(k => { const v = p.proj[k]?.[0]; return <td key={k} className={`${styles.n}${k === stat ? ` ${styles.on}` : ""}`}>{finite(v) ? v.toFixed(1) : "—"}</td>; })}
            </tr>;
          })}</tbody>
        </table>
        {!filtering && rows.length > PREVIEW && <button type="button" className={styles.secondary} onClick={() => setAll(v => !v)}>{all ? "Show fewer players" : `Show all ${rows.length} players`}</button>}
      </div>
      <div ref={detailRef} className={styles.playerDetail}>
        {player && <PlayerMarketCard key={`${player.athlete_id}-${stat}`} player={player} stat={stat} picks={currentRows}
          note={notes.find(n => n.athlete_id === player.athlete_id)} now={now} run={run} disabled={disabled} onCandidate={onCandidate} onQuote={onQuote} selected={selected}/>}
      </div>
    </div>}
  </section>;
}
