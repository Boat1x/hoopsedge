"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import Link from 'next/link';

import { evaluateNhlLine } from "@/lib/nhl/model";
import { likelyRegulationScores, predictionInterval } from "@/lib/nhl/scenarios";
import { NhlScenarios } from "./NhlScenarios";
import { NhlModelInsights } from "./NhlModelInsights";
import { NhlAsk } from "./NhlAsk";
import { NhlHistoricalPerformance } from "./NhlHistoricalPerformance";
import PersonalPicks, { type PersonalPickGame } from "./PersonalPicks";
import { nhlQuoteStatus } from "@/lib/nhl/odds";
import type { NhlGame, NhlGameAnalysis, NhlMarketProjection, NhlPlayerProjection, NhlProjection, NhlSlate, NhlStat } from "@/lib/nhl/types";
import styles from "./NhlBoard.module.css";

const STAT_LABEL: Record<NhlStat | "total", string> = {
  shots_on_goal: "Shots on goal", goals: "Goals", assists: "Assists", points: "Points", saves: "Saves", total: "Total goals",
};
const DEFAULT_LINE: Record<NhlStat | "total", number> = {
  shots_on_goal: 2.5, goals: .5, assists: .5, points: .5, saves: 25.5, total: 6.5,
};
const CUTOFF_MS = 2 * 60 * 1000;
const FOCUSABLE = 'button:not([disabled]):not([tabindex="-1"]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex="0"]';

function percentage(value: number) {
  return Number.isFinite(value) ? `${(100 * value).toFixed(1)}%` : "Unavailable";
}

function number(value: number, digits = 1) {
  return Number.isFinite(value) ? value.toFixed(digits) : "—";
}

function easternTime(value: string, date = false) {
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.valueOf())) return "Time unavailable";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", ...(date ? { month: "short", day: "numeric" } as const : {}),
    hour: "numeric", minute: "2-digit", timeZoneName: "short",
  }).format(parsed);
}

function slateDate(value: string) {
  const parsed = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(parsed.valueOf())
    ? new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "long", month: "short", day: "numeric" }).format(parsed)
    : value;
}

function isPregame(game: NhlGame, now: number) {
  return ["FUT", "PRE", "SCHEDULED"].includes(game.state.toUpperCase())
    && Number.isFinite(Date.parse(game.startTimeUTC)) && now < Date.parse(game.startTimeUTC) - CUTOFF_MS;
}

function gameStatus(game: NhlGame, now: number) {
  if (["OFF", "FINAL"].includes(game.state.toUpperCase())) return "Final";
  if (["LIVE", "CRIT"].includes(game.state.toUpperCase())) return "In progress";
  if (!Number.isFinite(Date.parse(game.startTimeUTC))) return "Start time unavailable";
  if (isPregame(game, now)) return "Pregame";
  if (["FUT", "PRE", "SCHEDULED"].includes(game.state.toUpperCase())) return "Pregame closed";
  return "Game status unavailable";
}

function teamAbbrev(game: NhlGame, teamId: string) {
  return teamId === game.home.id ? game.home.abbrev : teamId === game.away.id ? game.away.abbrev : "Team unavailable";
}

function marketMean(player: NhlPlayerProjection, stat: NhlStat) {
  return player.markets.find(market => market.stat === stat)?.mean ?? NaN;
}

function Scoreboard({ game, projection }: { game: NhlGame; projection: NhlProjection }) {
  return <div className={styles.scoreboard} aria-label="Expected final score including overtime and shootout">
    <div className={styles.teamScore}>
      <span className={styles.teamAbbrev}>{game.away.abbrev}</span>
      <strong className={styles.scoreNumber}>{number(projection.awayExpectedFinalGoals)}</strong>
      <span className={styles.teamName}>{game.away.name}</span>
    </div>
    <span className={styles.scoreCaption}>Expected<br />final goals</span>
    <div className={styles.teamScore}>
      <span className={styles.teamAbbrev}>{game.home.abbrev}</span>
      <strong className={styles.scoreNumber}>{number(projection.homeExpectedFinalGoals)}</strong>
      <span className={styles.teamName}>{game.home.name}</span>
    </div>
  </div>;
}

function RecordedOdds({ analysis, now }: { analysis: NhlGameAnalysis; now: number }) {
  const quote = analysis.odds?.[0];
  if (!quote) return null;
  const price = (value: number) => value > 0 ? `+${value}` : String(value);
  const status = nhlQuoteStatus(quote, analysis.game, now);
  return <details className={styles.recordedOdds} aria-label="Recorded NHL moneylines">
    <summary><span>{analysis.game.away.abbrev} {price(quote.away)} · {analysis.game.home.abbrev} {price(quote.home)}</span><small>{quote.book} · {status === "recent" ? "Recorded quote" : status === "stale" ? "Stale quote" : "Pregame closed"}</small></summary>
    <p>Full-game winner, including OT/SO. Recorded prices may have changed; confirm the ticket at your book.</p>
    <ul>{analysis.odds!.map(row => <li key={row.bookKey}><strong>{row.book}</strong> · {analysis.game.away.abbrev} {price(row.away)} / {analysis.game.home.abbrev} {price(row.home)}<br /><time dateTime={row.quotedAt}>Quoted {easternTime(row.quotedAt, true)}</time> · {nhlQuoteStatus(row, analysis.game, now) === "recent" ? "Within 20 minutes" : nhlQuoteStatus(row, analysis.game, now) === "stale" ? "Stale" : "Closed"}</li>)}</ul>
    <p>Source: The Odds API, saved bookmaker capture. Opening this page does not request new odds.</p>
  </details>;
}

const BOARD_VIEWS = [{ key: "games", label: "Games" }, { key: "picks", label: "My picks" }, { key: "research", label: "Research" }, { key: "results", label: "Scores" }] as const;
type BoardView = typeof BOARD_VIEWS[number]["key"];
function boardView(value?: string): BoardView { return BOARD_VIEWS.some(view => view.key === value) ? value as BoardView : "games"; }

export default function NhlBoard({ slate: initialSlate, viewerId = "demo", initialView, initialGame }: { slate: NhlSlate; viewerId?: string; initialView?: string; initialGame?: string }) {
  const [slate, setSlate] = useState(initialSlate);
  const [view, setView] = useState<BoardView>(boardView(initialView));
  const [search, setSearch] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => { setSlate(initialSlate); }, [initialSlate]);
  useEffect(() => { setView(boardView(initialView)); }, [initialView]);
  const refresh = useCallback(async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 185_000);
    setRefreshing(true); setRefreshError("");
    try {
      const response = await fetch(`/api/nhl/slate?date=${initialSlate.date}`, { cache: "no-store", signal: controller.signal });
      const data = await response.json();
      if (request.current !== controller || controller.signal.aborted) return;
      if (!response.ok || data.sport !== "NHL" || !Array.isArray(data.games)) throw new Error(data.error || "NHL analysis could not be refreshed. Try again shortly.");
      if (data.status === "unavailable" && data.games.length === 0) throw new Error("The NHL feed could not be refreshed. Showing the last verified schedule; try again shortly.");
      setSlate(data);
    } catch (error) {
      if (request.current !== controller) return;
      if (!controller.signal.aborted) setRefreshError(error instanceof Error ? error.message : "NHL analysis is temporarily unavailable.");
      else if (request.current === controller) setRefreshError("Analysis is taking longer than expected. Your game list and selections are still available; refresh to retry.");
    } finally {
      window.clearTimeout(timeout);
      if (request.current === controller) { request.current = null; setRefreshing(false); }
    }
  }, [initialSlate.date]);
  useEffect(() => {
    if (initialSlate.source === "demo") return;
    if (initialSlate.analysisPending) void refresh();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 180_000);
    return () => { window.clearInterval(timer); const controller = request.current; request.current = null; controller?.abort(); };
  }, [initialSlate.source, initialSlate.analysisPending, initialSlate.generatedAt, initialSlate.date, refresh]);
  function chooseView(next: BoardView) {
    if (next === 'research') { window.location.assign(`/research?sport=NHL&date=${slate.date}`); return; }
    setView(next);
    const url = new URL(window.location.href);
    if (next === "games") url.searchParams.delete("view"); else url.searchParams.set("view", next);
    window.history.replaceState(null, "", url);
  }
  const [selectedId, setSelectedId] = useState<string | null>(initialGame ?? null);
  useEffect(() => { setSelectedId(initialGame ?? null); }, [initialGame]);
  function openGame(id: string | null) {
    setSelectedId(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("game", id); else url.searchParams.delete("game");
    window.history.replaceState(null, "", url);
  }
  const [now, setNow] = useState(() => Date.parse(slate.generatedAt));
  useEffect(() => {
    const serverTime = Date.parse(slate.generatedAt);
    const began = performance.now();
    const tick = () => setNow(slate.source === "demo" ? serverTime : Math.max(Date.now(), serverTime + performance.now() - began));
    tick();
    const timer = window.setInterval(tick, 30_000);
    return () => window.clearInterval(timer);
  }, [slate.generatedAt, slate.source]);
  const selected = slate.games.find(row => row.game.id === selectedId);
  const readyCount = slate.games.filter(row => row.projection && isPregame(row.game, now)).length;
  const demo = slate.source === "demo";
  const visibleGames = slate.games.filter(({ game }) => (view !== "results" || ["LIVE", "CRIT", "OFF", "FINAL"].includes(game.state))
    && `${game.away.abbrev} ${game.away.name} ${game.home.abbrev} ${game.home.name}`.toLowerCase().includes(search.trim().toLowerCase()));
  const pickGames: PersonalPickGame[] = slate.games.map(({ game, projection, odds }) => ({
    id: game.id, startTime: game.startTimeUTC,
    status: ["FUT", "PRE", "SCHEDULED"].includes(game.state.toUpperCase()) ? "scheduled" : ["LIVE", "CRIT"].includes(game.state.toUpperCase()) ? "live"
      : ["OFF", "FINAL"].includes(game.state.toUpperCase()) ? "final" : game.state.toUpperCase() === "PPD" ? "postponed" : "unknown",
    home: { ...game.home, abbr: game.home.abbrev }, away: { ...game.away, abbr: game.away.abbrev },
    homeScore: game.score?.home, awayScore: game.score?.away,
    homeProbability: projection && isPregame(game, now) ? projection.moneyline.homeWin : undefined,
    quote: odds?.[0] ? { book: odds[0].book, home: odds[0].home, away: odds[0].away, quotedAt: odds[0].quotedAt, cutoffAt: odds[0].cutoffAt } : null,
    summary: projection ? "Research model estimate · Starting goalies unconfirmed" : undefined,
    detailHref: `/nhl?game=${encodeURIComponent(game.id)}`,
  }));

  return <div className={styles.board}>
    <header className={styles.intro}>
      <div className={styles.heading}>
        <div><span className={styles.eyebrow}>Hockey · {slateDate(slate.date)}</span><h1>NHL</h1></div>
      </div>
      <p className={styles.lead}>Games, scores, and your picks.</p>
      <div className={styles.sourceRow}>
        <span>{slate.status === "unavailable" ? "Schedule or model inputs unavailable" : `${slate.games.length} ${slate.games.length === 1 ? "game" : "games"} · ${readyCount} available for pregame analysis`}</span>
        <span>{demo ? "Demo snapshot" : "Generated"} <time dateTime={slate.generatedAt}>{easternTime(slate.generatedAt, true)}</time></span>
      </div>
      {demo && <div className={`${styles.notice} ${styles.demoNotice}`} role="status"><strong>Demo data</strong><p>These illustrative matchups and histories demonstrate the NHL model. They are not live NHL projections.</p></div>}
      <nav className={styles.boardTabs} aria-label="NHL sections">{BOARD_VIEWS.map(item => <button type="button" key={item.key} aria-current={view === item.key ? "page" : undefined} onClick={() => chooseView(item.key)}>{item.label}</button>)}</nav><div className={styles.boardActions}><Link href={`/advisor?sport=NHL&date=${slate.date}`}>Build with Slide →</Link></div>
      {!demo && <div className={styles.refreshRow}><span role="status">{refreshing ? "Loading player stats and matchup analysis…" : refreshError || "Schedule and stats refresh automatically."}</span><button className={styles.secondaryButton} type="button" disabled={refreshing} onClick={() => void refresh()}>{refreshing ? "Refreshing…" : "Refresh"}</button></div>}
    </header>

    {slate.status === "unavailable" && <section className={styles.unavailable} aria-label="NHL data unavailable">
      <h2>NHL data is unavailable</h2>
      <p className={styles.lead}>The current schedule or historical inputs could not be loaded. Projections will appear when the NHL source is available.</p>
      <button type="button" className={styles.secondaryButton} disabled={refreshing} onClick={() => void refresh()}>Reload NHL data</button>
    </section>}
    {slate.status === "empty" && <section className={styles.unavailable} aria-label="No NHL games scheduled">
      <h2>No NHL games on this date</h2><p className={styles.lead}>The NHL schedule contains no supported games for {slateDate(slate.date)}.</p>
    </section>}
    {selectedId && !selected && <p className={styles.notice}>This matchup is not in the current schedule. Choose an available game below.</p>}
    {slate.status === "partial" && <p className={styles.notice} role="status">Some games have incomplete inputs. Open an available matchup to see its sample and source limitations.</p>}

    {view === "picks" && <PersonalPicks sport="NHL" viewerId={viewerId} games={pickGames} scope={slate.date} serverNow={now} />}

    {view === "research" && <section className={styles.researchPanel} aria-label="NHL research"><h2>Matchup research</h2><p className={styles.lead}>Choose a game for available team inputs, player estimates and goalie scenarios.</p><div className={styles.researchGames}>{slate.games.map(({ game }) => <button type="button" className={styles.secondaryButton} key={game.id} onClick={() => openGame(game.id)}>{game.away.abbrev} at {game.home.abbrev} · {gameStatus(game, now)}</button>)}</div><details className={styles.sources}><summary>Model history and limitations</summary><NhlHistoricalPerformance modelVersion={slate.modelVersion} /><p className={styles.notice}>Team forecasts use shrunk scoring rates. Player ranges include fitted outcome variability. Starting goalies and lineups are unconfirmed; prospective betting performance is unestablished.</p></details></section>}

    {(view === "games" || view === "results") && <>
    <label className={styles.field}>Find a team<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search teams…" /></label>
    <section className={styles.gameGrid} aria-label="NHL matchups">
      {visibleGames.map(row => {
        const { game, projection } = row;
        const available = Boolean(projection && isPregame(game, now));
        return <article className={styles.card} key={game.id} aria-label={`${game.away.abbrev} at ${game.home.abbrev}`}>
          <div className={styles.cardTop}><h2>{game.away.abbrev} at {game.home.abbrev}</h2><span className={styles.badge}>{gameStatus(game, now)}</span></div>
          <div className={styles.cardMeta}><time dateTime={game.startTimeUTC}>{easternTime(game.startTimeUTC)}</time><span>{game.gameType === 3 ? "Playoffs" : "Regular season"}</span></div>
          {!game.score && <p className={styles.teamMatchup}>{game.away.name}<span>at {game.home.name}</span></p>}
          <RecordedOdds analysis={row} now={now} />
          {game.score && <div className={styles.scoreboard} aria-label="Actual game score"><div className={styles.teamScore}><span className={styles.teamAbbrev}>{game.away.abbrev}</span><strong className={styles.scoreNumber}>{game.score.away}</strong><span className={styles.teamName}>{game.away.name}</span></div><span className={styles.scoreCaption}>{gameStatus(game, now)}</span><div className={styles.teamScore}><span className={styles.teamAbbrev}>{game.home.abbrev}</span><strong className={styles.scoreNumber}>{game.score.home}</strong><span className={styles.teamName}>{game.home.name}</span></div></div>}
          {available && projection ? <>
            <details className={styles.cardResearch}><summary>Pregame model estimates</summary><Scoreboard game={game} projection={projection} />
            <dl className={styles.facts}>
              <div><dt>{game.away.abbrev} win chance</dt><dd>{percentage(projection.moneyline.awayWin)}</dd></div>
              <div><dt>{game.home.abbrev} win chance</dt><dd>{percentage(projection.moneyline.homeWin)}</dd></div>
              <div><dt>Expected total</dt><dd>{number(projection.expectedTotal)}</dd></div>
            </dl>
            <p className={styles.goalieNote}><span className={styles.statusDot} aria-hidden="true" />Starting goalies unconfirmed · Full game includes OT/SO</p>
            </details>
          </> : !game.score && <p className={styles.emptyInline}>{row.unavailableReason || (projection ? "Pregame analysis closes two minutes before puck drop. This model does not provide live estimates." : "There is not enough verified input to show a projection for this game.")}</p>}
          <button type="button" className={styles.cardAction} onClick={() => openGame(game.id)} aria-label={`Open ${game.away.abbrev} at ${game.home.abbrev} matchup`}>Game details & stats <span className={styles.arrow} aria-hidden="true">→</span></button>
        </article>;
      })}
    </section>
    {visibleGames.length === 0 && slate.games.length > 0 && <p className={styles.emptyInline}>{search ? "No teams match your search." : "No live or final scores yet. Today’s upcoming games are in Games."}{search && <button type="button" className={styles.secondaryButton} onClick={() => setSearch("")}>Clear search</button>}</p>}
    </>}

    <details className={styles.sources}>
      <summary>Sources and model details</summary>
      <div className={styles.sourcesContent}>
        {slate.warnings.length > 0 && <ul className={styles.warnings}>{slate.warnings.map((warning, i) => <li key={`${i}-${warning}`}>{warning}</li>)}</ul>}
        <p>Model version: {slate.modelVersion}. Dates and times are shown in Eastern time. {slate.oddsStatus === "available" ? "Recorded moneylines preserve their original bookmaker timestamps. They are not live prices or full parlay quotes." : slate.oddsStatus === "unavailable" ? "Stored bookmaker captures could not be loaded. Games and model estimates remain available." : "No matching recorded sportsbook prices are available for these games."}</p>
        <p>Game totals include the deciding overtime or shootout goal. Player statistics exclude shootouts. Player and goalie distributions are separate marginal estimates; they do not price correlated parlays.</p>
        {slate.sources.length ? <ul className={styles.sourceList}>{slate.sources.map((source, i) => <li key={`${source.url}-${i}`}><a href={source.url} target="_blank" rel="noreferrer">{source.url}</a><time dateTime={source.fetchedAt}>Retrieved {easternTime(source.fetchedAt, true)}</time></li>)}</ul> : <p>{demo ? "This demo uses synthetic inputs; no live source was consulted." : "No source response was available for this snapshot."}</p>}
      </div>
    </details>

    {selected && <MatchupModal key={selected.game.id} analysis={selected} onClose={() => openGame(null)} demo={demo} now={now} />}
  </div>;
}

export function NhlLoadingSkeleton() {
  return <div className={styles.board} aria-busy="true" aria-label="Loading NHL analysis">
    <header className={styles.intro}><span className={styles.eyebrow}>Hockey</span><h1>NHL</h1><p className={styles.loadingText} role="status">Loading the NHL schedule and recent game history…</p></header>
    <div className={styles.gameGrid} aria-hidden="true">{[0, 1].map(i => <div key={i} className={styles.skeletonCard}><span className={styles.skeletonLine} /><div className={styles.skeletonScore} /><span className={styles.skeletonLine} /></div>)}</div>
  </div>;
}

type Tab = "matchup" | "players" | "goalies" | "scenarios" | "insights";
const TABS: { key: Tab; label: string }[] = [{ key: "matchup", label: "Matchup" }, { key: "players", label: "Players" }, { key: "goalies", label: "Goalies" }, { key: "scenarios", label: "Scenarios" }, { key: "insights", label: "Model insights" }];

function MatchupModal({ analysis, onClose, demo, now }: { analysis: NhlGameAnalysis; onClose: () => void; demo: boolean; now: number }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [tab, setTab] = useState<Tab>("matchup");
  const id = useId();
  const { game } = analysis;
  const projection = isPregame(game, now) ? analysis.projection : null;
  const tabs = projection ? TABS : TABS.slice(0, 1);
  const activeTab = projection ? tab : "matchup";
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (!element.open) {
      if (typeof element.showModal === "function") element.showModal();
      else element.setAttribute("open", "");
    }
    element.querySelector<HTMLButtonElement>("button")?.focus();
    // Native close events are queued. Strict Mode may already have reopened
    // this element before the cleanup's close event reaches the new listener.
    const handleClose = () => { if (!element.open) onCloseRef.current(); };
    element.addEventListener("close", handleClose);
    return () => {
      element.removeEventListener("close", handleClose);
      if (typeof element.close === "function" && element.open) element.close();
      document.body.style.overflow = overflow;
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  function containFocus(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === "Escape") { event.preventDefault(); onClose(); return; }
    if (event.key !== "Tab") return;
    const items = Array.from(dialog.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter(item => !item.closest("[hidden]") && item.getClientRects().length > 0);
    const first = items[0], last = items.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }

  function changeTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next = index;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft") next = (index + tabs.length - 1) % tabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    else return;
    event.preventDefault(); setTab(tabs[next].key);
    document.getElementById(`${id}-${tabs[next].key}-tab`)?.focus();
  }

  return <dialog ref={dialog} className={styles.dialog} aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`} onKeyDown={containFocus} onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => {
    if (event.target !== event.currentTarget) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
  }}>
    <div className={styles.dialogInner}>
      <header className={styles.dialogHeader}>
        <div className={styles.dialogIdentity}><span className={styles.eyebrow}>{demo ? "Demo · " : ""}NHL matchup</span><h2 id={`${id}-title`}>{game.away.abbrev} at {game.home.abbrev}</h2><p id={`${id}-description`} className={styles.muted}>{easternTime(game.startTimeUTC, true)} · {projection ? "Research baseline · Lineups unconfirmed" : gameStatus(game, now)}</p></div>
        <button type="button" className={styles.close} aria-label="Close NHL matchup" onClick={onClose}><span aria-hidden="true">×</span></button>
      </header>
      {projection && <div role="tablist" aria-label="Matchup analysis" className={styles.tabs}>{tabs.map((item, index) => <button type="button" key={item.key} id={`${id}-${item.key}-tab`} aria-controls={`${id}-${item.key}-panel`} role="tab" aria-label={item.label} aria-selected={activeTab === item.key} tabIndex={activeTab === item.key ? 0 : -1} className={styles.tab} onClick={() => setTab(item.key)} onKeyDown={event => changeTab(event, index)}>{item.key === "insights" ? "Model" : item.label}</button>)}</div>}
      <div className={styles.dialogBody}>
        {tabs.map(item => <section key={item.key} role="tabpanel" id={`${id}-${item.key}-panel`} aria-labelledby={projection ? `${id}-${item.key}-tab` : `${id}-title`} className={styles.panel} hidden={activeTab !== item.key}>
          {activeTab === item.key && item.key === "matchup" && (projection ? <MatchupPanel game={game} projection={projection} warnings={analysis.warnings} /> : <RecordedGamePanel analysis={analysis} now={now} />)}
          {projection && activeTab === item.key && item.key === "players" && <PlayerPanel game={game} projection={projection} />}
          {projection && activeTab === item.key && item.key === "goalies" && <GoaliePanel game={game} projection={projection} />}
          {projection && activeTab === item.key && item.key === "scenarios" && <NhlScenarios game={game} projection={projection} />}
          {projection && activeTab === item.key && item.key === "insights" && <><NhlModelInsights projection={projection} /><NhlAsk gameId={game.id} /></>}
        </section>)}
      </div>
    </div>
  </dialog>;
}

function RecordedGamePanel({ analysis, now }: { analysis: NhlGameAnalysis; now: number }) {
  const { game, projection } = analysis;
  return <>
    <div className={styles.scoreboard} aria-label={game.score ? "Actual game score" : "Scheduled matchup"}>
      {[game.away, game.home].map((team, index) => <div className={styles.teamScore} key={team.id}><span className={styles.teamAbbrev}>{team.abbrev}</span>{game.score && <strong className={styles.scoreNumber}>{index === 0 ? game.score.away : game.score.home}</strong>}<span className={styles.teamName}>{team.name}</span></div>)}
    </div>
    <p className={styles.muted}>{gameStatus(game, now)} · {game.gameType === 3 ? "Playoffs" : "Regular season"} · {easternTime(game.startTimeUTC, true)}</p>
    <p className={styles.notice}>{!isPregame(game, now) ? "Pregame model estimates are closed. Recorded scores and available historical inputs remain visible; live player statistics are not provided by this model." : analysis.unavailableReason || "Model inputs are not available for this matchup yet. The schedule remains available."}</p>
    <RecordedOdds analysis={analysis} now={now} />
    {projection?.teamInputs && <section className={styles.panel} aria-label="Recorded team inputs"><h3>Recorded team inputs</h3><p className={styles.muted}>Shrunk historical rates recorded {easternTime(projection.asOf, true)}. These are model inputs, not live game statistics.</p><dl className={styles.metaGrid}>{(["away", "home"] as const).map(side => <div key={side}><dt>{game[side].name}</dt><dd>Goals for {number(projection.teamInputs![side].goalsFor, 2)} · against {number(projection.teamInputs![side].goalsAgainst, 2)}</dd><dd>Shots for {number(projection.teamInputs![side].shotsFor)} · against {number(projection.teamInputs![side].shotsAgainst)}</dd></div>)}</dl></section>}
    {analysis.warnings.length > 0 && <details className={styles.sources}><summary>Source limitations</summary><ul className={styles.warnings}>{analysis.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></details>}
  </>;
}

function MatchupPanel({ game, projection, warnings }: { game: NhlGame; projection: NhlProjection; warnings: string[] }) {
  const allWarnings = [...new Set([...warnings, ...projection.warnings])];
  return <>
    <Scoreboard game={game} projection={projection} />
    <div className={styles.probabilityBlock}>
      <div className={styles.sectionHeading}><h3>Full-game win probability</h3><span className={styles.muted}>Includes OT/SO</span></div>
      <div className={styles.probabilityLabels}><span>{game.away.abbrev}<strong>{percentage(projection.moneyline.awayWin)}</strong></span><span>{game.home.abbrev}<strong>{percentage(projection.moneyline.homeWin)}</strong></span></div>
      <div className={styles.probabilityTrack} aria-hidden="true"><span className={styles.awayBar} style={{ width: `${100 * projection.moneyline.awayWin}%` }} /><span className={styles.homeBar} style={{ width: `${100 * projection.moneyline.homeWin}%` }} /></div>
    </div>
    <div className={styles.panel}>
      <div className={styles.sectionHeading}><h3>After 60 minutes</h3><span className={styles.muted}>Regulation only</span></div>
      <dl className={styles.regulation}><div><dt>{game.away.abbrev} win</dt><dd>{percentage(projection.regulation.awayWin)}</dd></div><div><dt>Tied</dt><dd>{percentage(projection.regulation.draw)}</dd></div><div><dt>{game.home.abbrev} win</dt><dd>{percentage(projection.regulation.homeWin)}</dd></div></dl>
      <p className={styles.muted}>Expected regulation goals: {game.away.abbrev} {number(projection.awayExpectedGoals)} · {game.home.abbrev} {number(projection.homeExpectedGoals)}. A tied game adds one deciding goal to the final total.</p>
    </div>
    <LineExplorer title="Explore the game total" markets={[{ stat: "total", mean: projection.expectedTotal, pmf: projection.totalPmf }]} />
    <section className={styles.panel} aria-label="Team comparison"><h3>Team comparison</h3>
      <p className={styles.muted}>Shrunk per-game history inputs, not shot-quality expected goals. Power play, penalty kill and verified lineup data are unavailable.</p>
      {projection.teamInputs ? <dl className={styles.metaGrid}>{(["away", "home"] as const).map(side => <div key={side}><dt>{game[side].name}</dt><dd>Goals for {number(projection.teamInputs![side].goalsFor, 2)} · against {number(projection.teamInputs![side].goalsAgainst, 2)}</dd><dd>Shots for {number(projection.teamInputs![side].shotsFor)} · against {number(projection.teamInputs![side].shotsAgainst)}</dd></div>)}</dl> : <p>Team input details are unavailable in this snapshot.</p>}
      <h3>Most likely regulation scores</h3><ol className={styles.warnings}>{likelyRegulationScores(projection.homeExpectedGoals, projection.awayExpectedGoals).map(score => <li key={`${score.away}-${score.home}`}>{game.away.abbrev} {score.away} – {game.home.abbrev} {score.home} · {percentage(score.probability)}</li>)}</ol>
    </section>
    {allWarnings.length > 0 && <div className={styles.notice}><ul className={styles.warnings}>{allWarnings.map((warning, i) => <li key={i}>{warning}</li>)}</ul></div>}
    <details className={styles.sources}><summary>Inputs and assumptions</summary><div className={styles.sourcesContent}>
      <dl className={styles.metaGrid}><div><dt>Prediction cutoff</dt><dd>{easternTime(projection.asOf, true)}</dd></div><div><dt>Model</dt><dd>{projection.modelVersion}</dd></div><div><dt>{game.away.abbrev} prior games</dt><dd>{projection.sample.awayGames}</dd></div><div><dt>{game.home.abbrev} prior games</dt><dd>{projection.sample.homeGames}</dd></div></dl>
      <p>Team scoring is shrunk toward {number(projection.assumptions.teamGoalsPrior)} goals over {projection.assumptions.teamPriorGames} prior-equivalent games. Home advantage multiplier: {number(projection.assumptions.homeAdvantage, 2)}. These are baseline assumptions, not fitted NHL performance claims.</p>
      <p>Game scoring uses team history; it is not adjusted for the identity of the starting goalie. The Goalies tab shows separate save scenarios.</p>
      <ul className={styles.warnings}>{projection.limits.map((limit, i) => <li key={i}>{limit}</li>)}</ul>
    </div></details>
  </>;
}

type ExplorerMarket = Omit<NhlMarketProjection, "stat"> & { stat: NhlStat | "total" };

function LineExplorer({ title, markets, conditional = false }: { title: string; markets: ExplorerMarket[]; conditional?: boolean }) {
  const [stat, setStat] = useState<NhlStat | "total">(markets[0]?.stat ?? "shots_on_goal");
  const [line, setLine] = useState(String(DEFAULT_LINE[stat]));
  const id = useId();
  const market = markets.find(item => item.stat === stat) ?? markets[0];
  const threshold = Number(line);
  const valid = line.trim() !== "" && Number.isFinite(threshold) && threshold >= 0 && threshold <= 100 && Number.isInteger(threshold * 2);
  let result: { over: number; under: number; push: number } | null = null;
  let interval: [number, number] | null = null;
  if (market) { try { interval = predictionInterval(market.pmf); } catch { /* unavailable distribution */ } }
  if (market && valid) {
    try { const evaluated = evaluateNhlLine(market.pmf, threshold, "over"); result = { over: evaluated.win, under: evaluated.loss, push: evaluated.push }; } catch { /* An invalid distribution must not display estimates. */ }
  }
  return <section className={styles.explorer} aria-label={title}>
    <div className={styles.explorerHeader}><div className={styles.explorerTitle}><span className={styles.explorerLabel}>Probability explorer</span><h3>{title}</h3></div>{market && <span className={styles.badge}>Mean {number(market.mean, 2)}</span>}</div>
    <div className={styles.explorerControls}>
      {markets.length > 1 && <div className={styles.field}><label htmlFor={`${id}-statistic`}>Statistic</label><select id={`${id}-statistic`} value={market?.stat} onChange={event => { const next = event.target.value as NhlStat; setStat(next); setLine(String(DEFAULT_LINE[next])); }}>{markets.map(item => <option value={item.stat} key={item.stat}>{STAT_LABEL[item.stat]}</option>)}</select></div>}
      <div className={styles.field}><label htmlFor={`${id}-line`}>{market ? STAT_LABEL[market.stat] : "Statistic"} threshold</label><div className={styles.thresholdControl}>
        <button type="button" className={styles.stepButton} aria-label="Decrease threshold by 0.5" disabled={!valid || threshold <= 0} onClick={() => setLine(String(Math.max(0, threshold - .5)))}>−</button>
        <input id={`${id}-line`} type="number" inputMode="decimal" min="0" max="100" step="0.5" value={line} onChange={event => setLine(event.target.value)} aria-invalid={!valid} aria-describedby={`${id}-help`} />
        <button type="button" className={styles.stepButton} aria-label="Increase threshold by 0.5" disabled={!valid || threshold >= 100} onClick={() => setLine(String(Math.min(100, threshold + .5)))}>+</button>
      </div></div>
    </div>
    {!valid && <p className={styles.formError} role="alert">Enter a threshold from 0 to 100 in steps of 0.5.</p>}
    {result ? <dl className={styles.resultGrid} aria-live="polite" aria-label="Threshold probabilities"><div><dt>Over {threshold}</dt><dd>{percentage(result.over)}</dd></div><div><dt>Under {threshold}</dt><dd>{percentage(result.under)}</dd></div><div><dt>Push</dt><dd>{percentage(result.push)}</dd></div></dl> : valid && <p className={styles.muted}>This distribution is unavailable.</p>}
    {interval && market && <>
      <p className={styles.muted}>Central 80% model outcome range: {interval[0]}–{interval[1]}. Discrete endpoints can contain more than 80%; this is not a parameter confidence interval.</p>
      <details className={styles.sources}><summary>Outcome distribution</summary><div className={styles.distribution} aria-label={`${STAT_LABEL[market.stat]} distribution`}>
        {market.pmf.map((p, outcome) => p >= .001 && <div className={styles.distributionRow} key={outcome}><span>{outcome}</span><meter min="0" max="1" value={p} aria-label={`Probability of ${outcome}`} /><span>{percentage(p)}</span></div>)}
        <p className={styles.muted}>Rows below 0.1% are omitted visually; all outcomes remain included in threshold calculations.</p>
      </div></details>
    </>}
    <p id={`${id}-help`} className={styles.muted}>{conditional ? "Conditional on this goalie starting. " : ""}Your threshold is independent of any sportsbook line or price. {valid && Number.isInteger(threshold) ? "An exact match is a push." : "Half-unit thresholds have no push."}</p>
  </section>;
}

function PlayerPanel({ game, projection }: { game: NhlGame; projection: NhlProjection }) {
  const [search, setSearch] = useState("");
  const [team, setTeam] = useState("all");
  const [selected, setSelected] = useState<string | null>(null);
  const filterId = useId();
  const players = useMemo(() => projection.players.filter(player => player.kind === "skater").sort((a, b) => (Number.isFinite(marketMean(b, "shots_on_goal")) ? marketMean(b, "shots_on_goal") : -1) - (Number.isFinite(marketMean(a, "shots_on_goal")) ? marketMean(a, "shots_on_goal") : -1) || a.name.localeCompare(b.name)), [projection.players]);
  const filtered = players.filter(player => (team === "all" || player.teamId === team) && player.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const player = filtered.find(item => item.playerId === selected);
  return <>
    <p className={styles.notice}>Player estimates assume participation. Current roster membership and recent ice time do not confirm today’s lineup or role. Goals, assists, and points include overtime but exclude shootouts.</p>
    <div className={styles.filters}><label className={styles.field}>Find a player<input type="search" placeholder="Search by name" value={search} onChange={event => setSearch(event.target.value)} aria-label="Search NHL players" /></label><div className={styles.field}><label htmlFor={`${filterId}-team`}>Team</label><select id={`${filterId}-team`} value={team} onChange={event => setTeam(event.target.value)}><option value="all">Both teams</option><option value={game.away.id}>{game.away.abbrev}</option><option value={game.home.id}>{game.home.abbrev}</option></select></div></div>
    <div className={styles.sectionHeading}><h3>Skater projections</h3><span className={styles.muted}>{filtered.length} players · Sorted by shots</span></div>
    {filtered.length === 0 && <p className={styles.emptyInline}>{players.length ? "No players match your search." : "No skater projections are available from the current inputs."}</p>}
    <div className={styles.playerList}>{filtered.map(item => <article className={styles.playerRow} key={item.playerId} data-selected={item.playerId === player?.playerId} aria-label={`${item.name} projection`}>
      <div className={styles.playerIdentity}><div><button type="button" className={styles.playerButton} aria-label={`Explore ${item.name} props`} aria-expanded={item.playerId === player?.playerId} onClick={() => setSelected(value => value === item.playerId ? null : item.playerId)}>{item.name}</button><p className={styles.playerDetail}>{teamAbbrev(game, item.teamId)} · {item.position} · {number(item.expectedToiMinutes)} projected minutes</p></div><span className={styles.lowSample}>{item.sampleGames} prior games{item.lowSample ? " · Low sample" : ""}</span></div>
      <dl className={styles.playerStats}>{(["shots_on_goal", "goals", "assists", "points"] as const).map(stat => <div key={stat}><dt>{STAT_LABEL[stat]}</dt><dd>{number(marketMean(item, stat), stat === "shots_on_goal" ? 1 : 2)}</dd></div>)}</dl>
      {player?.playerId === item.playerId && <LineExplorer title={player.name} markets={player.markets} />}
    </article>)}</div>
  </>;
}

function GoaliePanel({ game, projection }: { game: NhlGame; projection: NhlProjection }) {
  const goalies = projection.players.filter(player => player.kind === "goalie");
  const [selected, setSelected] = useState<string | null>(null);
  const goalie = goalies.find(player => player.playerId === selected);
  return <>
    <p className={styles.notice}>Starting goalies are unconfirmed. Each estimate is a separate scenario conditional on that goalie starting and an assumed 60-minute workload, using historical save probability and opponent shot volume. Extra overtime workload is not modeled.</p>
    <div className={styles.goalieGrid}>{[game.away, game.home].map(team => <section key={team.id} className={styles.goalieTeam} aria-label={`${team.abbrev} goalie scenarios`}><h3>{team.name}</h3>{goalies.filter(player => player.teamId === team.id).map(player => <article key={player.playerId} className={styles.goalieCard} data-selected={player.playerId === goalie?.playerId}>
      <button type="button" className={styles.playerButton} aria-label={`Explore ${player.name} saves`} aria-expanded={player.playerId === goalie?.playerId} onClick={() => setSelected(value => value === player.playerId ? null : player.playerId)}>{player.name}</button><span className={styles.playerDetail}>Unconfirmed · If starting</span><div className={styles.goalieStat}><span className={styles.muted}>Expected saves</span><strong>{number(marketMean(player, "saves"))}</strong></div><p className={styles.playerDetail}>{player.sampleGames} prior appearances{player.lowSample ? " · Low sample" : ""} · {number(player.expectedToiMinutes)} projected minutes</p>
      {player.goalie && <p className={styles.playerDetail}>Expected shots faced {number(player.goalie.expectedShotsAgainst)} · goals allowed {number(player.goalie.expectedGoalsAgainst, 2)} · shrunk save probability {percentage(player.goalie.saveProbability)}</p>}
      {goalie?.playerId === player.playerId && <LineExplorer title={`${goalie.name} saves`} markets={goalie.markets} conditional />}
    </article>)}{goalies.every(player => player.teamId !== team.id) && <p className={styles.emptyInline}>No goalie history available for this team.</p>}</section>)}</div>
    <p className={styles.muted}>Shootout attempts do not count as saves. These scenarios do not confirm who will start or account for every possible injury, substitution, or empty-net sequence.</p>
  </>;
}
