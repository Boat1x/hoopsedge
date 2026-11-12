"use client";
import { useEffect, useState } from 'react';
import { useSlip, MAX_LEGS } from './SlipProvider';
import { conflicts, legLabel, sameLeg, type Leg } from '@/lib/legs';
import { legFromPick } from '@/lib/slip';
import { freshQuote } from '@/lib/market';
import { materialVerified } from '@/lib/material';
import { american } from '@/lib/format';
import type { Pick } from '@/lib/types';

type GameOption={id:string;home:string;away:string};
/** Lives inside the shared slip so adding a leg never navigates away from a ticket. */
export function SlipLegPicker(){
 const slip=useSlip();
 const open=slip.legPickerOpen,setOpen=slip.setLegPickerOpen;
 const [games,setGames]=useState<GameOption[]>([]),[game,setGame]=useState(''),[rows,setRows]=useState<Pick[]>([]),[query,setQuery]=useState(''),[market,setMarket]=useState('all'),[message,setMessage]=useState(''),[loading,setLoading]=useState(false);
 useEffect(()=>{if(!open)return;const abort=new AbortController();setGames([]);setGame('');setRows([]);setLoading(true);fetch(`/api/slip-options?d=${slip.date}`,{signal:abort.signal,cache:'no-store'}).then(async r=>{const data=await r.json();if(!r.ok)throw Error(data.error);setGames(data);setGame(data.find((g:GameOption)=>!slip.started(g.id))?.id??'')}).catch(e=>{if(!abort.signal.aborted)setMessage(e.message)}).finally(()=>{if(!abort.signal.aborted)setLoading(false)});return()=>abort.abort()},[open,slip.date]);
 useEffect(()=>{setRows([]);if(!game||!open)return;const abort=new AbortController();setLoading(true);setMessage('');fetch(`/api/picks/${slip.date}?g=${game}&v=${encodeURIComponent(slip.quoteSnapshotId??'')}`,{signal:abort.signal,cache:'no-store'}).then(async r=>{const data=await r.json();if(!r.ok)throw Error(data.error);setRows(data)}).catch(e=>{if(!abort.signal.aborted)setMessage(e.message)}).finally(()=>{if(!abort.signal.aborted)setLoading(false)});return()=>abort.abort()},[game,open,slip.date,slip.quoteSnapshotId]);
 const teams=games.find(g=>g.id===game);
 const choices=rows.filter(p=>p.market!=='spread'&&(market==='all'||p.market===market)&&`${p.player??''} ${p.stat??''} ${p.selection} ${p.market} ${teams?.home} ${teams?.away}`.toLowerCase().includes(query.toLowerCase()));
 return <section className="slip-leg-picker" aria-label="Add a leg to your parlay">
  <button type="button" className="btn" aria-expanded={open} onClick={()=>setOpen(!open)}>＋ Add leg</button>
  {open&&<div className="slip-leg-options">
   <p className="hint">Choose a game, then a selection. Your other legs stay in place.</p>
   <label>Game<select value={game} onChange={e=>setGame(e.target.value)}><option value="">Choose a game</option>{games.map(g=><option key={g.id} value={g.id} disabled={slip.started(g.id)}>{g.away} at {g.home}{slip.started(g.id)?' · Closed':''}</option>)}</select></label>
   <label>Search players or markets<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Player, points, over…"/></label>
   <label>Market<select value={market} onChange={e=>setMarket(e.target.value)}><option value="all">All markets</option><option value="moneyline">Winner</option><option value="total">Game total</option><option value="team_total">Team total</option><option value="player">Player props</option></select></label>
   {loading&&<p role="status">Loading available selections…</p>}
   {message&&<p role="status">{message}</p>}
   {!loading&&!message&&!choices.length&&<p>No matching selections. Try another game or search.</p>}
   <div className="slip-leg-choice-list">{teams&&choices.slice(0,150).map(p=>{
    const leg=legFromPick(p,teams),duplicate=slip.legs.some(l=>sameLeg(l,leg)),conflict=slip.legs.some(l=>conflicts(l,leg));
    const disabled=slip.retained||slip.started(p.game_id)||!!slip.invalidated?.[p.game_id]||slip.legs.length>=MAX_LEGS||conflict||p.estimate_status==='invalidated';
    const priced=freshQuote(p.quoted_at,slip.now)&&materialVerified(p.extra?.material,slip.now);
    return <button key={p.id} type="button" className="slip-leg-choice" disabled={disabled} onClick={()=>{if(slip.legs.some(l=>conflicts(l,leg))||slip.started(p.game_id))return;slip.toggle(leg,teams,priced?p:null);setMessage(`${legLabel(leg,teams)} added. Your slip has updated.`)}}><span>{legLabel(p as unknown as Leg,teams)}<small>{duplicate?'Already in your slip':conflict?'Conflicts with a selected leg':priced?`${p.book} · ${american(p.price)}`:'Research selection · current quote unavailable'}</small></span><b>{duplicate?'✓':conflict?'Remove existing leg first':'＋'}</b></button>
   })}</div>{choices.length>150&&<p className="hint">Showing 150 selections. Search to narrow the list.</p>}
  </div>}
 </section>
}
