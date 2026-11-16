"use client";

import { DatedLink as Link } from "./SlateDate";
import { usePathname, useSearchParams } from "next/navigation";
import { activeNavigation, mainNavigation, navigationHref } from '@/lib/navigation';
import { Suspense } from 'react';
import styles from './Nav.module.css';

const ICONS = { home: HomeIcon, picks: PicksIcon, research: AskIcon, you: YouIcon };

export function TopNav() { return <Suspense fallback={<NavigationFallback/>}><TopNavContent/></Suspense>; }
function TopNavContent() {
  const path = usePathname();
  const params = useSearchParams(), view = params.get('view');
  return (
    <nav className={`nav ${styles.desktop}`} aria-label="Main">
      {mainNavigation(path, params.get('sport')).map((it) => {
        const Destination = it.href.split('?')[0] === '/ufc' ? 'a' : Link;
        return <Destination key={it.href} href={navigationHref(it.href, params.get('date') ?? params.get('d'))} aria-current={activeNavigation(path, view, it.href) ? "page" : undefined}>
          {it.label}
        </Destination>;
      })}
    </nav>
  );
}

export function TabBar() { return <Suspense fallback={<NavigationFallback mobile/>}><TabBarContent/></Suspense>; }
function TabBarContent() {
  const path = usePathname();
  const params = useSearchParams(), view = params.get('view');
  return (
    <nav className={`tabbar ${styles.mobile}`} aria-label="Main">
      {mainNavigation(path, params.get('sport')).map((it) => { const Icon = ICONS[it.icon];
        const Destination = it.href.split('?')[0] === '/ufc' ? 'a' : Link;
        return (
        <Destination key={it.href} href={navigationHref(it.href, params.get('date') ?? params.get('d'))} aria-current={activeNavigation(path, view, it.href) ? "page" : undefined}>
          <Icon />
          {it.label}
        </Destination>
      ); })}
    </nav>
  );
}

function NavigationFallback({ mobile = false }: { mobile?: boolean }) {
  return <nav className={mobile ? `tabbar ${styles.mobile}` : `nav ${styles.desktop}`} aria-label="Main">
    {mainNavigation('/').map(item => { const Icon = ICONS[item.icon]; return <Link key={item.href} href={item.href}>{mobile && <Icon/>}{item.label}</Link>; })}
  </nav>;
}

// Shared line icons keep the app destinations legible at narrow phone widths.
function HomeIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M3 10.5 12 3l9 7.5M5.5 9v12h13V9M9.5 21v-7h5v7" />
    </svg>
  );
}

function PicksIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M5 4h14v16l-2.3-1.5L14.3 20 12 18.5 9.7 20l-2.4-1.5L5 20z" />
      <path d="M8.5 9h7M8.5 12.5h7" />
    </svg>
  );
}

function AskIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M4 5.5h16v10H10l-4 3.5v-3.5H4z" />
      <path d="M8.5 9.5h7M8.5 12h4.5" />
    </svg>
  );
}

function YouIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5 20c1.2-3.6 3.8-5.5 7-5.5s5.8 1.9 7 5.5" />
    </svg>
  );
}
