import { DateNavigation } from "@/components/SlateDate";
import { getDateContext } from "@/lib/dateContext";
import { getSchedule } from "@/lib/scheduleData";
import { MaterialStatus } from "@/components/MaterialStatus";
import Link from "next/link";
import { notFound } from "next/navigation";
import { NoGroup } from "@/components/NoGroup";
import { Availability, ModelRun, Scoreboard, TotalLine } from "@/components/AnalysisOverview";
import { GameStatus } from "@/components/GameStatus";
import Workbench from "@/components/Workbench";
import styles from "@/components/Analysis.module.css";
import { gameTakeaway, predictionRun, quoteSnapshot } from "@/lib/analysis";
import { getGame, getPicksForGames, getProjections, getSlate, requireViewer } from "@/lib/data";
import { tipTime } from "@/lib/format";
import { legFromPick } from "@/lib/slip";
import NbaSourceStats from '@/components/NbaSourceStats';

type Route = { params: Promise<{ id: string }>; searchParams: Promise<{ d?: string; add?: string }> };
export async function generateMetadata({ params }: Route) {
  const { id } = await params;
  const { date } = await getDateContext();
  const game = date ? await getGame(date, id).catch(() => null) : null;
  return { title: game ? `${game.away_abbr} at ${game.home_abbr} analysis` : "Game analysis" };
}
export default async function GamePage({ params, searchParams }: Route) {
  const viewer = await requireViewer();
  if (!viewer.groups.length) return <NoGroup name={viewer.profile.display_name}/>;
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const context = await getDateContext();
  const date = context.date;
  if (!date) notFound();
  const [slate, game, schedule] = await Promise.all([getSlate(date).catch(() => null), getGame(date, id).catch(() => null), getSchedule(date)]);
  const scheduled = schedule.games.find(g => g.game_id === id);
  if (!game || !slate) {
    if (!scheduled) notFound();
    return <><DateNavigation {...context}/><Link href={`/nba?d=${date}`}>← Back to games</Link><header className={styles.intro}><h1>{scheduled.away_abbr} at {scheduled.home_abbr}</h1><p>{tipTime(scheduled.start_utc)} ET · {scheduled.status}</p></header><NbaSourceStats game={scheduled}/><p className={styles.notice}>Model projections are updating. Reported statistics above remain available.</p><Link href={`/nba?view=picks&d=${date}`}>Choose your picks & build parlays →</Link></>;
  }
  const [projections, picks] = await Promise.all([getProjections(date, id), getPicksForGames(date, [id])]);
  const addId = Number(sp.add);
  const initial = Number.isInteger(addId) ? picks.filter(p => p.id === addId).map(p => legFromPick(p, { home: game.home_abbr, away: game.away_abbr })) : [];
  const notes = (slate.injury_notes ?? []).filter(n => n.game_id === id);
  const out = notes.filter(n => n.action === "excluded").length;
  return <div className="game-page">
    <DateNavigation {...context}/><Link href={`/nba?d=${date}`} className="back">Board — {date}</Link>
    <header className={styles.intro}>
      <span className={styles.eyebrow}>NBA · Game analysis</span>
      <h1>{game.away_abbr} at {game.home_abbr}</h1>
      <div className={styles.status}><span>{game.away_name} at {game.home_name}</span><time dateTime={game.start_utc ?? undefined}>{tipTime(game.start_utc)} ET</time><GameStatus start={game.start_utc} now={Date.now()}/></div>
    </header>
    {scheduled && <details className="source-details"><summary>Team stats & season leaders</summary><NbaSourceStats game={scheduled}/></details>}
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
