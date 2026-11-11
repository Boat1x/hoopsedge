"use client";

import { DatedLink as Link } from "./SlateDate";
import { usePathname } from "next/navigation";

const ITEMS: { href: string; label: string; wide?: string; icon: () => React.JSX.Element }[] = [
  { href: "/", label: "Board", icon: BoardIcon },
  { href: "/picks", label: "Picks", icon: PicksIcon },
  { href: "/quant", label: "Quant", icon: BetsIcon },
  { href: "/ask", label: "Ask", wide: "Ask Slide", icon: AskIcon },
  { href: "/bets", label: "Bets", icon: BetsIcon },
  { href: "/you", label: "You", icon: YouIcon },
];

function isActive(path: string, href: string) {
  return href === "/" ? path === "/" || path.startsWith("/game") || path === "/nhl" : path.startsWith(href);
}

export function TopNav() {
  const path = usePathname();
  return (
    <nav className="nav" aria-label="Main">
      {ITEMS.map((it) => (
        <Link key={it.href} href={it.href} aria-current={isActive(path, it.href) ? "page" : undefined}>
          {it.wide ?? it.label}
        </Link>
      ))}
    </nav>
  );
}

export function TabBar() {
  const path = usePathname();
  return (
    <nav className="tabbar" aria-label="Main">
      {ITEMS.map((it) => (
        <Link key={it.href} href={it.href} aria-current={isActive(path, it.href) ? "page" : undefined}>
          <it.icon />
          {it.label}
        </Link>
      ))}
    </nav>
  );
}

// Small line icons drawn for this app: a scoreboard, a ticket, a speech bubble, a ledger, a person.
function BoardIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="1.5" />
      <path d="M3 10h18M9 10v9M15 10v9" />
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
