import Link from "next/link";
import { NoGroup } from "@/components/NoGroup";
import { GameCard } from "@/components/AnalysisOverview";
import { DateNavigation } from "@/components/SlateDate";
import styles from "@/components/Analysis.module.css";
import { RECOMMENDATION_STATUS } from "@/lib/analysis";
import { getGames, getLatestSlate, getSlate, requireViewer } from "@/lib/data";
import { getDateContext } from "@/lib/dateContext";
import { getSchedule, getNextGameDay } from "@/lib/scheduleData";
import { joinSchedule, scheduleMessage } from "@/lib/schedule";
import { tipTime } from "@/lib/format";
import SportNav from "@/components/SportNav";

export const metadata = { title: "NBA board" };
export default async function BoardPage() {
  const viewer = await requireViewer();
  if (!viewer.groups.length) return <NoGroup name={viewer.profile.display_name}/>;
  const context = await getDateContext(), { date, today } = context;
  const [schedule, slate, latest, next] = await Promise.all([getSchedule(date), getSlate(date), getLatestSlate(), getNextGameDay(date)]);
  const games = slate ? await getGames(date) : [];
  const rows = joinSchedule(schedule, games);
  return <>
    <SportNav sport="NBA"/><DateNavigation {...context}/>
    <header className={styles.intro}>
      <span className={styles.eyebrow}>NBA · {date} · America/New_York</span>
      <h1>{date === today ? "Today’s board" : `Board — ${date}`}</h1>
      <p>{scheduleMessage(schedule)}</p>
      {schedule.status === "verified" && <p className="hint">Schedule source: {schedule.source}. Source time: {schedule.source_at ?? "not recorded"}. Retrieved: {schedule.received_at ?? "not recorded in original artifact"}. Persisted: {schedule.persisted_at ?? "not recorded"} (not a source recheck). Saved schedule; later changes may not be reflected.</p>}
      {slate && <p className="hint">Analysis published: {slate.run_at}. Model: {slate.model_version}. Quote snapshot fetched: {slate.meta?.quote_fetched_at ?? slate.meta?.prices_at ?? "unavailable"}. Source quote times are shown per bookmaker.</p>}
      {schedule.status !== "verified" && <p>Schedule coverage is unknown. Any recorded analysis below is dated {date}; it does not establish the full schedule.</p>}
      {!slate && <p>Analysis not published yet. Current odds unavailable.</p>}
      {!rows.length && next && <Link href={`/?d=${next}`}>Next game day — {next}</Link>}
      {latest && latest.slate_date !== date && <p><Link href={`/?d=${latest.slate_date}`}>View {latest.slate_date < date ? "previous" : "latest available"} analysis — {latest.slate_date}</Link></p>}
    </header>
    <Link className={styles.picksBar} href={context.explicit ? `/picks?d=${date}` : "/picks"}>
      <span className={styles.picksText}><strong>Research estimates</strong><span>{RECOMMENDATION_STATUS}. Selected analysis date: {date}.</span></span><span className={styles.picksGo}>Picks →</span>
    </Link>
    <section className={styles.games} aria-label={`NBA games — ${date}`}>
      {rows.map(({game, analysis}) => analysis && slate
        ? <GameCard key={game.game_id} game={analysis} notes={(slate.injury_notes ?? []).filter(n => n.game_id === game.game_id)} now={context.serverNow} material={slate.meta?.material_by_game?.[game.game_id]}/>
        : <article key={game.game_id} className="schedule-card"><h2>{game.away_abbr} at {game.home_abbr}</h2><p>{game.away_name} at {game.home_name}</p><time dateTime={game.start_utc}>{tipTime(game.start_utc)} ET · {game.status}</time><p>Analysis not published yet.</p><p>Current odds unavailable.</p><Link href={`/game/${game.game_id}?d=${date}`}>View game — {date}</Link></article>)}
    </section>
  </>;
}
