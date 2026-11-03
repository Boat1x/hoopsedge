import Link from "next/link";

import { AddPick, LoadParlay } from "@/components/AddToSlip";
import { HideIfStarted } from "@/components/HideIfStarted";
import { NoGroup } from "@/components/NoGroup";

import { openGameIds } from "@/lib/board";
import { getGames, getLatestSlate, getParlays, getStraightPicks, getTopPicks, requireViewer } from "@/lib/data";
import { american, money, pct, signedPct, slateDay, tipTime } from "@/lib/format";
import { legLabel, type Leg } from "@/lib/legs";
import { STAKE_CAPS } from "@/lib/odds";
import type { Game, Pick } from "@/lib/types";

export const metadata = { title: "Picks" };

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
  const slate = await getLatestSlate();
  if (!slate) {
    return (
      <div className="empty">
        <strong>No slate yet</strong>
        <p>Picks show up after the model&rsquo;s morning run.</p>
      </div>
    );
  }
  const { m } = await searchParams;
  const filter = FILTERS.find((f) => f.key === m) ?? FILTERS[0];
  const SHOWN = 150;
  const [allStraight, allShown, gamesList, allParlays] = await Promise.all([
    getStraightPicks(slate.slate_date),
    getTopPicks(slate.slate_date, filter.markets, SHOWN),
    getGames(slate.slate_date),
    getParlays(slate.slate_date),
  ]);
  const games = new Map(gamesList.map((g) => [g.game_id, g]));
  // the model prices games before tip only: a started game's picks come off
  const open = openGameIds(gamesList);
  const straight = allStraight.filter((p) => open.has(p.game_id));
  const shown = allShown.filter((p) => open.has(p.game_id));
  const parlays = allParlays.filter((x) => x.legs.every((l) => open.has(l.game_id)));
  const nStarted = gamesList.length - open.size;
  const nPriced = slate.meta?.n_priced_legs ?? shown.length;
  const scale = viewer.profile.kelly_mult / 0.25; // the pipeline sizes at quarter Kelly
  const label = (p: Pick) => legLabel(p as unknown as Leg, teamsOf(games, p.game_id));

  return (
    <>
      <div className="page-head">
        <h1>Picks</h1>
        <p className="sub">
          {slateDay(slate.slate_date)}. Recommendations require a fresh executable price and validated evidence of positive expected value.
          {nStarted > 0 &&
            ` ${nStarted === gamesList.length ? "Every game has" : `${nStarted} ${nStarted === 1 ? "game has" : "games have"}`} started or tips within two minutes; pricing closes two minutes before tip, so ${nStarted === 1 ? "its picks are" : "their picks are"} off this page.`}
        </p>
      </div>

      {straight.length === 0 ? (
        <div className="empty">
          <strong>Validated recommendations not yet enabled</strong>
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
            <h2 id="parlays-h">Parlays the model likes</h2>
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
          <h2 id="all-h">Every priced line</h2>
          <p>
            {nPriced.toLocaleString()} lines priced from {slate.meta?.odds_sources?.join(" and ") ?? "the books"}; the{" "}
            {Math.min(SHOWN, shown.length)} highest estimated EVs are below. Every player line is on its game&rsquo;s page.
          </p>
        </div>
        <nav className="chip-row" aria-label="Filter by market">
          {FILTERS.map((f) => (
            <Link key={f.key} className="chip" href={f.key === "all" ? "/picks" : `/picks?m=${f.key}`} aria-current={f.key === filter.key ? "true" : undefined}>
              {f.label}
            </Link>
          ))}
        </nav>
        {shown.length === 0 ? (
          <p className="note">
            No {filter.label.toLowerCase()} were priced on this slate.
            {filter.key === "player" && " DraftKings posts props on game days; fair prop lines are on each game page meanwhile."}
          </p>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Bet</th>
                  <th className="hide-sm">Game</th>
                  <th className="hide-sm">Book</th>
                  <th className="num">Price</th>
                  <th className="num hide-sm">Model</th>
                  <th className="num hide-sm">Market</th>
                  <th className="num">Blended</th>
                  <th className="num">EV</th>
                  <th className="num"><span className="visually-hidden">Add to slip</span></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((p) => (
                  <HideIfStarted key={p.id} gameId={p.game_id}>
                  <tr className={p.ev < 0 ? "muted" : undefined}>
                    <td>
                      <div className="who">
                        <span>{label(p)}</span>
                        <span className="team only-sm">
                          {teamsOf(games, p.game_id).label}, {p.book}
                        </span>
                        <span className="hint">{p.quoted_at ? `Quoted ${tipTime(p.quoted_at)} ET` : "Quote time unavailable"}</span>
                      </div>
                    </td>
                    <td className="hide-sm">
                      <Link href={`/game/${p.game_id}?d=${p.slate_date}`}>{teamsOf(games, p.game_id).label}</Link>
                    </td>
                    <td className="hide-sm">{p.book}</td>
                    <td className="num">{american(p.price)}</td>
                    <td className="num hide-sm">{pct(p.p_model, 1)}</td>
                    <td className="num hide-sm">{pct(p.p_market, 1)}</td>
                    <td className="num">{pct(p.p_fair, 1)}</td>
                    <td className={`num ${p.ev > 0 ? "pos" : "neg"}`}>{signedPct(p.ev)}</td>
                    <td className="num">
                      <AddPick pick={p} teams={teamPair(games, p.game_id)} />
                    </td>
                  </tr>
                  </HideIfStarted>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="note">
          Model is the simulator alone. Market uses paired prices with the vig removed. Blended combines them
          using retrospectively fitted weights that have not been validated at live decision times. EV is an
          estimate at the displayed price. Source quotes expire after 20 minutes; confirm current prices at the venue.
        </p>
      </section>
    </>
  );
}
