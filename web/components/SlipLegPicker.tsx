"use client";
import { useEffect, useState } from 'react';
import { useSlip, MAX_LEGS } from './SlipProvider';
import { conflicts, legLabel, sameLeg } from '@/lib/legs';
import { legFromPick } from '@/lib/slip';
import { freshQuote } from '@/lib/market';
import { materialVerified } from '@/lib/material';
import { american } from '@/lib/format';
import type { Pick } from '@/lib/types';
import styles from './NbaControls.module.css';

type GameOption = { id: string; home: string; away: string };
const PAGE_SIZE = 40;
/** Adds to the existing ticket, with independent request lifecycles for games and selections. */
export function SlipLegPicker() {
  const slip = useSlip();
  const open = slip.legPickerOpen, setOpen = slip.setLegPickerOpen;
  const [games, setGames] = useState<GameOption[]>([]), [game, setGame] = useState('');
  const [rows, setRows] = useState<Pick[]>([]), [query, setQuery] = useState(''), [market, setMarket] = useState('all');
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [loadingGames, setLoadingGames] = useState(false), [loadingRows, setLoadingRows] = useState(false);
  const [shown, setShown] = useState(PAGE_SIZE), [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    setGames([]); setGame(''); setRows([]); setError(''); setNotice(''); setQuery(''); setMarket('all'); setLoadingGames(true);
    fetch(`/api/slip-options?d=${slip.date}`, { signal: abort.signal, cache: 'no-store' }).then(async r => {
      const data = await r.json();
      if (!r.ok || !Array.isArray(data)) throw Error(data.error ?? 'Could not load games.');
      if (abort.signal.aborted) return;
      setGames(data); setGame(data.find((g: GameOption) => !slip.started(g.id))?.id ?? '');
    }).catch(e => { if (!abort.signal.aborted) setError(e.message); })
      .finally(() => { if (!abort.signal.aborted) setLoadingGames(false); });
    return () => abort.abort();
  }, [open, slip.date, retry]);
  useEffect(() => {
    setRows([]); setNotice(''); setShown(PAGE_SIZE);
    if (!game || !open) { setLoadingRows(false); return; }
    const abort = new AbortController();
    setError(''); setLoadingRows(true);
    fetch(`/api/picks/${slip.date}?g=${game}&v=${encodeURIComponent(slip.quoteSnapshotId ?? '')}`, { signal: abort.signal, cache: 'no-store' }).then(async r => {
      const data = await r.json();
      if (!r.ok || !Array.isArray(data)) throw Error(data.error ?? 'Could not load selections.');
      if (!abort.signal.aborted) setRows(data);
    }).catch(e => { if (!abort.signal.aborted) setError(e.message); })
      .finally(() => { if (!abort.signal.aborted) setLoadingRows(false); });
    return () => abort.abort();
  }, [game, open, slip.date, slip.quoteSnapshotId]);
  useEffect(() => { setShown(PAGE_SIZE); }, [query, market]);
  const teams = games.find(g => g.id === game);
  const choices = rows.filter(p => p.market !== 'spread' && (market === 'all' || p.market === market)
    && `${p.label ?? ''} ${p.player ?? ''} ${p.stat ?? ''} ${p.selection} ${p.market} ${teams?.home} ${teams?.away}`.toLowerCase().includes(query.trim().toLowerCase()));
  const loading = loadingGames || loadingRows;
  if (slip.retained) return null;
  return <section className={styles.picker} aria-label="Add a leg to your parlay">
    <div className={styles.pickerHeader}><h3>Add a selection</h3><button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Done' : '＋ Add leg'}</button></div>
    {open && <>
      <div className={styles.filters}>
        <label>Game<select value={game} disabled={loadingGames} onChange={e => { setGame(e.target.value); setQuery(''); setMarket('all'); }}><option value="">Choose a game</option>{games.map(g => <option key={g.id} value={g.id} disabled={slip.started(g.id)}>{g.away} at {g.home}{slip.started(g.id) ? ' · Closed' : ''}</option>)}</select></label>
        {game && <><label>Search players or markets<input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Player, points, over…"/></label>
          <label>Market<select value={market} onChange={e => setMarket(e.target.value)}><option value="all">All markets</option><option value="moneyline">Winner</option><option value="total">Game total</option><option value="team_total">Team total</option><option value="player">Player props</option></select></label></>}
      </div>
      {loading && <p role="status">Loading available selections…</p>}
      {error && <div role="alert"><p>{error}</p><button type="button" className="btn" onClick={() => setRetry(n => n + 1)}>Try again</button></div>}
      {notice && <p role="status">{notice}</p>}
      {!loading && !error && !game && <p className="hint">No open games have published selections for this date. <a href={`/nba?d=${slip.date}`}>View games and choose your own winners.</a></p>}
      {!loading && !error && game && !choices.length && <p>{rows.length ? 'No matching selections. Try another market or search.' : 'No selections are recorded for this game. Choose another game.'}</p>}
      {slip.legs.length >= MAX_LEGS && <p className="hint">Your slip has {MAX_LEGS} legs. Remove one before adding another.</p>}
      <div className={styles.choices}>{teams && choices.slice(0, shown).map(p => {
        const leg = legFromPick(p, teams), duplicate = slip.legs.some(l => sameLeg(l, leg)), conflict = slip.legs.some(l => conflicts(l, leg));
        const disabled = duplicate || conflict || slip.started(p.game_id) || !!slip.invalidated?.[p.game_id] || slip.legs.length >= MAX_LEGS || p.estimate_status === 'invalidated';
        const priced = freshQuote(p.quoted_at, slip.now) && materialVerified(p.extra?.material, slip.now);
        return <button key={p.id} type="button" className={styles.choice} disabled={disabled} onClick={() => {
          if (disabled) return;
          slip.toggle(leg, teams, priced ? p : null);
          setNotice(`${legLabel(leg, teams)} added. Your other selections are unchanged.`);
        }}><span>{legLabel(leg, teams)}<small>{duplicate ? 'Already in your slip' : conflict ? 'Conflicts with a selected leg' : priced ? `${p.book} · ${american(p.price)}` : 'Research selection · current quote unavailable'}</small></span><b aria-hidden="true">{duplicate ? '✓' : conflict ? '−' : '＋'}</b></button>;
      })}</div>
      {choices.length > shown && <button type="button" className="btn" onClick={() => setShown(n => n + PAGE_SIZE)}>Show {Math.min(PAGE_SIZE, choices.length - shown)} more selections</button>}
    </>}
  </section>;
}
