import { MaterialStatus } from "@/components/MaterialStatus";
import Link from "next/link";
import { notFound } from "next/navigation";
import { NoGroup } from "@/components/NoGroup";
import { Availability, ModelRun, Scoreboard, TotalLine } from "@/components/AnalysisOverview";
import { GameStatus } from "@/components/GameStatus";
import Workbench from "@/components/Workbench";
import styles from "@/components/Analysis.module.css";
import { gameTakeaway, predictionRun, quoteSnapshot } from "@/lib/analysis";
import { getGame, getLatestSlate, getPicksForGames, getProjections, getSlate, requireViewer } from "@/lib/data";
import { tipTime } from "@/lib/format";
import { legFromPick } from "@/lib/slip";

type Route = { params: Promise<{ id: string }>; searchParams: Promise<{ d?: string; add?: string }> };
export async function generateMetadata({ params, searchParams }: Route) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const date = sp.d && /^\d{4}-\d{2}-\d{2}$/.test(sp.d) ? sp.d : (await getLatestSlate())?.slate_date;
  const game = date ? await getGame(date, id) : null;
  return { title: game ? `${game.away_abbr} at ${game.home_abbr} analysis` : "Game analysis" };
}
export default async function GamePage({ params, searchParams }: Route) {
  const viewer = await requireViewer();
  if (!viewer.groups.length) return <NoGroup name={viewer.profile.display_name}/>;
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const latest = await getLatestSlate();
  const date = sp.d && /^\d{4}-\d{2}-\d{2}$/.test(sp.d) ? sp.d : latest?.slate_date;
  if (!date) notFound();
  const [slate, game] = await Promise.all([getSlate(date), getGame(date, id)]);
  if (!game || !slate) notFound();
  const [projections, picks] = await Promise.all([getProjections(date, id), getPicksForGames(date, [id])]);
  const addId = Number(sp.add);
  const initial = Number.isInteger(addId) ? picks.filter(p => p.id === addId).map(p => legFromPick(p, { home: game.home_abbr, away: game.away_abbr })) : [];
  const notes = (slate.injury_notes ?? []).filter(n => n.game_id === id);
  const out = notes.filter(n => n.action === "excluded").length;
  return <div className="game-page">
    <Link href="/" className="back">Today&rsquo;s board</Link>
    <header className={styles.intro}>
      <span className={styles.eyebrow}>NBA · Game analysis</span>
      <h1>{game.away_abbr} at {game.home_abbr}</h1>
      <div className={styles.status}><span>{game.away_name} at {game.home_name}</span><time dateTime={game.start_utc ?? undefined}>{tipTime(game.start_utc)} ET</time><GameStatus start={game.start_utc} now={Date.now()}/></div>
    </header>
    <section className={styles.overview} aria-labelledby="overview-heading">
      <div className={styles.overviewMain}>
        <h2 id="overview-heading">Game overview</h2>
        <Scoreboard game={game} large/>
        <TotalLine game={game}/>
        <p className={styles.takeaway}>{gameTakeaway(game)} These are pregame model estimates, not a live score or validated recommendation.</p>
      </div>
      <div className={styles.overviewSide}>
        <details className={styles.injuries}>
          <summary>Injury report <span className={styles.muted}>· {notes.length === 0 ? "no flags recorded" : out > 0 ? `${out} out, ${notes.length} ${notes.length === 1 ? "flag" : "flags"}` : `${notes.length} ${notes.length === 1 ? "flag" : "flags"}`}</span></summary>
          <Availability notes={notes}/>
        </details>
        <MaterialStatus check={slate.meta?.material_by_game?.[id]} serverNow={Date.now()}/>
        <ModelRun slate={slate}/>
      </div>
    </section>
    <Workbench date={date} game={game} projections={projections} picks={picks} initial={initial}
      run={predictionRun(slate)} snapshot={quoteSnapshot(slate)} notes={notes}/>
  </div>;
}
