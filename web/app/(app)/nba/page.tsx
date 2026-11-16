import Link from 'next/link';
import { NoGroup } from '@/components/NoGroup';
import { GameCard } from '@/components/AnalysisOverview';
import { DateNavigation } from '@/components/SlateDate';
import PersonalPicks, { type PersonalPickGame } from '@/components/PersonalPicks';
import styles from '@/components/Analysis.module.css';
import { getGames, getLatestSlate, getSlate, requireViewer } from '@/lib/data';
import { getDateContext } from '@/lib/dateContext';
import { getSchedule, getNextGameDay } from '@/lib/scheduleData';
import { joinSchedule, scheduleMessage } from '@/lib/schedule';
import { changedGames } from '@/lib/material';
import { nbaAnalysisMatchesSchedule, nbaPersonalQuote } from '@/lib/nbaPersonalPicks';
import BoardRefresh from '@/components/BoardRefresh';
import controls from '@/components/NbaControls.module.css';
import { getGameMarketCaptures } from '@/lib/markets/game-data';
import { nbaIndependentMarkets, nbaIndependentWinnerQuote } from '@/lib/markets/nba';

export const metadata = { title: 'NBA board' };
export default async function BoardPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const viewer = await requireViewer();
  if (!viewer.groups.length) return <NoGroup name={viewer.profile.display_name}/>;
  const context = await getDateContext(), { date, today } = context;
  const view = (await searchParams).view;
  const [schedule, slateResult, latestResult, next, currentMarkets] = await Promise.all([
    getSchedule(date), getSlate(date).then(value => ({ value, failed: false })).catch(() => ({ value: null, failed: true })),
    getLatestSlate().catch(() => null), getNextGameDay(date), getGameMarketCaptures("NBA", context.serverNow),
  ]);
  const slate = slateResult.value;
  const games = slate ? await getGames(date).catch(() => []) : [];
  const rows = joinSchedule(schedule, games);
  const invalidated = changedGames(slate);
  const picks: PersonalPickGame[] = rows.map(({ game, analysis }) => {
    const status = game.status.toLowerCase();
    const compatible = nbaAnalysisMatchesSchedule(game, analysis)
      && !(game.status === 'recorded' && schedule.status === 'verified' && schedule.coverage === 'complete');
    return { id: game.game_id, startTime: game.start_utc,
      status: /postpone/.test(status) ? 'postponed' : /cancel/.test(status) ? 'cancelled' : /final/.test(status) ? 'final'
        : /live|in progress/.test(status) ? 'live' : /scheduled|pre|fixture/.test(status) ? 'scheduled' : 'unknown',
      home: { id: game.home_abbr, abbr: game.home_abbr, name: game.home_name ?? game.home_abbr },
      away: { id: game.away_abbr, abbr: game.away_abbr, name: game.away_name ?? game.away_abbr },
      homeScore: game.home_score, awayScore: game.away_score,
      homeProbability: compatible && analysis && !invalidated[game.game_id] ? analysis.p_home_win : null,
      summary: game.home_stats?.record && game.away_stats?.record ? `${game.away_abbr} ${game.away_stats.record} · ${game.home_abbr} ${game.home_stats.record}`
        : compatible ? 'Recorded model research available' : 'Choose your winners or explore reported stats',
      detailHref: `/game/${game.game_id}?d=${date}`,
      quote: nbaIndependentWinnerQuote(schedule.status === "verified" && schedule.games.some(row => row.game_id === game.game_id) ? nbaIndependentMarkets(game, currentMarkets.captures, context.serverNow, schedule.games) : [], compatible ? nbaPersonalQuote(slate, game.game_id) : null),
    };
  });
  const link = (path: string) => context.explicit ? `${path}${path.includes('?') ? '&' : '?'}d=${date}` : path;
  const research = view === 'research';
  return <>
    <BoardRefresh/>
    <header className={styles.intro}>
      <span className={styles.eyebrow}>NBA · {date === today ? 'Today' : date}</span>
      <h1>{research ? 'Find your angle.' : view === 'picks' ? 'Your picks. Your parlays.' : 'Your game night.'}</h1>
      <p>{research ? 'Team stats, player projections and the reasoning behind the numbers.' : 'See the matchups. Choose your winners. Build your ticket.'}</p>
    </header>
    <DateNavigation {...context}/>
    <nav className="workspace-tabs" aria-label="NBA workspace"><Link href={link('/nba')} aria-current={!view ? 'page' : undefined}>Games</Link><Link href={link('/nba?view=picks')} aria-current={view === 'picks' ? 'page' : undefined}>My picks</Link><Link href={`/research?sport=NBA&date=${date}`} aria-current={research ? 'page' : undefined}>Stats & research</Link></nav>
    {schedule.status !== 'verified' && <p className={styles.notice}>{scheduleMessage(schedule)}. Refresh to try again; recorded analysis remains available below.</p>}
    {slateResult.failed && <p role="status" className={styles.notice}>Model analysis is temporarily unavailable. You can still view the schedule and choose your own picks.</p>}
    {!rows.length && <section className="board-empty"><h2>{schedule.status === 'verified' && schedule.coverage === 'complete' ? 'No games on this date' : 'The schedule is still loading'}</h2><p>Try another date or check back shortly.</p>{next && <Link href={`/nba?d=${next}`}>Next game day — {next}</Link>}</section>}
    {research ? <>
      <div className={controls.actions}><Link className="btn" href={`/advisor?sport=NBA&date=${date}`}>Explore NBA with Slide</Link><Link href={link('/picks')}>Recorded model markets</Link><Link href={link('/ask')}>Ask a question</Link></div>
      <section className={styles.games} aria-label={`NBA games — ${date}`}>
        {rows.map(({game, analysis}) => analysis && slate && nbaAnalysisMatchesSchedule(game, analysis)
          && !(game.status === 'recorded' && schedule.status === 'verified' && schedule.coverage === 'complete')
          ? <GameCard key={game.game_id} game={analysis} notes={(slate.injury_notes ?? []).filter(n => n.game_id === game.game_id)} now={context.serverNow} material={slate.meta?.material_by_game?.[game.game_id]}/>
          : <article key={game.game_id} className={styles.gameCard}><h2>{game.away_abbr} at {game.home_abbr}</h2><p className={styles.muted}>Explore reported team statistics and season leaders.</p><Link className={styles.view} href={`/game/${game.game_id}?d=${date}`}>View stats →</Link></article>)}
      </section>
    </> : <PersonalPicks sport="NBA" viewerId={viewer.userId} games={picks} scope={date} serverNow={context.serverNow}/>}
    <details className="source-details"><summary>Data & model status</summary>
      {currentMarkets.warnings.map(warning => <p key={warning}>{warning}</p>)}
      <p>{schedule.live ? 'Current schedule and reported season statistics' : scheduleMessage(schedule)} · {schedule.source ?? 'Source unavailable'} · {schedule.received_at ? `Checked ${new Date(schedule.received_at).toLocaleTimeString('en-US', {timeZone:'America/New_York',hour:'numeric',minute:'2-digit'})} ET` : 'Awaiting refresh'}</p>
      {slate ? <p>Analysis published {slate.run_at}. Model {slate.model_version}. Estimates are research, not guaranteed outcomes.</p> : <p>New model analysis has not been published for this date. Personal picks do not require a model recommendation.</p>}
      {latestResult && latestResult.slate_date !== date && <Link href={`/nba?view=research&d=${latestResult.slate_date}`}>View previous analysis — {latestResult.slate_date}</Link>}
      <div className={controls.actions}><Link href="/quant?sport=NBA">Model evaluation</Link><Link href="/bets">NBA record</Link></div>
      <p>Player markets and the detailed NBA ticket builder are available inside each game when published. Confirm all ticket prices at your sportsbook.</p>
    </details>
  </>;
}
