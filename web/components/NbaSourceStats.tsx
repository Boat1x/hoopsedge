import type { ScheduledGame } from '@/lib/schedule';
import styles from './Analysis.module.css';

export default function NbaSourceStats({ game }: { game: ScheduledGame }) {
  const rows = [{ name: game.away_name ?? game.away_abbr, data: game.away_stats }, { name: game.home_name ?? game.home_abbr, data: game.home_stats }];
  if (!rows.some(row => row.data)) return null;
  return <section className={styles.overview} aria-label="Reported team statistics">
    {rows.map(row => <div key={row.name} className={styles.overviewMain}><h2>{row.name}</h2><p className={styles.muted}>{row.data?.record ? `${row.data.record} · Season record` : 'Season record unavailable'}</p>
      <dl className="source-stat-list">{row.data?.stats.map(stat => <div key={stat.label}><dt>{stat.label}</dt><dd>{stat.value}</dd></div>)}</dl>
      {!!row.data?.leaders.length && <><h3>Season leaders</h3>{row.data.leaders.map(leader => <p className={styles.muted} key={leader.label}><strong>{leader.name}</strong> · {leader.value} {leader.label.toLowerCase()}</p>)}</>}
      {!row.data?.stats.length && <p className={styles.muted}>Team statistics are not available in this feed yet.</p>}
    </div>)}
    <p className={styles.legend}>Reported season statistics from ESPN. These describe past performance, not projected results or confirmed lineups.</p>
  </section>;
}
