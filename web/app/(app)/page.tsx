import Link from "next/link";
import { NoGroup } from "@/components/NoGroup";

import { AddPick } from "@/components/AddToSlip";
import { HideIfStarted } from "@/components/HideIfStarted";
import { Led } from "@/components/Led";

import { favoriteWin, hasStarted, openGameIds, outsByGame } from "@/lib/board";
import { getGames, getLatestSlate, getStraightPicks, requireViewer } from "@/lib/data";
import { ANALYSIS_STATUS, recommendationsEnabled } from "@/lib/analysis";
import { american, line, pct, shortDay, signedPct, slateDay, tipTime } from "@/lib/format";
import { legLabel, type Leg } from "@/lib/legs";

export const metadata = { title: "Board" };

export default async function BoardPage() {
  const viewer = await requireViewer();
  if (!viewer.groups.length) return <NoGroup name={viewer.profile.display_name} />;
  const slate = await getLatestSlate();
  if (!slate) {
    return (
      <div className="empty">
        <strong>No slate yet</strong>
        <p>The model publishes each morning around 10:45 ET and again before tip-off. Check back then.</p>
      </div>
    );
  }
  const [games, allPicks] = await Promise.all([getGames(slate.slate_date), getStraightPicks(slate.slate_date)]);
  const now = Date.now();
  const open = openGameIds(games, now);
  const picks = allPicks.filter((p) => open.has(p.game_id));
  const nPicks = picks.length;
  const outs = outsByGame(slate.injury_notes);

  return (
    <>
      <div className="page-head">
        <h1>{slateDay(slate.slate_date)}</h1>
        <div className="status-line">
          <span>{games.length} games</span>
          <span>Prices from {tipTime(slate.meta?.prices_at ?? slate.run_at)} ET</span>
          {slate.data_through && <span>Box scores through {shortDay(slate.data_through)}</span>}
          <Link href="/picks">
            {!recommendationsEnabled(slate) ? "Explore research candidates" : nPicks === 0
              ? open.size === 0 && games.length > 0
                ? "Every game is closed for pregame pricing"
                : "No qualifying bets"
              : `${nPicks} ${nPicks === 1 ? "bet clears" : "bets clear"} the ${pct(slate.min_edge)} edge floor`}
          </Link>
        </div>
      </div>

      {!recommendationsEnabled(slate) && <div className="analysis-banner"><strong>{ANALYSIS_STATUS}</strong><p>Compare exact sportsbook markets and explore candidate parlays. Estimates are unvalidated; no stakes or profitability claims. Expired quotes do not support EV calculations.</p><Link href="/picks">Browse research candidates →</Link></div>}

      {picks.length > 0 && (
        <section className="best-bets" aria-labelledby="best-h">
          <div className="best-head">
            <h2 id="best-h">Best bets tonight</h2>
            <Link href="/picks">All picks</Link>
          </div>
          <ul>
            {picks.slice(0, 5).map((p) => {
              const g = games.find((x) => x.game_id === p.game_id);
              const teams = { home: g?.home_abbr ?? "Home", away: g?.away_abbr ?? "Away" };
              return (
                <HideIfStarted key={p.id} gameId={p.game_id}>
                  <li>
                    <span className="what">
                      {legLabel(p as unknown as Leg, teams)}
                      <span className="hint">
                        {" "}
                        {teams.away} at {teams.home}, {p.book} {american(p.price)}
                      </span>
                    </span>
                    <span className="pos">{signedPct(p.ev)}</span>
                    <AddPick pick={p} teams={teams} />
                  </li>
                </HideIfStarted>
              );
            })}
          </ul>
        </section>
      )}

      <section className="board power-on" aria-label="Tonight's games">
        <div className="board-head" aria-hidden="true">
          <span>Tip (ET)</span>
          <span>Game</span>
          <span className="num">Total</span>
          <span className="num">Win</span>
          <span className="num">Projected</span>
        </div>
        {games.map((g, i) => {
          const fav = favoriteWin(g);
          const out = outs.get(g.game_id) ?? [];
          const started = hasStarted(g, now);
          return (
            <Link
              key={g.game_id}
              href={`/game/${g.game_id}?d=${g.slate_date}`}
              className={`board-row${started ? " started" : ""}`}
              style={{ ["--i" as string]: i }}
            >
              <span className="tip">{started ? "Started" : tipTime(g.start_utc)}</span>
              <span className="teams">
                <Led tone="white">{g.away_abbr}</Led>
                <span className="at">at</span>
                <Led tone="white">{g.home_abbr}</Led>
              </span>
              <span className="pair num c-total">
                <Led>{line(g.proj_total)}</Led>
                <span className="book">book {line(g.book_total)}</span>
              </span>
              <span className="pair num c-win">
                {fav ? <Led>{pct(fav.p)}</Led> : <Led tone="dim">n/a</Led>}
                <span className="book">{fav?.team}</span>
              </span>
              <span className="pair num c-proj">
                <Led tone="white">{`${g.proj_away?.toFixed(0) ?? "—"}-${g.proj_home?.toFixed(0) ?? "—"}`}</Led>
                <span className="book">
                  OT {pct(g.p_ot)}
                </span>
              </span>
              {out.length > 0 && (
                <span className="outs">Out: {out.map((o) => o.name).join(", ")}</span>
              )}
            </Link>
          );
        })}
      </section>

      <p className="note" style={{ marginTop: 14 }}>
        Amber is the model&rsquo;s own number before it&rsquo;s blended with the market; the line under it is the
        book&rsquo;s. Tap a game for player lines and to price a same-game parlay.
      </p>
    </>
  );
}
