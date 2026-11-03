import Link from "next/link";
import { NoGroup } from "@/components/NoGroup";
import { GameCard } from "@/components/AnalysisOverview";
import styles from "@/components/Analysis.module.css";
import { RECOMMENDATION_STATUS, recommendationsEnabled } from "@/lib/analysis";
import { openGameIds } from "@/lib/board";
import { getGames, getLatestSlate, requireViewer } from "@/lib/data";
import { ago, shortDay, slateDay } from "@/lib/format";
import SportNav from "@/components/SportNav";

export const metadata = { title: "Today's board" };
export default async function BoardPage() {
  const viewer = await requireViewer();
  if (!viewer.groups.length) return <NoGroup name={viewer.profile.display_name}/>;
  const slate = await getLatestSlate();
  if (!slate) return <><SportNav sport="NBA" /><div className="empty"><strong>No board published yet</strong><p>Today&rsquo;s games and model estimates appear after the scheduled model run.</p></div></>;
  const games = await getGames(slate.slate_date);
  const now = Date.now();
  const open = openGameIds(games).size;
  const pricesAt = slate.meta?.quote_fetched_at ?? slate.meta?.prices_at ?? null;
  const enabled = recommendationsEnabled(slate);
  const stale = (slate.meta?.data_stale_days ?? 0) > 1;
  return <>
    <SportNav sport="NBA" />
    <header className={styles.intro}>
      <span className={styles.eyebrow}>NBA · {slateDay(slate.slate_date)}</span>
      <h1>Today&rsquo;s board</h1>
      <p className={styles.status}>
        <span>{games.length} {games.length === 1 ? "game" : "games"}{open < games.length ? ` · ${open} still open` : ""}</span>
        {pricesAt && Number.isFinite(Date.parse(pricesAt)) && <span>Prices captured {ago(pricesAt, now)}</span>}
        {slate.data_through && <span>Box scores through {shortDay(slate.data_through)}</span>}
        {stale && <strong>Historical inputs {slate.meta.data_stale_days} days old</strong>}
      </p>
    </header>
    <Link className={styles.picksBar} href="/picks">
      <span className={styles.picksDot} aria-hidden="true"/>
      <span className={styles.picksText}>
        <strong>{enabled ? "Today’s picks are ready" : "No qualifying picks right now"}</strong>
        <span>{enabled ? "See the picks that cleared validation." : `${RECOMMENDATION_STATUS}. Lines to research are on the Picks page.`}</span>
      </span>
      <span className={styles.picksGo}>Picks <span aria-hidden="true">→</span></span>
    </Link>
    <p className={styles.keyLine} aria-hidden="true"><span className={styles.keyModel}>Blue</span> = Slide&rsquo;s estimate. Plain numbers = the sportsbook&rsquo;s price.</p>
    <section className={styles.games} aria-label="Today's game analysis">
      {games.map(game => <GameCard key={game.game_id} game={game} notes={(slate.injury_notes ?? []).filter(n => n.game_id === game.game_id)} now={now} material={slate.meta?.material_by_game?.[game.game_id]}/>)}
    </section>
  </>;
}
