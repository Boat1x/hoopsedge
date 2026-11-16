"use client";

import { Suspense } from 'react';
import Link from "next/link";
import { useSearchParams } from 'next/navigation';
import styles from "./SportNav.module.css";
import { SPORTS, type Sport } from '@/lib/sports';

export default function SportNav({ sport }: { sport: Sport }) {
  return <Suspense fallback={<SportLinks sport={sport}/>}><CurrentSportLinks sport={sport}/></Suspense>;
}
function CurrentSportLinks({ sport }: { sport: Sport }) {
  const params = useSearchParams();
  return <SportLinks sport={sport} view={params.get('view')} date={sport === 'NFL' ? params.get('date') : params.get('d')}/>;
}
function SportLinks({ sport, view, date }: { sport: Sport; view?: string | null; date?: string | null }) {
  const href = (item: typeof SPORTS[number]) => {
    if (view === 'research') return `/research?sport=${item.id}${item.id === sport && date ? `&date=${date}` : ''}`;
    if (item.id === 'UFC') return view === 'picks' ? '/ufc?view=results' : view === 'results' ? '/ufc?panel=record' : item.href;
    const params = new URLSearchParams();
    if (view && ['picks', 'research', 'results'].includes(view)) params.set('view', view);
    if (item.id === sport && date && /^\d{4}-\d{2}-\d{2}$/.test(date) && ['NBA', 'NFL'].includes(sport)) params.set(sport === 'NBA' ? 'd' : 'date', date);
    return `${item.href}${params.size ? `?${params}` : ''}`;
  };
  return <nav className={styles.sports} aria-label="Sport">
    {SPORTS.map(item => item.id === 'UFC'
      ? <a key={item.id} href={href(item)} aria-current={sport === item.id ? 'page' : undefined}>{item.id} <span>{item.label}</span></a>
      : <Link key={item.id} href={href(item)} aria-current={sport === item.id ? 'page' : undefined}>{item.id} <span>{item.label}</span></Link>)}
  </nav>;
}
