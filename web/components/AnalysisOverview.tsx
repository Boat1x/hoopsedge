import Link from "next/link";
import { finite, probability, predictionRun, RECOMMENDATION_STATUS } from "@/lib/analysis";
import type { MaterialCheck } from "@/lib/material";
import { MaterialStatus } from "./MaterialStatus";
import { american, pct, shortDay, tipTime } from "@/lib/format";
import { quoteTime } from "@/lib/market";
import type { Game, InjuryNote, Slate } from "@/lib/types";
import { GameStatus } from "./GameStatus";
import styles from "./Analysis.module.css";

export function ModelRun({ slate }: { slate: Slate }) {
  return <div className={styles.status} aria-label="Model provenance">
    <span>Model run: {quoteTime(predictionRun(slate))}</span>
    <span>Box scores through {slate.data_through ? shortDay(slate.data_through) : "an unavailable cutoff"}</span>
    <span>Model {slate.model_version ? slate.model_version.replace(/^hoopsedge@/, "") : "version unavailable"}</span>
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

/**
 * The slider: the model's estimated win probability for each side, drawn as the
 * same object as the Slide mark. The knob sits at the split; the filled side is
 * the team the model favors.
 */
export function WinSlider({ game }: { game: Game }) {
  if (!probability(game.p_home_win)) {
    return <p className={styles.muted}>Win probability unavailable in this model run.</p>;
  }
  const home = game.p_home_win, away = 1 - home;
  const homeFav = home >= away;
  const split = away * 100;
  const label = `Model estimated win probability: ${game.away_abbr} ${pct(away, 1)}, ${game.home_abbr} ${pct(home, 1)}`;
  return <div className="slider" role="img" aria-label={label}>
    <div className="slider-labels" aria-hidden="true">
      <span>{homeFav ? <>{game.away_abbr} {pct(away, 1)}</> : <><strong>{game.away_abbr} {pct(away, 1)}</strong> est. win</>}</span>
      <span>{homeFav ? <><strong>{game.home_abbr} {pct(home, 1)}</strong> est. win</> : <>{game.home_abbr} {pct(home, 1)}</>}</span>
    </div>
    <div className="slider-track" aria-hidden="true">
      <span className="slider-fill" style={homeFav ? { left: `${split}%`, right: 0 } : { left: 0, right: `${100 - split}%` }} />
      <span className="slider-knob" style={{ left: `${split}%` }} />
    </div>
  </div>;
}

export function ProjectedScore({ game }: { game: Game }) {
  return <div className={styles.score} aria-label="Model projected score">
    <div><span>{game.away_abbr}</span><strong>{finite(game.proj_away) ? game.proj_away.toFixed(1) : "—"}</strong><small>Away</small></div>
    <small>PROJECTED</small>
    <div><span>{game.home_abbr}</span><strong>{finite(game.proj_home) ? game.proj_home.toFixed(1) : "—"}</strong><small>Home</small></div>
  </div>;
}

/** Model numbers in blue, book numbers in ink. Spreads are deliberately not shown. */
export function GameFacts({ game, projected = true }: { game: Game; projected?: boolean }) {
  const hasMl = finite(game.book_away_ml) && finite(game.book_home_ml);
  return <div className={styles.factsWrap}>
    <dl className={styles.facts}>
      {projected && <div><dt>Projected</dt><dd className={styles.model}>{finite(game.proj_away) && finite(game.proj_home) ? `${game.proj_away.toFixed(1)}–${game.proj_home.toFixed(1)}` : "Unavailable"}</dd></div>}
      <div><dt>Total</dt>
        <dd><span className={styles.model}>{finite(game.proj_total) ? game.proj_total.toFixed(1) : "—"}</span>
          {finite(game.book_total) && <><span className={styles.sep}> / </span>{game.book_total.toFixed(1)}</>}</dd></div>
      <div><dt>Moneyline</dt>
        <dd>{hasMl ? <>{american(game.book_away_ml)}<span className={styles.sep}> / </span>{american(game.book_home_ml)}</> : <span className={styles.sep}>No market</span>}</dd></div>
    </dl>
    <p className={styles.legend}><span className={styles.model}>Model</span> · {game.book ? `${game.book} at model run` : "No book price recorded"}</p>
  </div>;
}

export function GameCard({ game, notes, now, material }: { game: Game; notes: InjuryNote[]; now: number; material?: MaterialCheck }) {
  const out = notes.filter(n => n.action === "excluded").length;
  return <article className={styles.gameCard} aria-label={`${game.away_abbr} at ${game.home_abbr}`}>
    <div className={styles.cardTop}>
      <h2>{game.away_abbr} <span className={styles.at}>at</span> {game.home_abbr}</h2>
      <div className={styles.cardMeta}><time dateTime={game.start_utc ?? undefined}>{tipTime(game.start_utc)} ET</time><GameStatus start={game.start_utc} now={now}/></div>
    </div>
    <WinSlider game={game}/>
    <GameFacts game={game}/>
    <MaterialStatus check={material} serverNow={now} compact/>
    <div className={styles.cardActions}>
      <span className={styles.cardFlags}>{notes.length === 0 ? "No availability flags recorded" : `${out > 0 ? `${out} out · ` : ""}${notes.length} availability ${notes.length === 1 ? "note" : "notes"}`}</span>
      <Link className={styles.view} href={`/game/${game.game_id}?d=${game.slate_date}`}>View analysis <span aria-hidden="true">→</span><span className="visually-hidden">: {game.away_abbr} at {game.home_abbr}</span></Link>
    </div>
  </article>;
}

/** Kept short on purpose: the full validation note lives on the picks page. */
export function RecommendationStatus() { return <p className={styles.notice}><strong>{RECOMMENDATION_STATUS}.</strong> Research candidates and model estimates remain available.</p>; }

