'use client';
import {useEffect,useMemo,useRef,useState} from 'react';
import Link from 'next/link';
import {WATCH_BOOKS,WATCH_POLICY} from '@/lib/markets/policy';
import {ageMarketRow} from '@/lib/markets/engine';
import type {MarketBoard,MarketRow} from '@/lib/markets/types';
import styles from './MarketWatch.module.css';
const odds=(n:number)=>`${n>0?'+':''}${n}`;
const percent=(n:number|null)=>n===null?'—':`${n>0?'+':''}${(n*100).toFixed(1)}%`;
const time=(value:string)=>new Date(value).toLocaleString('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+' ET';
const age=(value:string,now:number)=>{const seconds=Math.max(0,Math.floor((now-Date.parse(value))/1000));return seconds<60?`${seconds}s ago`:seconds<3600?`${Math.floor(seconds/60)}m ago`:`${Math.floor(seconds/3600)}h ago`};
const marketName=(market:string)=>market==='h2h'?'Moneyline':market==='spreads'?'Spread':'Total';
const label=(row:MarketRow)=>`${row.selection}${row.line===null?'':` ${row.market==='spreads'&&row.line>0?'+':''}${row.line}`}`;
export default function MarketWatch({initial}:{initial:MarketBoard}){
  const [data,setData]=useState(initial),[query,setQuery]=useState(''),[signals,setSignals]=useState(false),[selected,setSelected]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[now,setNow]=useState(Date.parse(initial.asOf)),[checked,setChecked]=useState<string|null>(null);
  const refresh=useRef<()=>void>(()=>{});
  useEffect(()=>{
    const start=performance.now(),serverTime=Date.parse(data.asOf);
    setNow(serverTime);const timer=setInterval(()=>setNow(serverTime+performance.now()-start),1000);
    return ()=>clearInterval(timer);
  },[data]);
  useEffect(()=>{
    let stopped=false,controller:AbortController|null=null;
    const load=async()=>{
      if(controller||document.hidden)return;
      controller=new AbortController();const timeout=setTimeout(()=>controller?.abort(),15000);setBusy(true);
      try{const r=await fetch('/api/markets',{cache:'no-store',signal:controller.signal});if(!r.ok)throw Error();const next=await r.json();if(!stopped){setData(next);setError('');setChecked(new Date().toISOString())}}
      catch{if(!stopped)setError('Refresh failed. Quotes expire automatically; retry to reconnect.')}
      finally{clearTimeout(timeout);controller=null;if(!stopped)setBusy(false)}
    };
    refresh.current=()=>{void load()};const timer=setInterval(load,30000);
    const visible=()=>{if(!document.hidden)void load()};document.addEventListener('visibilitychange',visible);
    return ()=>{stopped=true;clearInterval(timer);controller?.abort();document.removeEventListener('visibilitychange',visible)};
  },[]);
  const recorded=useMemo(()=>data.rows.filter(row=>row.sport==='UFC'&&row.market==='h2h'&&now<Date.parse(row.startsAt)-120000).map(row=>ageMarketRow(row,now)),[data,now]);
  const fresh=recorded.filter(r=>r.best.fresh);
  const rows=recorded.filter(r=>(!signals||r.signal)&&`${r.event} ${r.selection}`.toLowerCase().includes(query.toLowerCase()));
  const current=rows.find(r=>r.id===selected)??rows[0];
  function inspect(id:string){
    setSelected(id);
    if(window.matchMedia('(max-width:850px)').matches)requestAnimationFrame(()=>document.getElementById('market-selection-detail')?.scrollIntoView({block:'start',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'}));
  }
  const books=new Set(recorded.flatMap(r=>r.offers.map(o=>o.bookKey))),freshBooks=new Set(recorded.flatMap(r=>r.offers.filter(o=>o.fresh).map(o=>o.bookKey)));
  return <div className={styles.watch}>
    <header className={styles.header}><div><h1>UFC market watch</h1><p>Follow your fights. Compare recorded odds. Spot fresh price gaps.</p></div><Link href="/research?sport=UFC">Open UFC research</Link></header>
    {data.demo&&<p className={styles.notice}>Demo data — synthetic prices and movement. No live opportunities are shown.</p>}
    <div className={styles.feed} role="status"><strong>{data.demo?'Demo feed':now>=Date.parse(data.collection.activeUntil)?'Capture window ended':'Existing UFC captures'}</strong><span>{recorded.length} selections · {fresh.length} fresh · {books.size} books observed</span><span>Last capture {data.latest.UFC?time(data.latest.UFC):'unavailable'}</span><button onClick={()=>refresh.current()} disabled={busy}>{busy?'Checking…':'Refresh'}</button>{checked&&<span>Saved captures checked {time(checked)}</span>}</div>
    {(error||data.warnings.length>0)&&<p className={styles.notice} role="alert">{[error,...data.warnings].filter(Boolean).join(' ')}</p>}
    <p className={styles.explainer}>Reuses prices already collected by Slide. Every {data.collection.baselineHours} hours normally, every {data.collection.intervalMinutes} minutes within {data.collection.nearStartMinutes} minutes of a scheduled fight start, subject to the existing cap. No additional odds requests.</p>
    <div className={styles.filters}><label>Find a fight or fighter<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Fighter name"/></label><label className={styles.toggle}><input type="checkbox" checked={signals} onChange={e=>setSignals(e.target.checked)}/> Fresh signals only</label>{(query||signals)&&<button type="button" onClick={()=>{setQuery('');setSignals(false)}}>Clear filters</button>}</div>
    <p className={styles.explainer}>Price gaps compare an offer with other books’ margin-free probabilities. Movement signals are inferred from prices; bettor identities and money wagered are unavailable.</p>
    <div className={styles.workspace}>
      <section aria-label="Market selections" className={styles.selections}>
        <div className={styles.columns}><span>Selection / event</span><span>Best observed</span><span>Market gap</span></div>
        {rows.slice(0,300).map(row=><button className={styles.row} key={row.id} aria-pressed={current?.id===row.id} onClick={()=>inspect(row.id)} aria-label={`Inspect ${label(row)} in ${row.event}`}>
          <span><strong>{label(row)}</strong><small>{row.event}</small><small>{row.best.fresh?'Recent quote':'Recorded price'} · {age(row.best.quotedAt,now)} · {row.offers.length} books</small>{row.signal&&<em>{row.signal}{row.signal==='Broad move'?` · ${row.movedBooks} book groups`:''}</em>}</span>
          <span className={styles.price}>{odds(row.best.price)}<small>{row.best.book}</small></span>
          <span className={styles.gap} data-positive={(row.best.edge??0)>=.02}>{percent(row.best.edge)}<small>{row.best.fresh?'vs other books':'Needs refresh'}</small></span>
        </button>)}
        {!rows.length&&<div className={styles.empty}><h2>{recorded.length?'No selections match your filters':'Waiting for UFC captures'}</h2><p>{recorded.length?'Try another fighter or turn off Fresh signals only to see recorded prices.':'The next existing UFC capture will appear here. Refresh checks saved prices and does not buy another update.'}</p></div>}
        {rows.length>300&&<p className={styles.explainer}>Showing 300 of {rows.length} selections. Search for a fighter to narrow the list.</p>}
      </section>
      {current&&<section id="market-selection-detail" className={styles.detail} aria-label="Selection detail" style={{scrollMarginTop:90}}>
        <p className={styles.event}>{current.event}</p><h2>{label(current)}</h2><p className={styles.explainer}>{marketName(current.market)} · Scheduled {time(current.startsAt)}</p>
        <div className={styles.metrics}><div><span>{current.best.fresh?'Best recent price':'Best recorded price'}</span><strong>{odds(current.best.price)}</strong><small>{current.best.book} · {age(current.best.quotedAt,now)}</small></div><div><span>Market price gap</span><strong className={styles.edge}>{percent(current.best.edge)}</strong><small>{!current.best.fresh?'Withheld until fresh quotes arrive':current.best.edge===null?'Needs three fresh comparison books':'Compared with other book groups'}</small></div></div>
        {!current.best.fresh&&<p className={styles.notice}>Recorded prices only. Current edges and movement signals are withheld because these quotes are over two minutes old.</p>}
        {current.signal&&<p className={styles.signal}><strong>{current.signal}</strong> {current.signal==='Reference move'?'A reference price moved and this offer was observed unchanged afterward. Feed delays can affect ordering.':current.signal==='Broad move'?`At least three book groups shortened this side within the last ${WATCH_POLICY.movementWindowMs/60000} minutes. This does not establish why.`:'This price is at least 2% above the return implied by the median of at least three other book groups.'}</p>}
        <PriceChart row={current}/>
        <div className={styles.tableWrap}><table><caption>Exact selection at each book</caption><thead><tr><th>Book</th><th>First seen</th><th>Latest</th><th>Move*</th><th>Quote age</th></tr></thead><tbody>{current.offers.map(o=><tr key={o.bookKey}><th>{o.book}</th><td>{odds(o.firstPrice)}</td><td>{odds(o.price)}</td><td>{o.change===null?'—':`${o.change>0?'+':''}${(o.change*100).toFixed(1)} pp`}</td><td title={time(o.quotedAt)}>{age(o.quotedAt,now)}{!o.fresh?' · recorded':''}</td></tr>)}</tbody></table></div>
        <p className={styles.explainer}>*Change in margin-free probability since the first observation in this loaded window, not the sportsbook’s opening line. Gaps are conditional on a decisive outcome; pushes, fees, limits and bet acceptance are not modeled.</p>
        <p className={styles.explainer}>The offered book and related book variants are excluded from its comparison. Pinnacle and BetOnline are not requested by this existing feed, so no reference-book or smart-money advantage is claimed.</p>
      </section>}
    </div>
    <details className={styles.coverage}><summary>Sportsbook coverage and feed details</summary><p>The existing UFC collector requests these ten books. Availability varies by fight. A recorded quote is not a guarantee that the book still offers that price.</p><div className={styles.bookList}>{WATCH_BOOKS.map(([key,name])=><span key={key} data-present={books.has(key)}>{name} <small>{freshBooks.has(key)?'Recent quote':books.has(key)?'Recorded quote':'Not captured'}</small></span>)}</div><p>Winner moneylines only. Method, round, live betting, bet365 US and Circa are not included.</p><p>The page checks saved prices every 30 seconds; this does not increase collection frequency. The existing UFC worker remains capped at {data.collection.dailyCredits} credits/day inside the shared 300-credit allowance, with a 4,000-credit reserve. Its activation ends {time(data.collection.activeUntil)}. The Mac must remain awake and online.</p><p>History covers the latest 60 captures from seven days. Missing prices and timestamps stay missing. Checked {time(data.asOf)}.</p></details>
  </div>;
}
function PriceChart({row}:{row:MarketRow}){
  const series=[row.best,...row.offers.filter(o=>o.bookKey!==row.best.bookKey).slice(0,2)];
  const history=series.flatMap(o=>o.history),prices=history.map(p=>p.probability),times=history.map(p=>Date.parse(p.observedAt));
  if(row.best.history.length<2)return <p className={styles.explainer}>Movement history needs a second observation at this book.</p>;
  const low=Math.min(...prices)-.005,high=Math.max(...prices)+.005,first=Math.min(...times),last=Math.max(...times);
  const colors=['var(--ink)','var(--edge)','var(--ink-2)'];
  return <figure className={styles.chart}><figcaption>Observed margin-free probability</figcaption><svg role="img" aria-label={`Observed probability history for ${series.map(o=>o.book).join(', ')}`} viewBox="0 0 400 110"><path d="M25 95H375" stroke="var(--line)"/>{series.map((offer,index)=>{
    const points=offer.history.map(p=>[25+350*(Date.parse(p.observedAt)-first)/Math.max(1,last-first),90-65*(p.probability-low)/(high-low)]);
    return <g key={offer.bookKey} stroke={colors[index]}><polyline points={points.map(p=>p.join(',')).join(' ')} fill="none" strokeWidth="2" strokeDasharray={index===2?'4 4':undefined}/>{points.map(([x,y],i)=><circle key={i} cx={x} cy={y} r="2.5" fill={colors[index]}/>)}</g>;
  })}<text x="25" y="15">{(high*100).toFixed(1)}%</text><text x="375" y="15" textAnchor="end">{(low*100).toFixed(1)}%</text></svg><div><span>{time(new Date(first).toISOString())}</span><span>{time(new Date(last).toISOString())}</span></div><div style={{marginTop:12,gap:12,flexWrap:'wrap'}}>{series.map((o,i)=><span key={o.bookKey} style={{color:colors[i]}}>{o.book} · {(o.probability*100).toFixed(1)}%{i===2?' (dashed)':''}</span>)}</div></figure>;
}
