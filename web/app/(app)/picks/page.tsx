import { DateNavigation } from "@/components/SlateDate";
import { getDateContext } from "@/lib/dateContext";
import Link from "next/link";

import { AddPick, LoadParlay } from "@/components/AddToSlip";
import { HideIfStarted } from "@/components/HideIfStarted";
import { NoGroup } from "@/components/NoGroup";

import { openGameIds } from "@/lib/board";
import { getGames, getSlate, getParlays, getStraightPicks, getTopPicks, requireViewer } from "@/lib/data";
import { american, money, pct, signedPct, slateDay, tipTime } from "@/lib/format";
import { legLabel, type Leg } from "@/lib/legs";
import { STAKE_CAPS } from "@/lib/odds";
import type { Game, Pick } from "@/lib/types";
import { ANALYSIS_STATUS, recommendationsEnabled } from "@/lib/analysis";
import { ResearchCandidates } from "@/components/ResearchCandidates";
import { RefreshQuotes } from "@/components/RefreshQuotes";
import controls from "@/components/NbaControls.module.css";

export const metadata = { title: "NBA model research" };

const FILTERS = [
  { key: "all", label: "All", markets: null },
  { key: "total", label: "Totals", markets: ["total", "team_total"] },
  { key: "moneyline", label: "Moneylines", markets: ["moneyline"] },
  { key: "player", label: "Player props", markets: ["player"] },
] as const;

function teamsOf(games: Map<string, Game>, gameId: string) {
  const g = games.get(gameId);
  return { home: g?.home_abbr ?? "Home", away: g?.away_abbr ?? "Away", label: g ? `${g.away_abbr} at ${g.home_abbr}` : gameId };
}

function teamPair(games: Map<string, Game>, gameId: string) {
  const t = teamsOf(games, gameId);
  return { home: t.home, away: t.away };
}

export default async function PicksPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const viewer = await requireViewer();
  if (!viewer.groups.length) return <NoGroup name={viewer.profile.display_name} />;
  const context = await getDateContext();
  const slate = await getSlate(context.date).catch(() => null);
  if (!slate) return <><DateNavigation {...context}/><div className="page-head"><h1>NBA model research</h1><p className="sub">{context.date}</p></div>
    <section className={controls.empty}><h2>No model publication is available</h2><p>Recorded model markets need a published forecast. You can still view reported team stats, explore available market evidence, and choose your own winners.</p>
      <div className={controls.actions}><Link className="btn" href={`/nba?d=${context.date}`}>View NBA games</Link><Link href={`/advisor?sport=NBA&date=${context.date}`}>Explore with Slide</Link></div><RefreshQuotes/></section></>;
  const { m } = await searchParams;
  const filter = FILTERS.find((f) => f.key === m) ?? FILTERS[0];
  const SHOWN = 150;
  const gamesList = await getGames(slate.slate_date);
  const open = openGameIds(gamesList);
  const [allStraight, allShown, allParlays] = await Promise.all([
    getStraightPicks(slate.slate_date),
    getTopPicks(slate.slate_date, filter.markets, SHOWN, [...open]),
    getParlays(slate.slate_date),
  ]);
  const games = new Map(gamesList.map((g) => [g.game_id, g]));
  // the model prices games before tip only: a started game's picks come off
  const straight = allStraight.filter((p) => open.has(p.game_id));
  const shown = allShown.filter((p) => open.has(p.game_id));
  const parlays = allParlays.filter((x) => x.legs.every((l) => open.has(l.game_id)));
  const nStarted = gamesList.length - open.size;
  const nPriced = slate.meta?.n_priced_legs ?? shown.length;
  const scale = viewer.profile.kelly_mult / 0.25; // the pipeline sizes at quarter Kelly
  const label = (p: Pick) => legLabel(p as unknown as Leg, teamsOf(games, p.game_id));

  return (
    <>
      <DateNavigation {...context}/>
      <div className="page-head">
        <h1>{recommendationsEnabled(slate) ? "Today’s picks" : "NBA model research"}</h1>
        <p className="sub">NBA · {slateDay(slate.slate_date)}</p>
      </div>
      {nStarted > 0 && <p className="note" style={{ marginBottom: 16 }}>
        {nStarted === gamesList.length ? "Every game has" : `${nStarted} ${nStarted === 1 ? "game has" : "games have"}`} started or tips within two minutes. Pricing closes two minutes before tip, so {nStarted === 1 ? "its lines are" : "their lines are"} off this page.
      </p>}

      {!recommendationsEnabled(slate) ? <div className="analysis-banner">
        <strong>Research estimates · no validated recommendations</strong>
        <p>Explore recorded model lines and add selections to your slip. No stakes are suggested.</p>
        <details className="why"><summary>Model validation status</summary><p>{ANALYSIS_STATUS}. A fresh price does not establish a profitable prediction. This status does not mean every market was tested and found unprofitable.</p></details>
        <RefreshQuotes />
      </div> : straight.length === 0 ? (
        <div className="empty">
          <strong>No qualifying picks right now</strong>
          <p>
            Live calibration has not been validated at the app&rsquo;s decision times. Prices and estimated value are available for research; no stakes are recommended.
          </p>
        </div>
      ) : (
        <section className="section" style={{ marginTop: 0 }} aria-labelledby="straight-h">
          <div className="section-head">
            <h2 id="straight-h">Straight bets</h2>
            <p>Stakes use your bankroll of {money(viewer.profile.bankroll)} and your Kelly setting.</p>
          </div>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Bet</th>
                  <th className="hide-sm">Game</th>
                  <th className="hide-sm">Book</th>
                  <th className="num">Price</th>
                  <th className="num hide-sm">Fair</th>
                  <th className="num">Wins</th>
                  <th className="num">EV</th>
                  <th className="num">Stake</th>
                  <th className="num"><span className="visually-hidden">Add to slip</span></th>
                </tr>
              </thead>
              <tbody>
                {straight.map((p) => (
                  <HideIfStarted key={p.id} gameId={p.game_id}>
                  <tr>
                    <td>
                      <div className="who">
                        <strong>{label(p)}</strong>
                        <span className="team only-sm">
                          {teamsOf(games, p.game_id).label}, {p.book}
                        </span>
                      </div>
                    </td>
                    <td className="hide-sm">
                      <Link href={`/game/${p.game_id}?d=${p.slate_date}`}>{teamsOf(games, p.game_id).label}</Link>
                    </td>
                    <td className="hide-sm">{p.book}</td>
                    <td className="num">{american(p.price)}</td>
                    <td className="num hide-sm">{american(p.fair_price)}</td>
                    <td className="num">{pct(p.p_fair, 1)}</td>
                    <td className="num pos">{signedPct(p.ev)}</td>
                    <td className="num">{money(Math.min(p.stake_frac * scale, STAKE_CAPS.straight) * viewer.profile.bankroll)}</td>
                    <td className="num">
                      <AddPick pick={p} teams={teamPair(games, p.game_id)} />
                    </td>
                  </tr>
                  </HideIfStarted>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {parlays.length > 0 && (
        <section className="section" aria-labelledby="parlays-h">
          <div className="section-head">
            <h2 id="parlays-h">Model-priced parlays</h2>
            <p>Same-game combos only appear when their legs land together more often than chance.</p>
          </div>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Legs</th>
                  <th className="num">Hits</th>
                  <th className="num">Fair</th>
                  <th className="num">Correlation</th>
                  <th className="num">Offered</th>
                </tr>
              </thead>
              <tbody>
                {parlays.map((x) => (
                  <HideIfStarted key={x.id} gameIds={[...new Set(x.legs.map((l) => l.game_id))]}>
                  <tr>
                    <td>
                      {x.legs.map((l, i) => (
                        <div key={i}>{legLabel(l, teamsOf(games, l.game_id))}</div>
                      ))}
                      <span className="hint">{x.same_game ? `Same game, ${teamsOf(games, x.game_id ?? "").label}` : "Across games"}</span>
                      <div style={{ marginTop: 6 }}>
                        <LoadParlay
                          date={slate.slate_date}
                          legs={x.legs}
                          teams={Object.fromEntries(x.legs.map((l) => [l.game_id, teamPair(games, l.game_id)]))}
                        />
                      </div>
                    </td>
                    <td className="num">{pct(x.p_hit, 1)}</td>
                    <td className="num">{american(x.fair_american)}</td>
                    <td className="num">×{x.correlation_lift.toFixed(2)}</td>
                    <td className="num">{x.offered_american == null ? "ask your book" : american(x.offered_american)}</td>
                  </tr>
                  </HideIfStarted>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="section" aria-labelledby="all-h">
        <div className="section-head">
          <h2 id="all-h">Lines to research</h2>
          <p>
            {Math.min(SHOWN, shown.length)} pregame lines from {nPriced.toLocaleString()} priced ({slate.meta?.odds_sources?.map((x) => x === "the-odds-api" ? "The Odds API" : x === "espn" ? "ESPN" : x).join(" and ") ?? "the books"}), ordered by estimated value at the snapshot price. An exploration order, not a recommendation. Every player line is on its game&rsquo;s page.
          </p>
        </div>
        <nav className="chip-row" aria-label="Filter by market">
          {FILTERS.map((f) => (
            <Link key={f.key} className="chip" href={`/picks?${context.explicit ? `d=${context.date}&` : ""}${f.key === "all" ? "" : `m=${f.key}`}`} aria-current={f.key === filter.key ? "true" : undefined}>
              {f.label}
            </Link>
          ))}
        </nav>
        {shown.length === 0 ? (
          <p className="note">
            {filter.key === "all" ? "No lines were priced on this slate." : `No ${filter.label.toLowerCase()} were priced on this slate.`}
            {filter.key === "player" && " Published player projections, when available, are on each game page."}
          </p>
        ) : (
          <ResearchCandidates picks={shown} games={gamesList} serverNow={Date.now()} />
        )}
        <details className="why">
          <summary>How these numbers work</summary>
          <p className="note">
            Price implies is the chance the book&rsquo;s price suggests, vig included. Slide est. blends the simulator (Model) with
            paired market prices with the vig removed (Market), using retrospectively fitted weights that have not been validated at
            live decision times. Est. EV is an estimate at the displayed price. Source quotes expire after 20 minutes; confirm current
            prices at the venue. Prices come from The Odds API.
          </p>
        </details>
      </section>
    </>
  );
}
