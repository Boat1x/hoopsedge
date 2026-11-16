import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireViewer } from '@/lib/data';
import { NoGroup } from '@/components/NoGroup';
import { SPORTS } from '@/lib/sports';
import styles from './page.module.css';

export const metadata = { title: 'Home' };

export default async function HomePage({ searchParams }: { searchParams: Promise<{ d?: string; view?: string }> }) {
  const query = await searchParams;
  if (query.view === 'research') redirect(`/research${query.d ? `?sport=NBA&date=${encodeURIComponent(query.d)}` : ''}`);
  // Preserve previously shared dated NBA links while making / the sports home.
  if (query.d) {
    const params = new URLSearchParams({ d: query.d });
    if (query.view === 'picks' || query.view === 'research') params.set('view', query.view);
    redirect(`/nba?${params}`);
  }
  const viewer = await requireViewer();
  if (!viewer.groups.length) return <NoGroup name={viewer.profile.display_name}/>;
  const mode = query.view === 'picks' ? 'picks' : query.view === 'research' ? 'research' : 'games';
  const destination = (sport: typeof SPORTS[number]) => mode === 'games' ? sport.href
    : sport.id === 'UFC' ? mode === 'picks' ? '/ufc?view=results' : '/quant?sport=UFC'
    : `${sport.href}?view=${mode}`;
  return <div className={styles.home}>
    <header className={styles.intro}><span className={styles.eyebrow}>{mode === 'games' ? 'WELCOME TO SLIDE' : mode === 'picks' ? 'MY PICKS' : 'RESEARCH'}</span>
      <h1>{mode === 'games' ? 'Pick your sport.' : mode === 'picks' ? 'Your picks start here.' : 'Find your next angle.'}</h1>
      <p>{mode === 'games' ? 'Today’s games, matchup research and your saved picks.' : mode === 'picks' ? 'Choose a sport to build a parlay or open your saved tickets.' : 'Choose a sport to explore teams, players and matchups.'}</p>
    </header>
    <nav className={styles.grid} aria-label="Choose a sport">
      {SPORTS.map(sport => {
        const contents = <><div className={styles.cardTop}><div><h2>{sport.id}</h2><p>{sport.label}</p></div><SportMark sport={sport.id}/></div><span className={styles.open}>{mode === 'games' ? 'View games' : mode === 'picks' ? 'My picks' : 'Research'} <span aria-hidden="true">→</span></span></>;
        const props = { className: `${styles.card} ${styles[sport.id.toLowerCase()]}`, href: destination(sport), 'aria-label': `${sport.id} ${sport.label}${mode === 'games' ? '' : ` ${mode}`}` };
        return sport.id === 'UFC' ? <a key={sport.id} {...props}>{contents}</a> : <Link key={sport.id} {...props}>{contents}</Link>;
      })}
    </nav>
    {mode === 'games' && <Link className={styles.research} href="/research"><div><h2>Research matchups</h2><p>Compare team stats, explore player projections and check the data behind a matchup.</p></div><span>Open research <span aria-hidden="true">→</span></span></Link>}
    <Link className={styles.advisor} href={mode === 'picks' ? '/advisor#saved-research' : '/advisor'}><span><strong>{mode === 'picks' ? 'Saved advisor tickets' : 'Build with Slide'}</strong><small>{mode === 'picks' ? 'Review the combinations you saved in the advisor.' : 'Explore picks across sports with a target price in mind.'}</small></span><span aria-hidden="true">→</span></Link>
  </div>;
}

function SportMark({ sport }: { sport: string }) {
  return <svg className={styles.sportMark} viewBox="0 0 80 80" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    {sport === 'NBA' ? <><circle cx="40" cy="40" r="30"/><path d="M10 40h60M40 10v60M18 19c23 9 23 33 0 42M62 19C39 28 39 52 62 61"/></>
      : sport === 'NFL' ? <><path d="M14 66C9 33 31 10 66 14c5 33-17 56-52 52Z"/><path d="m28 52 24-24M32 41l7 7m-1-13 7 7m-1-13 7 7M13 49l18 18M49 13l18 18"/></>
      : sport === 'NHL' ? <><ellipse cx="40" cy="35" rx="29" ry="13"/><path d="M11 35v14c0 17 58 17 58 0V35M22 36l36-4M24 49v9m9-7v10m10-10v10m10-11v9"/></>
      : <><path d="m28 10 24 0 18 18v24L52 70H28L10 52V28Z"/><path d="m32 25 16 0 8 8v14l-8 8H32l-8-8V33ZM35 25v13m10-13v13M24 40h32"/></>}
  </svg>;
}
