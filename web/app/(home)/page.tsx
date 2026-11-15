import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireViewer } from '@/lib/data';
import { NoGroup } from '@/components/NoGroup';
import { SPORTS } from '@/lib/sports';
import styles from './page.module.css';

export const metadata = { title: 'Home' };

export default async function HomePage({ searchParams }: { searchParams: Promise<{ d?: string; view?: string }> }) {
  const query = await searchParams;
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
      <p>{mode === 'games' ? 'Games, stats and your picks. All in one place.' : mode === 'picks' ? 'Choose a sport to build a parlay or open your saved tickets.' : 'Choose a sport to explore teams, players and matchups.'}</p>
    </header>
    <nav className={styles.grid} aria-label="Choose a sport">
      {SPORTS.map(sport => {
        const contents = <><div><h2>{sport.id}</h2><p>{sport.label}</p></div><span className={styles.open}>{mode === 'games' ? 'View games' : mode === 'picks' ? 'My picks' : 'Research'} <span aria-hidden="true">→</span></span></>;
        const props = { className: styles.card, href: destination(sport), 'aria-label': `${sport.id} ${sport.label}${mode === 'games' ? '' : ` ${mode}`}` };
        return sport.id === 'UFC' ? <a key={sport.id} {...props}>{contents}</a> : <Link key={sport.id} {...props}>{contents}</Link>;
      })}
    </nav>
    <Link className={styles.advisor} href={mode === 'picks' ? '/advisor#saved-research' : '/advisor'}><span><strong>{mode === 'picks' ? 'Saved advisor tickets' : 'Build with Slide'}</strong><small>{mode === 'picks' ? 'Review the combinations you saved in the advisor.' : 'Explore picks across sports with a target price in mind.'}</small></span><span aria-hidden="true">→</span></Link>
  </div>;
}
