export interface MainNavItem { href: string; label: string; icon: 'board' | 'picks' | 'research' | 'record' | 'you' }
/** The selected sport owns all of its primary destinations. */
export function mainNavigation(path: string): MainNavItem[] {
  const base = path.startsWith('/nhl') ? '/nhl' : path.startsWith('/nfl') ? '/nfl' : '/';
  return [
    { href: base, label: 'Board', icon: 'board' },
    { href: `${base}?view=picks`, label: 'My parlays', icon: 'picks' },
    { href: `${base}?view=research`, label: 'Research', icon: 'research' },
    { href: base === '/' ? '/bets' : `${base}?view=results`, label: base === '/' ? 'Bets' : 'Results', icon: 'record' },
    { href: '/you', label: 'You', icon: 'you' },
  ];
}
export function activeNavigation(path: string, view: string | null, href: string): boolean {
  const [target, query] = href.split('?');
  if (query) return path === target && view === new URLSearchParams(query).get('view');
  if (target === '/') return (path === '/' && !view) || path.startsWith('/game/');
  if (target === '/nhl' || target === '/nfl') return path === target && !view;
  return path === target || path.startsWith(`${target}/`);
}

export function navigationHref(href: string, nflDate: string | null): string {
  if (!href.startsWith('/nfl') || !nflDate || !/^\d{4}-\d{2}-\d{2}$/.test(nflDate)) return href;
  return `${href}${href.includes('?') ? '&' : '?'}date=${nflDate}`;
}
