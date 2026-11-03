import Link from "next/link";
import { finite, gameTakeaway, probability, predictionRun, RECOMMENDATION_STATUS } from "@/lib/analysis";
import type { MaterialCheck } from "@/lib/material";
import { MaterialStatus } from "./MaterialStatus";
import { pct, shortDay, tipTime } from "@/lib/format";
import { quoteTime } from "@/lib/market";
import type { Game, InjuryNote, Slate } from "@/lib/types";
import { GameStatus } from "./GameStatus";
import styles from "./Analysis.module.css";

export function ModelRun({ slate }: { slate: Slate }) {
  return <div className={styles.status} aria-label="Model provenance">
    <span>Model run: {quoteTime(predictionRun(slate))}</span>
    <span>Box scores through {slate.data_through ? shortDay(slate.data_through) : "an unavailable cutoff"}</span>
    <span>Version {slate.model_version || "unavailable"}</span>
    {(slate.meta?.data_stale_days ?? 0) > 1 && <strong>Historical inputs {slate.meta.data_stale_days} days old</strong>}
  </div>;
}

export function Availability({ notes, compact = false }: { notes: InjuryNote[]; compact?: boolean }) {
  const shown = compact ? notes.slice(0, 2) : notes;
  return <div>
    <ul className={styles.availability}>{shown.map((n, i) => <li key={`${n.athlete_id}-${i}`}>
      <strong>{n.name}</strong> · {n.status}. {n.action === "excluded" ? "Excluded from this simulation." : "Included with availability uncertainty."}
      {!compact && n.comment && <p className={styles.muted}>Recorded source note: {n.comment}</p>}
    </li>)}</ul>
    <p className={styles.muted}>{notes.length === 0 ? "No availability flags recorded in this run. " : ""}
      {compact && notes.length > 2 ? `${notes.length - 2} more availability notes in game analysis. ` : ""}
      Confirmed lineups are not published with these inputs.</p>
  </div>;
}

export function ProjectedScore({ game }: { game: Game }) {
  return <div className={styles.score} aria-label="Model projected score">
    <div><span>{game.away_abbr}</span><strong>{finite(game.proj_away) ? game.proj_away.toFixed(1) : "—"}</strong><small>Away</small></div>
    <small>PROJECTED</small>
    <div><span>{game.home_abbr}</span><strong>{finite(game.proj_home) ? game.proj_home.toFixed(1) : "—"}</strong><small>Home</small></div>
  </div>;
}

export function GameFacts({ game }: { game: Game }) {
  return <dl className={styles.facts}>
    <div><dt>Projected total</dt><dd>{finite(game.proj_total) ? game.proj_total.toFixed(1) : "Unavailable"}</dd></div>
    <div><dt>{game.away_abbr} estimated win</dt><dd>{probability(game.p_home_win) ? pct(1 - game.p_home_win, 1) : "Unavailable"}</dd></div>
    <div><dt>{game.home_abbr} estimated win</dt><dd>{probability(game.p_home_win) ? pct(game.p_home_win, 1) : "Unavailable"}</dd></div>
  </dl>;
}

export function GameCard({ game, notes, now, material }: { game: Game; notes: InjuryNote[]; now: number; material?: MaterialCheck }) {
  return <article className={styles.gameCard}>
    <div className={styles.cardTop}><h2>{game.away_abbr} at {game.home_abbr}</h2><span className={styles.tag}>Model analysis</span></div>
    <div className={styles.status}><time dateTime={game.start_utc ?? undefined}>{tipTime(game.start_utc)} ET</time><GameStatus start={game.start_utc} now={now}/></div>
    <ProjectedScore game={game}/><GameFacts game={game}/>
    <p className={styles.takeaway}>{gameTakeaway(game)}</p>
    <Availability notes={notes} compact/>
    <MaterialStatus check={material} serverNow={now} compact/>
    <Link className={styles.view} href={`/game/${game.game_id}?d=${game.slate_date}`}>View analysis <span aria-hidden="true">→</span><span className="visually-hidden">: {game.away_abbr} at {game.home_abbr}</span></Link>
  </article>;
}

export function RecommendationStatus() { return <p className={styles.notice}>{RECOMMENDATION_STATUS}. Research candidates and model estimates remain available.</p>; }
