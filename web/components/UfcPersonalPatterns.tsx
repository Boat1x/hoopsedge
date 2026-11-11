'use client';
import {useState} from 'react';
import type {personalReview} from '@/lib/ufc/personal-review';
import styles from './QuantDesk.module.css';
import UfcBetUpload from './UfcBetUpload';
type Report=ReturnType<typeof personalReview>;
export default function UfcPersonalPatterns(){
 const [report,setReport]=useState<Report|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 async function load(){setBusy(true);setError('');try{const r=await fetch('/api/ufc/pick-review',{cache:'no-store'}),d=await r.json();if(!r.ok)throw Error(d.error||'History unavailable.');setReport(d.history)}catch(e){setError(e instanceof Error?e.message:'History unavailable.')}finally{setBusy(false)}}
 return <section className={styles.personal}><div className={styles.eyebrow}>YOUR UFC LOOK-BACK</div><h2>Learn from your own picks.</h2><p>Review your saved predictions and parlay plans. Your fight card stays free of advice until you ask for a review.</p><button className={styles.primary} disabled={busy} onClick={load}>{busy?'Reading your history…':report?'Refresh my history':'Review my UFC history'}</button>{error&&<p role="alert">{error}</p>}{report&&<>
 <div className={styles.riskMetrics}>{[['Saved predictions',report.coverage.predictions],['Settled predictions',report.coverage.settled],['Saved parlays',report.coverage.tickets],['Unresolved parlays',report.coverage.unresolvedTickets]].map(([label,n])=><div className={styles.metric} key={label}><span>{label}</span><strong>{n}</strong></div>)}</div>
 {!report.coverage.predictions&&!report.coverage.tickets?<p>Your history starts when you save predictions and parlay plans on the UFC card.</p>:<>
 {report.smallSample&&<p>Fewer than 10 settled picks. These are early observations, not a dependable personal trend.</p>}
 <h3>Where the calls missed</h3>{report.mistakes.map(m=><p key={m.key}>{m.label}: <strong>{m.count}</strong></p>)}
 <h3>What you tend to pick</h3>{report.patterns.map(p=><p key={p.label}>{p.label}: {p.won} right / {p.lost} wrong ({p.n} settled winner picks){p.sufficient?'':' · too few for a dependable trend'}</p>)}
 <h3>Your parlay habits</h3>{report.lengths.filter(l=>l.saved).map(l=><p key={l.label}>{l.label}: {l.saved} saved · {l.won} won / {l.lost} lost / {l.pending} unresolved</p>)}{report.ticketStyles.map(s=><p key={s.label}>{s.label}: {s.count} plans</p>)}
 <h3>Shared risks across tickets</h3>{report.repeated.length?report.repeated.slice(0,10).map(r=><p key={`${r.event}:${r.fightId}:${r.athleteId}`}>{r.fighter}: in {r.tickets} tickets for the same fight; a losing leg in {r.lostTickets}, the only resolved miss in {r.soleMisses}.</p>):<p>No repeated fighter selections across saved tickets yet.</p>}
 <h3>Checks for your next card</h3>{report.advice.length?report.advice.map(a=><p key={a}>{a}</p>):<p>No supported personal pattern yet. Keep saving your independent picks.</p>}
 </>}{report.limits.map(l=><p className={styles.note} key={l}>{l}</p>)}</>}<UfcBetUpload/></section>;
}
