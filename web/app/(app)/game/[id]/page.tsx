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
import { nbaAnalysisMatchesSchedule } from '@/lib/nbaPersonalPicks';
import controls from '@/components/NbaControls.module.css';
import { getGameMarketCaptures } from '@/lib/markets/game-data';
import { nbaIndependentMarkets } from '@/lib/markets/nba';
import NbaCurrentMarkets from '@/components/NbaCurrentMarkets';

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
  const [slate, game, schedule, currentMarkets] = await Promise.all([getSlate(date).catch(() => null), getGame(date, id).catch(() => null), getSchedule(date), getGameMarketCaptures("NBA", context.serverNow)]);
  const scheduled = schedule.games.find(g => g.game_id === id);
  const recordedMarkets = scheduled && schedule.status === "verified" ? nbaIndependentMarkets(scheduled, currentMarkets.captures, context.serverNow, schedule.games) : [];
  const currentPrices = <NbaCurrentMarkets markets={recordedMarkets} date={date} serverNow={context.serverNow} warnings={currentMarkets.warnings}/>;
  const identityMatches = scheduled ? nbaAnalysisMatchesSchedule(scheduled, game)
    : !(schedule.status === 'verified' && schedule.coverage === 'complete');
  if (!game || !slate || !identityMatches) {
    const event = scheduled ?? game;
    if (!event) notFound();
    return <div className="game-page"><DateNavigation {...context}/><Link href={`/nba?d=${date}`}>← Back to games</Link>
      <header className={styles.intro}><span className={styles.eyebrow}>NBA · Game research</span><h1>{event.away_abbr} at {event.home_abbr}</h1><p>{tipTime(event.start_utc)} ET{scheduled ? ` · ${scheduled.status}` : ' · Recorded event'}</p></header>
      {scheduled && <NbaSourceStats game={scheduled}/>}
      {currentPrices}
      <section className={controls.empty}><h2>{game && !identityMatches ? 'The game details have changed' : 'Model research is not published yet'}</h2>
        <p>{game && !identityMatches ? 'The recorded forecast does not match the current schedule. Its projections and old quotes are withheld for this matchup. Separately verified game prices may still be available above.' : 'There is no published model for this game and date. You can still explore the available statistics and make your own picks.'}</p>
        <div className={controls.actions}><Link className="btn" href={`/nba?view=picks&d=${date}`}>Choose your picks</Link><Link href={`/advisor?sport=NBA&date=${date}`}>Explore NBA with Slide</Link></div>
      </section></div>;
  }
  const [projectionResult, pickResult] = await Promise.allSettled([getProjections(date, id), getPicksForGames(date, [id])]);
  const projections = projectionResult.status === 'fulfilled' ? projectionResult.value : [];
  const picks = pickResult.status === 'fulfilled' ? pickResult.value : [];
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
    {currentPrices}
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
    {(projectionResult.status === 'rejected' || pickResult.status === 'rejected') && <p className={styles.notice} role="status">Some player research or saved quotes could not be loaded. The available game data remains below; reload to try again.</p>}
    <Workbench date={date} game={game} projections={projections} picks={picks} initial={initial}
      run={predictionRun(slate)} snapshot={quoteSnapshot(slate)} notes={notes}/>
  </div>;
}
