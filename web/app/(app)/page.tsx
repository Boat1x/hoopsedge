import Link from "next/link";
import { NoGroup } from "@/components/NoGroup";
import { GameCard, ModelRun } from "@/components/AnalysisOverview";
import styles from "@/components/Analysis.module.css";
import { RECOMMENDATION_STATUS, recommendationsEnabled } from "@/lib/analysis";
import { openGameIds } from "@/lib/board";
import { getGames, getLatestSlate, requireViewer } from "@/lib/data";
import { ago, slateDay } from "@/lib/format";

export const metadata = { title: "Today's board" };
export default async function BoardPage() {
  const viewer = await requireViewer();
  if (!viewer.groups.length) return <NoGroup name={viewer.profile.display_name}/>;
  const slate = await getLatestSlate();
  if (!slate) return <div className="empty"><strong>No board published yet</strong><p>Today&rsquo;s games and model estimates appear after the scheduled model run.</p></div>;
  const games = await getGames(slate.slate_date);
  const now = Date.now();
  const open = openGameIds(games).size;
  const pricesAt = slate.meta?.quote_fetched_at ?? slate.meta?.prices_at ?? null;
  const flagged = (slate.injury_notes ?? []).length;
  const enabled = recommendationsEnabled(slate);
  return <>
    <header className={styles.intro}>
      <span className={styles.eyebrow}>NBA · {slateDay(slate.slate_date)} · {games.length} {games.length === 1 ? "game" : "games"}</span>
      <div className={styles.introRow}>
        <h1>Today&rsquo;s board</h1>
        {pricesAt && Number.isFinite(Date.parse(pricesAt)) && <span className={styles.status}>Prices captured {ago(pricesAt, now)}</span>}
      </div>
      <ModelRun slate={slate}/>
    </header>
    <section className={styles.summary} aria-label="Today at a glance">
      <Link className={styles.summaryItem} href="/picks">
        <span>Picks</span>
        <strong>{enabled ? "Today’s picks" : "No qualifying picks right now"}</strong>
        <span>{enabled ? <span className={styles.go}>See picks →</span> : `${RECOMMENDATION_STATUS}.`}</span>
      </Link>
      <Link className={styles.summaryItem} href="/picks">
        <span>Research candidates</span>
        <strong>{open} of {games.length} games open for pricing</strong>
        <span className={styles.go}>Browse candidates →</span>
      </Link>
      <div className={styles.summaryItem}>
        <span>Availability</span>
        <strong>{flagged === 0 ? "No flags recorded" : `${flagged} ${flagged === 1 ? "player flag" : "player flags"}`}</strong>
        <span>Confirmed lineups are not published with these inputs.</span>
      </div>
    </section>
    <section className={styles.games} aria-label="Today's game analysis">
      {games.map(game => <GameCard key={game.game_id} game={game} notes={(slate.injury_notes ?? []).filter(n => n.game_id === game.game_id)} now={now} material={slate.meta?.material_by_game?.[game.game_id]}/>)}
    </section>
  </>;
}
