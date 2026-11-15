'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { activeSelections, buildPersonalParlays, canSelectGame, personalParlayPrice, readPersonalTickets, ticketText, validSelections,
  type PersonalPickGame, type PersonalSelection, type PersonalTicket, type PickSide, type PickSport } from '@/lib/personalPicks';
import styles from './PersonalPicks.module.css';

export type { PersonalPickGame } from '@/lib/personalPicks';
const selectionSignature = (rows: PersonalSelection[]) => rows.map(row => `${row.gameId}:${row.side}`).sort().join('|');

export default function PersonalPicks({ sport, viewerId, games, scope, serverNow, showGames = true }: {
  sport: PickSport; viewerId: string; games: PersonalPickGame[]; scope: string; serverNow: number; showGames?: boolean;
}) {
  // A different account/date gets a fresh lifecycle: old state can never overwrite its storage.
  return <PicksWorkspace key={`${viewerId}:${sport}:${scope}`} {...{ sport, viewerId, games, scope, serverNow, showGames }} />;
}

function PicksWorkspace({ sport, viewerId, games, scope, serverNow, showGames }: {
  sport: PickSport; viewerId: string; games: PersonalPickGame[]; scope: string; serverNow: number; showGames: boolean;
}) {
  const selectionKey = `slide:picks:v1:${viewerId}:${sport}:${scope}`;
  const ticketKey = `slide:tickets:v1:${viewerId}:${sport}`;
  const [selected, setSelected] = useState<PersonalSelection[]>([]);
  const [saved, setSaved] = useState<PersonalTicket[]>([]);
  const [syncedIds, setSyncedIds] = useState<string[]>([]);
  const [syncingIds, setSyncingIds] = useState<string[]>([]);
  const [deletingIds, setDeletingIds] = useState<string[]>([]);
  const [accountMode, setAccountMode] = useState<'checking' | 'account' | 'local' | 'unavailable'>('checking');
  const [ready, setReady] = useState(false);
  const [now, setNow] = useState(serverNow);
  const [size, setSize] = useState(2);
  const [built, setBuilt] = useState(false);
  const [message, setMessage] = useState('');
  const [copyText, setCopyText] = useState('');
  const [query, setQuery] = useState('');
  const [deviceStored, setDeviceStored] = useState(true);
  const [savedOpen, setSavedOpen] = useState(false);
  const savedRef = useRef<PersonalTicket[]>([]);
  const deviceTicketIds = useRef(new Set<string>());
  const changedTickets = useRef(new Set<string>());
  const removedTickets = useRef(new Set<string>());
  const pendingSaves = useRef(new Set<string>());
  function persistTickets(tickets: PersonalTicket[]) {
    try { localStorage.setItem(ticketKey, JSON.stringify(tickets)); deviceTicketIds.current = new Set(tickets.map(ticket => ticket.id)); setDeviceStored(true); return true; }
    catch { setDeviceStored(false); return false; }
  }
  function updateTickets(update: (current: PersonalTicket[]) => PersonalTicket[]) {
    const next = update(savedRef.current);
    savedRef.current = next;
    setSaved(next);
    return persistTickets(next);
  }
  useEffect(() => {
    let previousSynced: string[] = [];
    try {
      setSelected(validSelections(JSON.parse(localStorage.getItem(selectionKey) ?? '[]')));
    } catch { setMessage('Your draft could not be read on this device. Choose your picks again.'); }
    try {
      const tickets = readPersonalTickets(JSON.parse(localStorage.getItem(ticketKey) ?? '[]'), sport);
      savedRef.current = tickets; deviceTicketIds.current = new Set(tickets.map(ticket => ticket.id)); setSaved(tickets);
    } catch { setMessage('Saved tickets could not be read on this device. Your account copy will load when connected.'); }
    try {
      const value = JSON.parse(localStorage.getItem(`${ticketKey}:synced`) ?? '[]');
      if (Array.isArray(value)) previousSynced = value.filter(id => typeof id === 'string');
      setSyncedIds(previousSynced);
    } catch { /* A damaged sync marker must not hide otherwise valid tickets. */ }
    setReady(true);
    const controller = new AbortController();
    const timeout = setTimeout(() => { setAccountMode('unavailable'); controller.abort(); }, 10_000);
    fetch(`/api/personal-parlays?sport=${sport}`, { signal: controller.signal, cache: 'no-store' }).then(async response => {
      if (!response.ok) throw new Error('Account unavailable');
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (data.mode === 'local') { setAccountMode('local'); return; }
      if (data.mode !== 'account') throw new Error('Account unavailable');
      setAccountMode('account');
      // Merge unrelated account tickets even if this device saved while loading.
      // Locally changed IDs win over an older GET; deleted IDs cannot return.
      const tickets = readPersonalTickets(data.tickets, sport).filter(ticket => !removedTickets.current.has(ticket.id));
      const remoteIds = new Set(tickets.map(ticket => ticket.id));
      setSyncedIds(current => [...new Set([...current.filter(id => !previousSynced.includes(id) || remoteIds.has(id) || changedTickets.current.has(id)), ...remoteIds])]
        .filter(id => !removedTickets.current.has(id)));
      updateTickets(current => [...new Map([
        ...current.filter(ticket => !previousSynced.includes(ticket.id) || remoteIds.has(ticket.id) || changedTickets.current.has(ticket.id)),
        ...tickets.filter(ticket => !changedTickets.current.has(ticket.id))].map(ticket => [ticket.id, ticket])).values()]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 100));
    }).catch(() => { if (!controller.signal.aborted) setAccountMode('unavailable'); })
      .finally(() => clearTimeout(timeout));
    return () => { controller.abort(); clearTimeout(timeout); };
  }, [selectionKey, ticketKey, sport]);
  useEffect(() => {
    if (!ready || accountMode !== 'account') return;
    try {
      localStorage.setItem(`${ticketKey}:synced`, JSON.stringify(syncedIds));
    } catch { /* The account copy is still available on other devices. */ }
  }, [ready, accountMode, ticketKey, syncedIds]);
  useEffect(() => {
    const revealSaved = () => { if (window.location.hash === '#saved-parlays') setSavedOpen(true); };
    revealSaved(); window.addEventListener('hashchange', revealSaved);
    return () => window.removeEventListener('hashchange', revealSaved);
  }, []);
  useEffect(() => {
    const start = performance.now();
    const tick = () => setNow(Math.max(Date.now(), serverNow + performance.now() - start));
    tick();
    const id = setInterval(tick, 1000);
    window.addEventListener('focus', tick); document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(id); window.removeEventListener('focus', tick); document.removeEventListener('visibilitychange', tick); };
  }, [serverNow]);
  const active = useMemo(() => activeSelections(selected, games, now), [selected, games, now]);
  const hasUpcoming = games.some(game => canSelectGame(game, now));
  const combinations = useMemo(() => built ? buildPersonalParlays(active, size) : [], [active, size, built]);
  const byId = useMemo(() => new Map(games.map(game => [game.id, game])), [games]);
  function choose(game: PersonalPickGame, side: PickSide) {
    if (!ready || !canSelectGame(game, Math.max(now, Date.now()))) return;
    const already = selected.find(p => p.gameId === game.id);
    const next = selected.filter(p => p.gameId !== game.id);
    if (already?.side !== side) next.push({ gameId: game.id, side });
    updateSelections(next); setBuilt(false);
  }
  function updateSelections(next: PersonalSelection[]) {
    setSelected(next);
    try { localStorage.setItem(selectionKey, JSON.stringify(next)); }
    catch { setMessage('Device storage is unavailable. These picks will last until you leave this page.'); }
  }
  function makeTicket(legs: PersonalSelection[]): PersonalTicket {
    return { id: crypto.randomUUID(), createdAt: new Date(Math.max(now, Date.now())).toISOString(), sport, legs: legs.map(leg => {
      const game = byId.get(leg.gameId)!;
      return { ...leg, label: game[leg.side].name, matchup: `${game.away.abbr} at ${game.home.abbr}`, startTime: game.startTime! };
    }) };
  }
  async function syncTicket(ticket: PersonalTicket) {
    changedTickets.current.add(ticket.id);
    setSyncingIds(ids => [...new Set([...ids, ticket.id])]);
    try {
      const response = await fetch(`/api/personal-parlays?sport=${sport}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ticket }), signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error('Account unavailable');
      const data = await response.json();
      if (data.mode === 'local') {
        setAccountMode('local');
        setMessage(persistTickets(savedRef.current) ? 'Parlay saved on this device.' : 'Device storage is unavailable. Copy this ticket before leaving the page.');
        return;
      }
      const remote = readPersonalTickets([data.ticket], sport)[0];
      if (data.mode !== 'account' || !remote) throw new Error('Invalid account response');
      setAccountMode('account');
      setSyncedIds(ids => [...new Set([...ids, remote.id])]);
      updateTickets(current => current.map(row => row.id === remote.id ? remote : row));
      setMessage('Parlay saved to your Slide account.');
    } catch { setMessage(persistTickets(savedRef.current)
      ? 'Saved on this device. Account sync is unavailable; use Sync when you are back online.'
      : 'Account sync and device storage are unavailable. This ticket is only open on this page; copy it before leaving.'); }
    finally { setSyncingIds(ids => ids.filter(id => id !== ticket.id)); }
  }
  async function saveTicket(legs: PersonalSelection[]) {
    if (activeSelections(legs, games, Math.max(now, Date.now())).length !== legs.length) { setMessage('One of these games has closed. Choose upcoming games.'); return; }
    const key = selectionSignature(legs);
    if (pendingSaves.current.has(key) || savedRef.current.some(ticket => selectionSignature(ticket.legs) === key)) {
      setMessage('This parlay is already saved.'); return;
    }
    pendingSaves.current.add(key);
    const ticket = makeTicket(legs);
    changedTickets.current.add(ticket.id);
    const stored = updateTickets(current => [ticket, ...current].slice(0, 100));
    setSavedOpen(true);
    setMessage(stored ? 'Parlay saved on this device.' : 'Device storage is unavailable. Trying your Slide account…');
    try { await syncTicket(ticket); } finally { pendingSaves.current.delete(key); }
  }
  async function removeTicket(id: string) {
    changedTickets.current.add(id);
    setDeletingIds(ids => [...new Set([...ids, id])]);
    const account = syncedIds.includes(id), deviceCopy = deviceTicketIds.current.has(id);
    if (account) {
      try {
        const response = await fetch(`/api/personal-parlays?sport=${sport}`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }), signal: AbortSignal.timeout(10_000) });
        if (!response.ok) throw new Error('Account unavailable');
        setSyncedIds(ids => ids.filter(value => value !== id));
      } catch { setMessage('Could not remove this account ticket. Try again when connected.'); setDeletingIds(ids => ids.filter(value => value !== id)); return; }
    }
    const previous = savedRef.current;
    const persisted = updateTickets(current => current.filter(ticket => ticket.id !== id));
    if (!persisted && !account && deviceCopy) {
      savedRef.current = previous; setSaved(previous); setDeviceStored(deviceStored);
      setMessage('This browser could not remove its saved copy. The ticket is still shown; try again when device storage is available.');
      setDeletingIds(ids => ids.filter(value => value !== id)); return;
    }
    removedTickets.current.add(id);
    setMessage(persisted ? 'Parlay removed.' : account
      ? 'Removed from your account. This browser could not clear its device copy; it may reappear while offline.'
      : 'Session copy removed. Device storage is still unavailable.');
    setDeletingIds(ids => ids.filter(value => value !== id));
  }
  async function share(ticket: PersonalTicket) {
    const text = ticketText(ticket);
    try {
      if (navigator.share) { await navigator.share({ title: `My ${sport} parlay`, text }); setMessage('Share sheet opened.'); }
      else if (navigator.clipboard) { await navigator.clipboard.writeText(text); setMessage('Parlay copied.'); }
      else setCopyText(text);
    } catch (error) { if (!(error instanceof Error && error.name === 'AbortError')) setCopyText(text); }
  }
  const visible = games.filter(game => `${game.home.name} ${game.away.name} ${game.home.abbr} ${game.away.abbr}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <section className={styles.workspace} aria-label={`${sport} personal picks`}>
    {(hasUpcoming || selected.length > 0) && <div className={styles.slip} id="my-picks" data-empty={active.length === 0}>
      <div><h2>Your picks <span>{active.length}</span></h2><p>Pick a winner from each game, then create your parlays.</p></div>
      {hasUpcoming && <div className={styles.controls}>
        <label>Legs<select value={size} onChange={event => { setSize(Number(event.target.value)); setBuilt(false); }}>{[2,3,4,5,6,7,8].map(n => <option key={n} value={n}>{n} legs</option>)}</select></label>
        <button className={styles.primary} disabled={!ready || active.length < size} onClick={() => setBuilt(true)}>Create parlays</button>
      </div>}
      {active.length > 0 && <div className={styles.selected}>{active.map(pick => <button key={pick.gameId} onClick={() => { updateSelections(selected.filter(row => row.gameId !== pick.gameId)); setBuilt(false); }} aria-label={`Remove ${byId.get(pick.gameId)![pick.side].name}`}>{byId.get(pick.gameId)![pick.side].abbr} <span aria-hidden="true">×</span></button>)}<button onClick={() => { updateSelections([]); setBuilt(false); }}>Clear</button></div>}
      {selected.length > active.length && <p className={styles.note}>Started or unavailable picks are excluded. <button className={styles.textButton} onClick={() => updateSelections(active)}>Clear closed picks</button></p>}
      {hasUpcoming && active.length < size && <p className={styles.note}>Select {size - active.length} more {size - active.length === 1 ? 'game' : 'games'} for a {size}-leg parlay.</p>}
    </div>}
    {message && <p role="status" className={styles.note}>{message}</p>}
    {copyText && <label className={styles.copy}>Copy your parlay<textarea readOnly value={copyText} onFocus={event => event.currentTarget.select()} /><button onClick={() => setCopyText('')}>Close</button></label>}
    {built && <section className={styles.results} aria-label="Your parlay combinations">
      <div className={styles.heading}><h2>Your parlays</h2><span>{combinations.length}{combinations.length === 60 ? ' · first 60 combinations' : ' combinations'}</span></div>
      <p className={styles.note}>These are your selections. Confirm the full ticket price at your book; no sportsbook quote or bet is created here.</p>
      {!combinations.length && <p>Not enough upcoming picks remain. Choose more games or fewer legs.</p>}
      <div className={styles.tickets}>{combinations.map(legs => { const price = personalParlayPrice(legs, games, now), savedTicket = saved.find(ticket => selectionSignature(ticket.legs) === selectionSignature(legs)); return <article className={styles.ticket} key={legs.map(p => `${p.gameId}:${p.side}`).join('|')}><strong>{legs.length}-leg parlay</strong><ul>{legs.map(leg => <li key={leg.gameId}>{byId.get(leg.gameId)![leg.side].name} <span>to win</span></li>)}</ul>{price && <p className={styles.note}>Calculated odds {price.american > 0 ? '+' : ''}{price.american} · {price.book} singles<br/>Not a confirmed parlay quote.</p>}<div className={styles.actions}><button disabled={Boolean(savedTicket)} onClick={() => saveTicket(legs)}>{savedTicket ? syncingIds.includes(savedTicket.id) ? 'Saving…' : !syncedIds.includes(savedTicket.id) && !deviceStored ? 'This session only' : 'Saved' : 'Save parlay'}</button><button onClick={() => share(makeTicket(legs))}>Share</button></div></article>; })}</div>
    </section>}
    {showGames && <>
      <div className={styles.heading}><h2>Pick your winners</h2><label><span className="visually-hidden">Find a team</span><input type="search" placeholder="Find a team…" value={query} onChange={event => setQuery(event.target.value)} /></label></div>
      <div className={styles.games}>{visible.map(game => {
        const open = canSelectGame(game, now);
        return <article className={styles.game} key={game.id} aria-label={`${game.away.abbr} at ${game.home.abbr}`}>
          <div className={styles.gameTop}><time dateTime={game.startTime ?? undefined}>{game.startTime && Number.isFinite(Date.parse(game.startTime)) ? new Date(game.startTime).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' }) + ' ET' : 'Time to be confirmed'}</time><span>{game.status === 'scheduled' ? open ? 'Upcoming' : 'Picks closed' : game.status}</span></div>
          <div className={styles.teams}>{(['away', 'home'] as const).map(side => {
            const score = side === 'home' ? game.homeScore : game.awayScore;
            const p = game.homeProbability;
            const chance = typeof p === 'number' && Number.isFinite(p) && p > 0 && p < 1 ? side === 'home' ? p : 1 - p : null;
            return <button className={styles.team} key={side} disabled={!ready || !open} aria-pressed={selected.some(pick => pick.gameId === game.id && pick.side === side)} onClick={() => choose(game, side)} aria-label={`Pick ${game[side].name} to win`}>
              <span className={styles.abbr}>{game[side].abbr}</span><span className={styles.teamName}>{game[side].name}</span>
              {(game.status === 'live' || game.status === 'final') && typeof score === 'number' ? <strong>{score}</strong> : chance !== null && open ? <small>{Math.round(chance * 100)}% model estimate</small> : <small>{open ? 'Tap to pick' : 'Selections closed'}</small>}
              {game.quote && Number.isFinite(game.quote[side]) && Math.abs(game.quote[side]) >= 100 && <small>{game.quote.book} {game.quote[side] > 0 ? '+' : ''}{game.quote[side]} · {Date.parse(game.quote.quotedAt) <= now && now - Date.parse(game.quote.quotedAt) < 20 * 60_000 && open && (game.quote.cutoffAt == null || now < Date.parse(game.quote.cutoffAt)) ? 'recorded price' : 'older snapshot'}</small>}
              {selected.some(pick => pick.gameId === game.id && pick.side === side) && <span className={styles.chosen}>✓ Your pick</span>}
            </button>;
          })}</div>
          {(game.summary || game.detailHref) && <div className={styles.gameFoot}>{game.summary && <p>{game.summary}</p>}{game.detailHref && <Link href={game.detailHref}>Stats & research →</Link>}</div>}
        </article>;
      })}</div>
      {!visible.length && <p className={styles.empty}>{games.length ? 'No teams match this search.' : 'No games available for this slate. Try another date or refresh the board.'}{query && <button className={styles.textButton} onClick={() => setQuery('')}>Clear search</button>}</p>}
    </>}
    <details className={styles.saved} id="saved-parlays" open={savedOpen} onToggle={event => setSavedOpen(event.currentTarget.open)}><summary>Saved parlays <span>{saved.length}</span></summary><p className={styles.note}>{accountMode === 'checking' ? 'Loading your account tickets…' : accountMode === 'account' ? deviceStored ? 'Account tickets follow you across devices. Unsynced tickets remain on this device.' : 'Account tickets follow you across devices. Unsynced tickets are only open in this session.' : accountMode === 'local' ? 'These tickets stay in this browser.' : 'Account sync is unavailable. Your device copies are shown below.'} These are personal tickets, not placed bets.</p>
      {ready && accountMode !== 'checking' && !saved.length && <p>No saved parlays yet. Create a ticket above and save the ones you like.</p>}
      <div className={styles.tickets}>{saved.map(ticket => <article className={styles.ticket} key={ticket.id}><strong>{ticket.legs.length}-leg {sport} parlay</strong><small>{new Date(ticket.createdAt).toLocaleDateString('en-US')} · {syncingIds.includes(ticket.id) ? 'Syncing…' : syncedIds.includes(ticket.id) ? 'Account' : deviceStored ? 'This device' : 'This session'}</small><ul>{ticket.legs.map(leg => <li key={leg.gameId}>{leg.label} <span>to win · {leg.matchup}</span></li>)}</ul><div className={styles.actions}><button onClick={() => share(ticket)}>Share</button>{!syncedIds.includes(ticket.id) && accountMode !== 'local' && <button disabled={syncingIds.includes(ticket.id) || deletingIds.includes(ticket.id)} onClick={() => syncTicket(ticket)}>{syncingIds.includes(ticket.id) ? 'Syncing…' : 'Sync'}</button>}<button disabled={syncingIds.includes(ticket.id) || deletingIds.includes(ticket.id)} onClick={() => removeTicket(ticket.id)}>{deletingIds.includes(ticket.id) ? 'Removing…' : 'Remove'}</button></div></article>)}</div>
    </details>
  </section>;
}
