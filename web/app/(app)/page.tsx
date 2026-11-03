import { NoGroup } from "@/components/NoGroup";
import { GameCard, ModelRun, RecommendationStatus } from "@/components/AnalysisOverview";
import styles from "@/components/Analysis.module.css";
import { getGames, getLatestSlate, requireViewer } from "@/lib/data";
import { slateDay } from "@/lib/format";
import SportNav from "@/components/SportNav";

export const metadata = { title: "Today's analysis" };
export default async function BoardPage() {
  const viewer = await requireViewer();
  if (!viewer.groups.length) return <NoGroup name={viewer.profile.display_name}/>;
  const slate = await getLatestSlate();
  if (!slate) return <><SportNav sport="NBA" /><div className="empty"><strong>No analysis published yet</strong><p>Today's games and model estimates will appear after the scheduled model run.</p></div></>;
  const games = await getGames(slate.slate_date);
  const now = Date.now();
  return <>
    <SportNav sport="NBA" />
    <header className={styles.intro}>
      <span className={styles.eyebrow}>The board · {slateDay(slate.slate_date)}</span>
      <h1>Today's analysis</h1>
      <p className={styles.takeaway}>{games.length} games. Start with the matchup, then explore the players and the exact lines behind each estimate.</p>
      <ModelRun slate={slate}/><RecommendationStatus/>
    </header>
    <section className={styles.games} aria-label="Today's game analysis">
      {games.map(game => <GameCard key={game.game_id} game={game} notes={(slate.injury_notes ?? []).filter(n => n.game_id === game.game_id)} now={now} material={slate.meta?.material_by_game?.[game.game_id]}/>)}
    </section>
  </>;
}
