import Link from "next/link";
import { NoGroup } from "@/components/NoGroup";

import { Led } from "@/components/Led";

import { favoriteLine, favoriteWin, hasStarted, outsByGame } from "@/lib/board";
import { getGames, getLatestSlate, getPicks, requireViewer } from "@/lib/data";
import { line, pct, shortDay, slateDay, tipTime } from "@/lib/format";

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
  const [games, picks] = await Promise.all([getGames(slate.slate_date), getPicks(slate.slate_date)]);
  const nPicks = picks.filter((p) => p.is_pick).length;
  const outs = outsByGame(slate.injury_notes);
  const now = Date.now();

  return (
    <>
      <div className="page-head">
        <h1>{slateDay(slate.slate_date)}</h1>
        <div className="status-line">
          <span>{games.length} games</span>
          <span>Model run {tipTime(slate.run_at)} ET</span>
          {slate.data_through && <span>Box scores through {shortDay(slate.data_through)}</span>}
          <Link href="/picks">
            {nPicks === 0
              ? `No bets clear the ${pct(slate.min_edge)} edge floor`
              : `${nPicks} ${nPicks === 1 ? "bet clears" : "bets clear"} the ${pct(slate.min_edge)} edge floor`}
          </Link>
        </div>
      </div>

      <section className="board power-on" aria-label="Tonight's games">
        <div className="board-head" aria-hidden="true">
          <span>Tip (ET)</span>
          <span>Game</span>
          <span className="num">Spread</span>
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
              <span className="pair num c-spread">
                <Led>{favoriteLine(g, g.fair_home_spread)}</Led>
                <span className="book">book {favoriteLine(g, g.book_home_spread)}</span>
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
                <Led tone="white">{`${g.proj_away?.toFixed(0)}-${g.proj_home?.toFixed(0)}`}</Led>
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
