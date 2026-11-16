export interface MainNavItem { href: string; label: string; icon: 'home' | 'picks' | 'research' | 'you' }
/** Home chooses the sport; the bottom bar remains focused on app destinations. */
export function mainNavigation(path: string, quantSport?: string | null): MainNavItem[] {
  if (path === '/advisor') return [{ href: '/', label: 'Home', icon: 'home' }, { href: '/?view=picks', label: 'My picks', icon: 'picks' },
    { href: '/research', label: 'Research', icon: 'research' }, { href: '/you', label: 'You', icon: 'you' }];
  const base = path.startsWith('/nhl') ? '/nhl' : path.startsWith('/nfl') ? '/nfl' : path.startsWith('/ufc') || path === '/markets' ? '/ufc'
    // Match QuantPage's supported sports and its NBA fallback exactly.
    : path === '/quant' || path === '/research' ? quantSport === 'NHL' ? '/nhl' : quantSport === 'UFC' ? '/ufc' : path === '/research' && quantSport === 'NFL' ? '/nfl' : '/nba'
    : path === '/nba' || path.startsWith('/nba/') || path.startsWith('/game/') || ['/picks','/ask','/bets'].includes(path) ? '/nba' : '/';
  return [
    { href: '/', label: 'Home', icon: 'home' },
    { href: base === '/ufc' ? '/ufc?panel=saves' : `${base}?view=picks`, label: 'My picks', icon: 'picks' },
    { href: base === '/' ? '/research' : `/research?sport=${base.slice(1).toUpperCase()}`, label: 'Research', icon: 'research' },
    { href: '/you', label: 'You', icon: 'you' },
  ];
}
export function activeNavigation(path: string, view: string | null, href: string): boolean {
  const [target, query] = href.split('?');
  if (target === '/research') return ['/research', '/advisor', '/quant', '/markets', '/picks', '/ask'].includes(path) || view === 'research';
  if (query) {
    const mode = new URLSearchParams(query).get('view');
    if (path === '/quant' && target === '/quant') return true;
    if (mode === 'research' && ['/picks','/ask','/quant'].includes(path)) return true;
    return path === target && view === mode;
  }
  if (target === '/') return (!view && ['/', '/nba', '/nhl', '/nfl', '/ufc'].includes(path)) || path.startsWith('/game/');
  if (target === '/nhl' || target === '/nfl') return path === target && !view;
  return path === target || path.startsWith(`${target}/`);
}

export function navigationHref(href: string, nflDate: string | null): string {
  if ((!href.startsWith('/nfl') && !href.startsWith('/nba') && !href.startsWith('/research')) || !nflDate || !/^\d{4}-\d{2}-\d{2}$/.test(nflDate)) return href;
  const [path, query] = href.split('?'), params = new URLSearchParams(query);
  params.set(path === '/nba' ? 'd' : 'date', nflDate);
  return `${path}?${params}`;
}
