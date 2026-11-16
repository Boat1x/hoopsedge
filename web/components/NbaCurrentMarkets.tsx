'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { RecordedGameMarket } from '@/lib/markets/capture';
import { RefreshQuotes } from './RefreshQuotes';
import styles from './NbaCurrentMarkets.module.css';

const price = (value: number) => (value > 0 ? '+' : '') + value;
const stamp = (value: string) => new Date(value).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' });
export default function NbaCurrentMarkets({ markets, date, serverNow, warnings = [] }: { markets: RecordedGameMarket[]; date: string; serverNow: number; warnings?: string[] }) {
  const [now, setNow] = useState(serverNow);
  const [selectedBook, setSelectedBook] = useState('');
  const books = [...new Map(markets.map(m => [m.bookKey, m.book])).entries()];
  const book = selectedBook === 'all' || books.some(([key]) => key === selectedBook) ? selectedBook : books.find(([key]) => key === 'draftkings')?.[0] ?? books[0]?.[0] ?? '';
  const visible = markets.filter(m => book === 'all' || m.bookKey === book);
  useEffect(() => {
    const began = performance.now();
    const tick = () => setNow(Math.max(Date.now(), serverNow + performance.now() - began));
    tick(); const timer = window.setInterval(tick, 15_000); return () => window.clearInterval(timer);
  }, [serverNow]);
  return <section className={styles.panel} aria-label="Recorded NBA game prices">
    <div className={styles.heading}><div><h2>Sportsbook game prices</h2><p>Winner and game totals from recorded sportsbook quotes.</p></div><RefreshQuotes/></div>
    {markets.length ? <><label className={styles.bookPicker}>Sportsbook<select aria-label="Compare sportsbook prices" value={book} onChange={e => setSelectedBook(e.target.value)}>{books.map(([key, name]) => <option key={key} value={key}>{name}</option>)}<option value="all">Compare all {books.length} books</option></select></label><div className={styles.markets}>{visible.map(market => {
      const state = market.state === 'closed' || now >= Date.parse(market.startsAt) - 120_000 ? 'Pregame closed' : now - Date.parse(market.quotedAt) >= 1_200_000 ? 'Older snapshot' : 'Current recorded price';
      return <article className={styles.market} key={market.bookKey + ':' + market.market}><div><strong>{market.book} · {market.market === 'h2h' ? 'Winner' : market.market === 'totals' ? 'Game total' : 'Spread'}</strong><small>{state} · quoted <time dateTime={market.quotedAt}>{stamp(market.quotedAt)}</time></small></div>
        <div className={styles.sides}>{market.sides.map(side => <span key={side.selection}>{side.selection === 'home' ? market.home : side.selection === 'away' ? market.away : side.selection === 'over' ? 'Over' : 'Under'}{side.line != null ? ' ' + (side.line > 0 && market.market === 'spreads' ? '+' : '') + side.line : ''}<b>{price(side.price)}</b></span>)}</div>
      </article>;
    })}</div><p>Quote times and model publication times are separate. These prices do not refresh a forecast, establish an edge, or confirm a full parlay price.</p></>
      : <p>No matching game-price capture is available yet. Team statistics and any recorded model research remain available.</p>}
    {warnings.length > 0 && <details><summary>Price source status</summary>{warnings.map(warning => <p key={warning}>{warning}</p>)}</details>}
    <div className={styles.actions}><Link href={'/advisor?sport=NBA&date=' + date}>Build with Slide →</Link><Link href={'/nba?view=picks&d=' + date}>Choose your winners</Link></div>
  </section>;
}
