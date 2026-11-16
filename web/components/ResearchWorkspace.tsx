'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { SPORTS, type Sport } from '@/lib/sports';
import { addDays } from '@/lib/nfl/dates';
import { easternDate, validDate } from '@/lib/slateDate';
import type { AdvisorEvent } from '@/lib/advisor/types';
import type { ResearchData } from '@/lib/researchData';
import { researchEventOrder, researchGameHref, researchMatches, researchModelAvailable } from '@/lib/research';
import { advisorQuoteStatus } from '@/lib/advisor/engine';
import styles from './ResearchWorkspace.module.css';

const stamp = (value: string | null) => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) : 'Time unavailable';
const day = (value: string) => new Date(`${value}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'America/New_York', weekday: 'long', month: 'short', day: 'numeric' });

export default function ResearchWorkspace({ initialSport, initialDate }: { initialSport: Sport; initialDate: string }) {
  const router = useRouter(), params = useSearchParams();
  const sport = SPORTS.find(s => s.id === params.get('sport'))?.id ?? initialSport;
  const queryDate = params.get('date') ?? params.get('d');
  const date = validDate(queryDate) ? queryDate : initialDate;
  const [data, setData] = useState<ResearchData | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [reload, setReload] = useState(0), [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all'), [now, setNow] = useState(0);
  const scope = `${sport}:${date}`;
  const [loadedScope, setLoadedScope] = useState('');
  const activeData = loadedScope === scope ? data : null;
  const pending = loading || loadedScope !== scope;
  function change(nextSport: Sport, nextDate = date) {
    setSearch(''); setFilter('all');
    router.push(`/research?sport=${nextSport}&date=${nextDate}`, { scroll: false });
  }
  useEffect(() => {
    let active = true;
    const controller = new AbortController(), timeout = window.setTimeout(() => controller.abort(), 65_000);
    setLoading(true); setError('');
    setData(previous => loadedScope === scope ? previous : null);
    fetch(`/api/research?sport=${sport}&date=${date}`, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        const body = await response.json();
        if (!response.ok) throw Error(response.status === 401 ? 'Your session ended. Sign in again to load research.' : body.error || 'The sports feed could not be reached. Try again.');
        if (!Array.isArray(body.events)) throw Error('The sports feed returned an incomplete response. Try again.');
        if (active) { setData(body); setLoadedScope(scope); }
        if (active && (body as ResearchData).analysisPending) {
          const detail = await fetch(`/api/research?sport=${sport}&date=${date}&full=1`, { cache: 'no-store', signal: controller.signal });
          const enriched = await detail.json();
          if (!detail.ok || !Array.isArray(enriched.events)) throw Error('Player analysis could not finish loading. The schedule remains available; refresh to retry.');
          if (active) setData(enriched);
        }
      }).catch(cause => { if (active) { setError(controller.signal.aborted ? 'This feed is taking too long. Retry or switch sports while it recovers.' : cause.message); setLoadedScope(scope); } })
      .finally(() => { window.clearTimeout(timeout); if (active) setLoading(false); });
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); };
  }, [sport, date, scope, reload]);
  useEffect(() => {
    const received = performance.now(), serverAt = Date.parse(data?.asOf ?? '');
    const tick = () => setNow(Math.max(Date.now(), Number.isFinite(serverAt) ? serverAt + performance.now() - received : 0));
    tick(); const timer = window.setInterval(tick, 30_000); return () => window.clearInterval(timer);
  }, [data?.asOf]);
  const events = activeData?.events.filter(e => e.sport === sport) ?? [];
  const visible = useMemo(() => events.filter(e => researchMatches(e, search) && (filter === 'all' || e.status === filter)).sort(researchEventOrder), [events, search, filter]);
  const modelCount = events.filter(e => e.selections.some(s => researchModelAvailable(s.model, now))).length;
  const unavailable = activeData?.warnings.some(w => /source data is temporarily unavailable|schedule is temporarily unavailable|schedule verification is unavailable/i.test(w));
  return <div className={styles.workspace}>
    <header className={styles.header}><div><h1>Research</h1><p>The matchups. The stats. The full picture.</p></div><Link href={`/advisor?sport=${sport}&date=${date}`} className={styles.build}>Build a parlay</Link></header>
    <nav className={styles.sports} aria-label="Research sport">{SPORTS.map(item => <button key={item.id} type="button" aria-label={`${item.id} ${item.label}`} aria-pressed={sport === item.id} onClick={() => change(item.id)}><strong>{item.id}</strong><span>{item.label}</span></button>)}</nav>
    <div className={styles.toolbar}><div><h2>{sport === 'UFC' && date === easternDate() ? 'Next fight card' : sport === 'NFL' ? 'This week in football' : day(date)}</h2><p>{sport === 'UFC' ? 'Fighter matchups and available model evidence' : sport === 'NFL' ? 'All games in the selected NFL week' : 'Team statistics and available player projections'}</p></div><div className={styles.dateControls}>
      <button type="button" aria-label={sport === 'NFL' ? 'Previous week' : 'Previous day'} onClick={() => change(sport, addDays(date, sport === 'NFL' ? -7 : -1))}>‹</button>
      <label><span className="visually-hidden">Research date</span><input aria-label="Research date" type="date" value={date} onChange={e => { if (validDate(e.target.value)) change(sport, e.target.value); }}/></label>
      <button type="button" aria-label={sport === 'NFL' ? 'Next week' : 'Next day'} onClick={() => change(sport, addDays(date, sport === 'NFL' ? 7 : 1))}>›</button>
      {date !== easternDate() && <button type="button" onClick={() => change(sport, easternDate())}>Today</button>}
    </div></div>
    <div className={styles.filters}><label className={styles.search}><span className="visually-hidden">Find a team, fighter or player</span><input type="search" placeholder="Find a team, fighter or player" aria-label="Find a team, fighter or player" value={search} maxLength={100} onChange={e => setSearch(e.target.value)}/></label><label><span className="visually-hidden">Game status</span><select aria-label="Game status" value={filter} onChange={e => setFilter(e.target.value)}><option value="all">All matchups</option><option value="scheduled">Upcoming</option><option value="live">Live</option><option value="final">Finished</option></select></label><button type="button" className={styles.refresh} disabled={pending} onClick={() => setReload(x => x + 1)}>{pending ? 'Loading…' : 'Refresh'}</button></div>
    {activeData?.demo && <p className={styles.notice}>Demo data for local testing. These are not current games or offers.</p>}
    {pending && activeData && <p className={styles.notice} role="status">{activeData.analysisPending ? 'Schedule loaded. Adding player statistics and matchup projections…' : 'Checking for updated research…'}</p>}
    {error && <div className={styles.error} role="alert"><p>{error}</p><button onClick={() => setReload(x => x + 1)} disabled={pending}>Try again</button>{/session/.test(error) && <a href={`/login?next=${encodeURIComponent(`/research?sport=${sport}&date=${date}`)}`}>Sign in</a>}</div>}
    {pending && !activeData ? <section className={styles.loading} role="status"><h2>Loading {sport} matchups</h2><p>Getting the schedule, stats and available projections. You can switch sports at any time.</p><div/><div/><div/></section> : <>
      <div className={styles.summary} role="status"><span>{visible.length} of {events.length} {sport === 'UFC' ? 'fights' : 'matchups'}{modelCount > 0 ? ` · ${modelCount} with model research` : ''}</span>{activeData && <span>Checked {stamp(activeData.asOf)}</span>}</div>
      {!!events.length && !modelCount && <p className={styles.notice}>{sport === 'NFL' ? 'Team form and scoring history are available. NFL win probabilities are not published.' : 'Model projections are not published for these matchups yet. Available stats and recorded prices are shown below.'}</p>}
      {!visible.length && <section className={styles.empty}><h2>{events.length ? 'No matchups match your filters' : error || unavailable ? `${sport} data could not load` : sport === 'UFC' ? 'No fight card found for this date' : 'No games scheduled in this view'}</h2><p>{events.length ? 'Try a team name or clear your filters.' : error || unavailable ? 'Retry the feed or open the sport board to check its latest status.' : sport === 'UFC' ? 'Choose Today to look for the next announced card, or select a fight date.' : 'Choose another date to explore more matchups.'}</p>{events.length ? <button onClick={() => { setSearch(''); setFilter('all'); }}>Clear filters</button> : <div><button onClick={() => setReload(x => x + 1)}>Retry feed</button><a href={`/${sport.toLowerCase()}`}>Open {sport} board</a></div>}</section>}
      <section className={styles.matchups} aria-label={`${sport} research matchups`}>{visible.map(event => <Matchup key={`${scope}:${event.id}`} event={event} date={date} now={now}/>)}</section>
    </>}
    {activeData && <details className={styles.sources}><summary>Data sources and coverage</summary><p>Refreshing checks available schedules, statistics and saved prices. It does not create a new model forecast or request new sportsbook quotes.</p>{activeData.warnings.map((warning, i) => <p key={i}>{warning}</p>)}<Link href={sport === 'NFL' ? `/nfl?date=${date}&view=research` : `/quant?sport=${sport}`}>Detailed model information</Link></details>}
  </div>;
}

function Matchup({ event, date, now }: { event: AdvisorEvent; date: string; now: number }) {
  const [playerSearch, setPlayerSearch] = useState(''), [book, setBook] = useState('');
  const facts = event.facts.filter((f, i, rows) => rows.findIndex(other => other.label === f.label && other.value === f.value) === i);
  const priority = (label: string) => / record$|official score/i.test(label) ? 0 : /points.*game|scoring|regulation goals|prior form/i.test(label) ? 1 : 2;
  const featured = [...facts].sort((a, b) => priority(a.label) - priority(b.label)).slice(0, 4);
  const models = event.selections.filter(s => researchModelAvailable(s.model, now));
  const players = models.filter(s => s.market === 'player' && s.side === 'over' && s.label.toLowerCase().includes(playerSearch.toLowerCase()));
  const books = [...new Map(event.selections.flatMap(s => s.quotes.map(q => [q.bookKey, q.book] as const))).entries()];
  const selectedBook = books.some(([key]) => key === book) ? book : books.find(([key]) => key === 'draftkings')?.[0] ?? books[0]?.[0];
  const prices = event.selections.flatMap(selection => selection.quotes.filter(q => q.bookKey === selectedBook).map(quote => ({ selection, quote })));
  return <article className={styles.matchup} aria-label={event.label}>
    <div className={styles.matchupHead}><div><p className={styles.time}>{stamp(event.startsAt)}</p><h3>{event.label}</h3></div><span className={styles.status} data-status={event.status}>{({ scheduled: 'Upcoming', live: 'Live', final: 'Final', postponed: 'Postponed', unknown: 'Status unconfirmed' })[event.status]}</span></div>
    {featured.length > 0 ? <dl className={styles.preview}>{featured.map(f => <div key={f.id}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl> : <p className={styles.noStats}>Matchup listed. Detailed statistics are not available from this feed yet.</p>}
    <details className={styles.details}><summary>View stats & projections <span aria-hidden="true">+</span></summary><div className={styles.detailBody}>
      <h4>Matchup statistics</h4>{facts.length ? <dl className={styles.facts}>{facts.map(f => <div key={f.id}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl> : <p>No additional statistics were returned for this matchup.</p>}
      {models.some(s => s.market === 'moneyline') && <><h4>Recorded model estimates</h4><p className={styles.caption}>Research estimates, not guaranteed outcomes. Source times and limitations are below.</p><dl className={styles.facts}>{models.filter(s => s.market === 'moneyline').slice(0, 2).map(s => <div key={s.id}><dt>{s.label}</dt><dd>{(s.model!.probability! * 100).toFixed(1)}%</dd></div>)}</dl></>}
      {models.some(s => s.market === 'player') && <><h4>Player projections</h4><input type="search" aria-label={`Search players in ${event.label}`} placeholder="Search players" value={playerSearch} onChange={e => setPlayerSearch(e.target.value)}/><p className={styles.caption}>Model thresholds and probabilities; sportsbook prices are separate.</p><dl className={styles.facts}>{players.slice(0, 30).map(s => <div key={s.id}><dt>{s.label}</dt><dd>{(s.model!.probability! * 100).toFixed(1)}%</dd></div>)}</dl>{!players.length && <p>No players match this search.</p>}{players.length > 30 && <p>Showing 30 of {players.length} projections. Search a player to narrow the list.</p>}</>}
      {!models.length && <p className={styles.caption}>No usable model forecast is published for this matchup.</p>}
      {!!books.length && <><h4>Recorded sportsbook prices</h4><label className={styles.book}>Sportsbook<select aria-label={`Sportsbook for ${event.label}`} value={selectedBook} onChange={e => setBook(e.target.value)}>{books.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label><dl className={styles.facts}>{prices.slice(0, 12).map(({ selection, quote }) => <div key={quote.id}><dt>{selection.label}<small className={styles.priceTime}>{stamp(quote.quotedAt)} · {advisorQuoteStatus(event, selection, quote, now) === 'fresh' ? 'Recent quote' : 'Historical quote'}</small></dt><dd>{quote.american > 0 ? '+' : ''}{quote.american}</dd></div>)}</dl><p className={styles.caption}>Saved single prices may have changed. They are not confirmed parlay prices.</p></>}
      <a className={styles.detailLink} href={researchGameHref(event, date)}>{event.sport === 'UFC' ? 'Open UFC board' : 'Open full matchup'}</a>
      <details className={styles.sources}><summary>Sources and limitations</summary><p>Event evidence: {stamp(event.evidenceAt)}</p>{[...new Set(facts.map(f => `${f.source} · ${stamp(f.asOf)}`))].map(source => <p key={source}>{source}</p>)}{[...new Set([...event.warnings, ...models.flatMap(s => s.model?.limitations ?? [])])].map((warning, i) => <p key={i}>{warning}</p>)}</details>
    </div></details>
  </article>;
}
