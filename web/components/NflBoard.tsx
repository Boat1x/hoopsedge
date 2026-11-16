"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { addDays, easternDate, nflPregame, nflWeek } from "@/lib/nfl/dates";
import type { NflAnalysis, NflForm, NflSlate, NflTeam, NflView } from "@/lib/nfl/types";
import type { NflGameMarket } from "@/lib/nfl/markets";
import styles from "./NflBoard.module.css";

const VIEWS: { id: NflView; label: string }[] = [{ id: "board", label: "Games" }, { id: "picks", label: "My picks" }, { id: "research", label: "Research" }, { id: "results", label: "Results" }];
function dateLabel(date: string) { return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" }); }
function kickLabel(value: string) { return new Date(value).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }); }
function decimal(value: number) { return value.toFixed(1); }
function href(date: string, view: NflView) { return `/nfl?date=${encodeURIComponent(date)}${view === "board" ? "" : `&view=${view}`}`; }

export default function NflBoard({ slate, view = "board", picks, gameId }: { slate: NflSlate; view?: NflView; picks?: React.ReactNode; gameId?: string }) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [selected, setSelected] = useState<string | null>(gameId ?? null);
  const [filter, setFilter] = useState("all"), [search, setSearch] = useState("");
  const [now, setNow] = useState(() => Date.parse(slate.generatedAt));
  useEffect(() => {
    const began = performance.now(), server = Date.parse(slate.generatedAt);
    const tick = () => setNow(slate.source === "demo" ? server : Math.max(Date.now(), server + performance.now() - began));
    tick(); const timer = window.setInterval(tick, 15_000); return () => window.clearInterval(timer);
  }, [slate.generatedAt, slate.source]);
  useEffect(() => {
    if (slate.source === "demo") return;
    const refresh = () => { if (document.visibilityState === "visible" && navigator.onLine) router.refresh(); };
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh); window.addEventListener("online", refresh); document.addEventListener("visibilitychange", refresh);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", refresh); window.removeEventListener("online", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, [router, slate.source]);
  useEffect(() => { setSelected(gameId ?? null); }, [slate.weekStart, gameId]);
  function openGame(id: string | null) {
    setSelected(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("game", id); else url.searchParams.delete("game");
    window.history.replaceState(null, "", url);
  }
  const currentWeek = nflWeek(easternDate(new Date(now))).start;
  const activeFilter = view === "results" ? "all" : filter;
  const rows = slate.games.filter(({ game }) => (view !== "results" || game.status === "final")
    && (activeFilter === "all" || activeFilter === "upcoming" && nflPregame(game, now) || game.status === activeFilter)
    && `${game.home.name} ${game.away.name} ${game.home.abbr} ${game.away.abbr}`.toLowerCase().includes(search.trim().toLowerCase()));
  const active = slate.games.find(row => row.game.id === selected);
  const actualWeek = [...new Set(slate.games.map(row => row.game.week))];
  const seasonTypes = [...new Set(slate.games.map(row => row.game.seasonType))];
  const phase = seasonTypes.length === 1 && seasonTypes[0] === 1 ? "Preseason · " : seasonTypes.length === 1 && seasonTypes[0] === 3 ? "Playoffs · " : "";
  const freshAt = slate.sources.map(source => source.fetchedAt).sort()[0] ?? slate.generatedAt;
  const dataFresh = slate.source === "demo" || now - Date.parse(freshAt) < 600_000;

  return <div className={styles.board}>
    <header className={styles.heading}>
      <div><p className={styles.eyebrow}>Football, all week</p><h1>NFL</h1><p>Games, team form, and your picks.</p></div>
      <div className={styles.sync}><span>{slate.source === "demo" ? "Demo" : "ESPN schedule & results"}</span><small>Updated {new Date(freshAt).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit", timeZoneName: "short" })}</small>
        <button type="button" disabled={refreshing} onClick={() => startRefresh(() => router.refresh())}>{refreshing ? "Refreshing…" : "Refresh"}</button></div>
    </header>
    <nav className={styles.tabs} aria-label="NFL workspace">{VIEWS.map(tab => <Link key={tab.id} href={tab.id === 'research' ? `/research?sport=NFL&date=${slate.date}` : href(slate.date, tab.id)} aria-current={view === tab.id ? "page" : undefined}>{tab.label}</Link>)}</nav>
    <div className={styles.weekbar}>
      <Link href={href(addDays(slate.weekStart, -7), view)} aria-label="Previous NFL week">←</Link>
      <div><strong>{phase}{actualWeek.length === 1 ? `Week ${actualWeek[0]} · ` : ""}{dateLabel(slate.weekStart)} – {dateLabel(slate.weekEnd)}</strong><small>{slate.games.length} {slate.games.length === 1 ? "game" : "games"}{currentWeek === slate.weekStart ? " · This week" : ""}</small></div>
      <Link href={href(addDays(slate.weekStart, 7), view)} aria-label="Next NFL week">→</Link>
      {currentWeek !== slate.weekStart && <Link className={styles.thisWeek} href={href(easternDate(new Date(now)), view)}>This week</Link>}
    </div>
    <div className={styles.boardActions}><Link href={`/advisor?sport=NFL&date=${slate.date}`}>Build with Slide →</Link></div>
    {slate.source === "demo" && <p className={styles.notice}>Demo games and results. These fixtures are not live NFL data.</p>}
    {!dataFresh && <p className={styles.notice} role="status">The last score update is over ten minutes old. Scoring estimates are hidden until the schedule reconnects.</p>}
    {view === "picks" && <section className={styles.picks} aria-label="NFL personal picks">{picks ?? <div className={styles.empty}><h2>Your NFL picks</h2><p>Choose your own sides from the game board.</p><Link href={href(slate.date, "board")}>View games</Link></div>}</section>}
    {view === "research" && <section className={styles.method}>
      <div><p className={styles.eyebrow}>Know what goes into it</p><h2>Recent form. Real results.</h2><p>Compare each team’s last eight completed regular-season games, points scored, and points allowed. Open a matchup to see every result behind the averages.</p></div>
      <details><summary>How scoring estimates work</summary><p>Each team’s estimate averages its recent points scored with its opponent’s recent points allowed. At least three games per team are required. Estimates close two minutes before kickoff.</p><p>This is an unvalidated scoring baseline. It does not adjust for quarterback changes, injuries, weather, opponent strength, or home field. It is not a calibrated win probability or a betting recommendation.</p><p>Saved sportsbook moneylines, spreads, and totals appear in game details when a verified capture is available. NFL player-prop models are not connected. No edge, stake, or parlay payout is inferred from these estimates.</p></details>
    </section>}
    {view !== "picks" && <>
      {slate.games.length > 0 && <div className={styles.filters}>
        <label className={styles.search}><span className={styles.srOnly}>Find an NFL team</span><input type="search" placeholder="Find a team…" value={search} onChange={event => setSearch(event.target.value)} /></label>
        {view !== "results" && <label><span className={styles.srOnly}>Game status</span><select value={filter} onChange={event => setFilter(event.target.value)}><option value="all">All games</option><option value="upcoming">Upcoming</option><option value="live">Live</option><option value="final">Final</option></select></label>}
      </div>}
      {rows.length ? <div className={styles.grid}>{rows.map(row => <GameCard key={row.game.id} row={row} now={now} dataFresh={dataFresh} onOpen={() => openGame(row.game.id)} />)}</div>
        : <div className={styles.empty}><h2>{slate.status === "unavailable" ? "NFL games could not load" : search || activeFilter !== "all" ? "No matching games" : view === "results" ? "No final results this week" : "No NFL games listed this week"}</h2><p>{slate.status === "unavailable" ? "Use Refresh to try the schedule again." : search || activeFilter !== "all" ? "Try a different team or clear the status filter." : view === "results" ? "Completed scores will appear here after games finish. Use the arrows to browse earlier weeks." : "The source has no games listed for these dates. Use the week arrows to browse another week."}</p>{(search || activeFilter !== "all") && <button onClick={() => { setSearch(""); setFilter("all"); }}>Clear filters</button>}</div>}
    </>}
    {view === "board" && picks && <details className={styles.quickPicks}><summary>Build your picks & parlays</summary>{picks}</details>}
    <details className={styles.methodDetail}><summary>Sources and data coverage</summary>{slate.warnings.map(message => <p key={message}>{message}</p>)}<footer className={styles.footnote}><span>Checks for score updates every minute while open. Feed may be cached up to two minutes. All times Eastern.</span>{slate.sources.map(source => <a key={source.url} href={source.url} target="_blank" rel="noreferrer">Source · {new URL(source.url).searchParams.get("dates")}</a>)}</footer></details>
    {selected && !active && <p className={styles.notice}>This matchup is not in the selected week. Choose an available game above.</p>}
    {active && <GameDetail key={active.game.id} row={active} now={now} dataFresh={dataFresh} onClose={() => openGame(null)} />}
  </div>;
}

function GameCard({ row, now, dataFresh, onOpen }: { row: NflAnalysis; now: number; dataFresh: boolean; onOpen: () => void }) {
  const { game } = row, projection = dataFresh && nflPregame(game, now) ? row.projection : null;
  return <button className={styles.game} onClick={onOpen} aria-label={`Open ${game.away.name} at ${game.home.name}`}>
    <div className={styles.gameTop}><span className={game.status === "live" ? styles.live : ""}>{game.status === "live" ? "LIVE · " : ""}{game.status === "scheduled" ? kickLabel(game.startsAt) : game.statusText}</span><span>↗</span></div>
    {[game.away, game.home].map(team => <div key={team.id} className={styles.team}><strong className={styles.abbr}>{team.abbr}</strong><div><b>{team.name}</b><small>{team.record || "Record unavailable"}{team.id === game.home.id ? game.neutral ? " · Neutral site" : " · Home" : ""}</small></div><strong className={styles.score}>{team.score ?? "—"}</strong></div>)}
    <div className={styles.gameBottom}>{projection ? <><span>Scoring estimate</span><strong>{game.away.abbr} {decimal(projection.awayPoints)} <span>–</span> {game.home.abbr} {decimal(projection.homePoints)}</strong></> : <span>{game.status === "final" ? "Final score · View game stats" : game.status === "live" ? "Live score · View game stats" : "View matchup & team form"}</span>}</div>
    {!!row.markets?.length && <div className={styles.bookCount}>{new Set(row.markets.map(market => market.bookKey)).size} sportsbooks · View captured lines</div>}
  </button>;
}

function GameDetail({ row, now, dataFresh, onClose }: { row: NflAnalysis; now: number; dataFresh: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), { game } = row;
  const onCloseRef = useRef(onClose); onCloseRef.current = onClose;
  const projection = dataFresh && nflPregame(game, now) ? row.projection : null;
  useEffect(() => {
    const element = dialog.current; if (!element) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow; document.body.style.overflow = "hidden";
    if (!element.open) { if (typeof element.showModal === "function") element.showModal(); else element.setAttribute("open", ""); }
    element.querySelector<HTMLButtonElement>("button")?.focus();
    const closed = () => { if (!element.open) onCloseRef.current(); };
    element.addEventListener("close", closed);
    return () => { element.removeEventListener("close", closed); if (typeof element.close === "function" && element.open) element.close(); document.body.style.overflow = overflow; if (previous?.isConnected) previous.focus(); };
  }, []);
  return <dialog ref={dialog} className={styles.dialog} onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => {
    if (event.target !== event.currentTarget) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
  }} aria-labelledby="nfl-game-title">
    <div className={styles.dialogHead}><div><p className={styles.eyebrow}>{game.statusText}</p><h2 id="nfl-game-title">{game.away.abbr} at {game.home.abbr}</h2></div><button onClick={onClose} aria-label="Close matchup">✕</button></div>
    <div className={styles.dialogBody}>
      <p className={styles.meta}>{kickLabel(game.startsAt)}{game.venue && ` · ${game.venue}`}{game.neutral && " · Neutral site"}{game.broadcast && ` · ${game.broadcast}`}</p>
      <div className={styles.matchup}>{[game.away, game.home].map(team => <div key={team.id}><span>{team.name}</span><strong>{team.score ?? (projection ? decimal(team.id === game.home.id ? projection.homePoints : projection.awayPoints) : "—")}</strong><small>{team.score !== null ? game.status === "final" ? "Final score" : "Live score" : projection ? "Estimated points" : "No scoring estimate"}</small></div>)}</div>
      {projection ? <p className={styles.notice}>Scoring baseline · {decimal(projection.total)} combined points. Based on recent scores; not a betting recommendation.</p> : <p className={styles.notice}>{!dataFresh ? "The schedule needs a fresh update before scoring estimates can be shown." : row.reason ?? "Pregame estimates are closed."}</p>}
      <h3>Recent team form</h3><p className={styles.meta}>Regular season only · up to 8 completed games before this matchup</p>
      <div className={styles.formGrid}><TeamForm team={game.away} form={row.awayForm} /><TeamForm team={game.home} form={row.homeForm} /></div>
      {game.leaders.length > 0 && <section><h3>Game leaders</h3><div className={styles.leaders}>{game.leaders.map((leader, i) => <div key={`${leader.category}-${leader.name}-${i}`}><small>{leader.category} · {leader.teamId === game.home.id ? game.home.abbr : game.away.abbr}</small><strong>{leader.name}</strong><span>{leader.display}</span></div>)}</div></section>}
      <details className={styles.methodDetail}><summary>Recorded sportsbook lines</summary><NflBookLines row={row} now={now} /></details>
      <details className={styles.methodDetail}><summary>About these numbers</summary><p>Scoring estimates average each team’s points scored with its opponent’s points allowed in up to eight prior regular-season games. Averages are not adjusted for injuries, quarterbacks, weather, opponents or home field. This baseline has not been validated. No past prediction or profitable track record is claimed.</p><p>Game stats and results come from ESPN’s NFL scoreboard. Sportsbook lines come from scheduled The Odds API captures, matched by both teams and exact kickoff. A saved single-game price is not a parlay quote. NFL player-prop forecasts are not connected.</p></details>
    </div>
  </dialog>;
}

function NflBookLines({ row, now }: { row: NflAnalysis; now: number }) {
  const markets = row.markets ?? [];
  const books = [...new Map(markets.map(market => [market.bookKey, market.book])).entries()];
  const [book, setBook] = useState(() => books.some(([key]) => key === "draftkings") ? "draftkings" : books[0]?.[0] ?? "");
  const activeBook = books.some(([key]) => key === book) ? book : books[0]?.[0] ?? "";
  const selected = markets.filter(market => market.bookKey === activeBook);
  const names = { h2h: "Moneyline", spreads: "Spread", totals: "Total points" };
  const sideText = (side: NflGameMarket["sides"][number]) => `${side.selection === "home" ? row.game.home.abbr : side.selection === "away" ? row.game.away.abbr : side.selection === "over" ? "Over" : "Under"}${side.line !== null ? ` ${side.selection === "home" || side.selection === "away" ? side.line > 0 ? "+" : "" : ""}${side.line}` : ""}`;
  return <section className={styles.bookLines} aria-label="NFL sportsbook lines"><div className={styles.bookHeading}><h3>Sportsbook lines</h3>{books.length > 0 && <label><span className={styles.srOnly}>Sportsbook</span><select value={activeBook} onChange={event => setBook(event.target.value)}>{books.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>}</div>
    {!markets.length ? <p className={styles.meta}>No verified sportsbook capture is available for this matchup yet. You can still choose your own winners and build personal parlays.</p>
      : <><p className={styles.meta}>Saved prices from The Odds API. Confirm current lines at your sportsbook.</p><div className={styles.marketRows}>{selected.map(market => {
        const state = !nflPregame(row.game, now) ? "closed" : now - Date.parse(market.quotedAt) > 20 * 60_000 ? "stale" : market.state;
        return <div key={market.market} className={styles.marketRow}><div><strong>{names[market.market]}</strong><small>{state === "closed" ? "Pregame closed" : state === "stale" ? "Stale capture" : "Recent capture"} · {new Date(market.quotedAt).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })}</small></div><div className={styles.marketSides}>{market.sides.map(side => <span key={side.selection}>{sideText(side)}<b>{side.price > 0 ? "+" : ""}{side.price}</b></span>)}</div></div>;
      })}</div><p className={styles.meta}>Single-game prices only. No full-ticket parlay quote, model edge, or stake recommendation.</p></>}
  </section>;
}

function TeamForm({ team, form }: { team: NflTeam; form: NflForm }) {
  return <section className={styles.form}><h4>{team.name}</h4>{form.games ? <><div className={styles.stats}><div><strong>{form.wins}–{form.losses}{form.ties ? `–${form.ties}` : ""}</strong><span>Last {form.games}</span></div><div><strong>{decimal(form.scored)}</strong><span>Points / game</span></div><div><strong>{decimal(form.allowed)}</strong><span>Allowed / game</span></div></div>
    <div className={styles.recent}>{form.recent.map(game => { const home = game.home.id === team.id, own = home ? game.home : game.away, opponent = home ? game.away : game.home; return <div key={game.id}><time>{dateLabel(easternDate(new Date(game.startsAt)))}</time><span>{home ? "vs" : "at"} {opponent.abbr}</span><b>{own.score === opponent.score ? "T" : own.score! > opponent.score! ? "W" : "L"}</b><strong>{own.score}–{opponent.score}</strong></div>; })}</div></> : <p>Completed regular-season results are unavailable for this team.</p>}</section>;
}

export function NflLoadingSkeleton() { return <div className={styles.loading} role="status"><h1>NFL</h1><p>Loading this week’s games and recent team results…</p><div /><div /><span className={styles.srOnly}>Loading NFL games</span></div>; }
