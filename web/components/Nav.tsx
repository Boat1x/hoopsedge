"use client";

import { DatedLink as Link } from "./SlateDate";
import { usePathname, useSearchParams } from "next/navigation";
import { activeNavigation, mainNavigation, navigationHref } from '@/lib/navigation';
import { Suspense } from 'react';

const ICONS = { home: HomeIcon, picks: PicksIcon, research: AskIcon, you: YouIcon };

export function TopNav() { return <Suspense fallback={null}><TopNavContent/></Suspense>; }
function TopNavContent() {
  const path = usePathname();
  const params = useSearchParams(), view = params.get('view');
  return (
    <nav className="nav" aria-label="Main">
      {mainNavigation(path, params.get('sport')).map((it) => {
        const Destination = it.href.split('?')[0] === '/ufc' ? 'a' : Link;
        return <Destination key={it.href} href={navigationHref(it.href, params.get('date'))} aria-current={activeNavigation(path, view, it.href) ? "page" : undefined}>
          {it.label}
        </Destination>;
      })}
    </nav>
  );
}

export function TabBar() { return <Suspense fallback={null}><TabBarContent/></Suspense>; }
function TabBarContent() {
  const path = usePathname();
  const params = useSearchParams(), view = params.get('view');
  return (
    <nav className="tabbar" aria-label="Main">
      {mainNavigation(path, params.get('sport')).map((it) => { const Icon = ICONS[it.icon];
        const Destination = it.href.split('?')[0] === '/ufc' ? 'a' : Link;
        return (
        <Destination key={it.href} href={navigationHref(it.href, params.get('date'))} aria-current={activeNavigation(path, view, it.href) ? "page" : undefined}>
          <Icon />
          {it.label}
        </Destination>
      ); })}
    </nav>
  );
}

// Small line icons drawn for this app: a scoreboard, a ticket, a speech bubble, a ledger, a person.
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

function BetsIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M4 19V5M4 19h16" />
      <path d="M7.5 15l3.5-4 3 2.5 5-6" />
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
