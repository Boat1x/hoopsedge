import Link from "next/link";
import { finite, probability, predictionRun, RECOMMENDATION_STATUS } from "@/lib/analysis";
import type { MaterialCheck } from "@/lib/material";
import { MaterialStatus } from "./MaterialStatus";
import { american, pct, shortDay, tipTime } from "@/lib/format";
import { quoteTime } from "@/lib/market";
import type { Game, InjuryNote, Slate } from "@/lib/types";
import { GameStatus } from "./GameStatus";
import styles from "./Analysis.module.css";

const version = (v: string | null | undefined) => (v ? v.replace(/^hoopsedge@/, "") : "unavailable");

export function ModelRun({ slate }: { slate: Slate }) {
  return <div className={styles.status} aria-label="Model provenance">
    <span>Model run: {quoteTime(predictionRun(slate))}</span>
    <span>Box scores through {slate.data_through ? shortDay(slate.data_through) : "an unavailable cutoff"}</span>
    <span>Model {version(slate.model_version)}</span>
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
 * The game at a glance, read like a box score: one row per team with the
 * model's projected points and win chance, then the book's moneyline. The
 * team the model favors is emphasized. Spreads are deliberately not shown.
 */
export function Scoreboard({ game, large = false }: { game: Game; large?: boolean }) {
  const p = probability(game.p_home_win) ? game.p_home_win : null;
  const rows = [
    { abbr: game.away_abbr, name: game.away_name, pts: game.proj_away, win: p == null ? null : 1 - p, ml: game.book_away_ml },
    { abbr: game.home_abbr, name: game.home_name, pts: game.proj_home, win: p, ml: game.book_home_ml },
  ];
  const fav = p == null ? -1 : p >= .5 ? 1 : 0;
  return <table className={`${styles.board}${large ? ` ${styles.boardLg}` : ""}`} aria-label="Model projected score">
    <thead><tr>
      <th scope="col"><span className="visually-hidden">Team</span></th>
      <th scope="col" className={styles.n}><abbr title="Projected points">Proj</abbr></th>
      <th scope="col" className={styles.n}><abbr title="Estimated win chance">Win %</abbr></th>
      <th scope="col" className={styles.n}>{game.book ?? "Book"}</th>
    </tr></thead>
    <tbody>{rows.map((r, i) => <tr key={r.abbr} className={i === fav ? styles.fav : undefined}>
      <th scope="row"><span className={styles.abbr}>{r.abbr}</span>{large && r.name && <span className={styles.teamName}>{r.name}</span>}</th>
      <td className={`${styles.n} ${styles.model}`}>{finite(r.pts) ? r.pts.toFixed(1) : "—"}</td>
      <td className={`${styles.n} ${styles.model}`}>{r.win == null ? "—" : pct(r.win, 0)}</td>
      <td className={styles.n}>{finite(r.ml) ? american(r.ml) : "—"}</td>
    </tr>)}</tbody>
  </table>;
}

/** Projected game total next to the book's line, with the difference in plain words. */
export function TotalLine({ game }: { game: Game }) {
  if (!finite(game.proj_total)) return <p className={styles.totalLine}>Projected total unavailable</p>;
  const line = finite(game.book_total) ? game.book_total : null;
  const diff = line == null ? null : game.proj_total - line;
  return <p className={styles.totalLine}>
    <span>Total</span>
    <strong className={styles.model}>{game.proj_total.toFixed(1)}</strong>
    {line != null && <><span>vs {game.book ?? "book"} line</span><strong>{line.toFixed(1)}</strong>
      {diff != null && Math.abs(diff) >= 0.05 && <span className={styles.diff}>Model {Math.abs(diff).toFixed(1)} {diff > 0 ? "over" : "under"} the line</span>}</>}
  </p>;
}

export function GameCard({ game, notes, now, material }: { game: Game; notes: InjuryNote[]; now: number; material?: MaterialCheck }) {
  const out = notes.filter(n => n.action === "excluded").length;
  const href = `/game/${game.game_id}?d=${game.slate_date}`;
  return <article className={styles.gameCard} aria-label={`${game.away_abbr} at ${game.home_abbr}`}>
    <div className={styles.cardTop}>
      <h2>{game.away_abbr} <span className={styles.at}>at</span> {game.home_abbr}</h2>
      <div className={styles.cardMeta}><time dateTime={game.start_utc ?? undefined}>{tipTime(game.start_utc)} ET</time><GameStatus start={game.start_utc} now={now}/></div>
    </div>
    <Scoreboard game={game}/>
    <TotalLine game={game}/>
    <div className={styles.cardActions}>
      <span className={styles.cardFlags}>
        {notes.length === 0 ? "No injury flags" : out > 0 ? `${out} ${out === 1 ? "player" : "players"} out` : `${notes.length} injury ${notes.length === 1 ? "flag" : "flags"}`}
        <MaterialStatus check={material} serverNow={now} compact/>
      </span>
      <Link className={styles.view} href={href}>View analysis <span aria-hidden="true">→</span><span className="visually-hidden">: {game.away_abbr} at {game.home_abbr}</span></Link>
    </div>
  </article>;
}

/** Kept short on purpose: the full validation note lives on the picks page. */
export function RecommendationStatus() { return <p className={styles.notice}><strong>{RECOMMENDATION_STATUS}.</strong> Research candidates and model estimates remain available.</p>; }
