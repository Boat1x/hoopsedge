import Link from "next/link";
import { NoGroup } from "@/components/NoGroup";

import { getLeaderboard, getMyBets, requireViewer } from "@/lib/data";
import { american, money, pct, shortDay, signedMoney, signedPct } from "@/lib/format";
import type { Bet } from "@/lib/types";

export const metadata = { title: "NBA record" };

function resultText(b: Bet) {
  if (b.result == null) return <span className="result open">Pending</span>;
  if (b.result === 1) return <span className="result won">Won</span>;
  if (b.result === -1) return <span className="result lost">Lost</span>;
  return <span className="result">Push</span>;
}

export default async function BetsPage({ searchParams }: { searchParams: Promise<{ g?: string }> }) {
  const viewer = await requireViewer();
  if (!viewer.groups.length) return <NoGroup name={viewer.profile.display_name} />;
  const { g } = await searchParams;
  const group = viewer.groups.find((x) => x.id === g) ?? viewer.groups[0];
  const [bets, board] = await Promise.all([getMyBets(viewer.userId), getLeaderboard(group.id)]);

  const settled = bets.filter((b) => b.result != null);
  const w = settled.filter((b) => b.result === 1).length;
  const l = settled.filter((b) => b.result === -1).length;
  const p = settled.filter((b) => b.result === 0).length;
  const staked = settled.reduce((a, b) => a + b.stake, 0);
  const profit = settled.reduce((a, b) => a + (b.payout ?? 0) - b.stake, 0);
  const clvs = bets.map((b) => b.clv).filter((x): x is number => x != null);
  const avgClv = clvs.length ? clvs.reduce((a, b) => a + b, 0) / clvs.length : null;

  return (
    <>
      <div className="page-head">
        <h1>NBA record</h1><a href="/ufc?view=results" className="btn secondary">UFC prediction record</a>
        <p className="sub">Bets are checked against box scores the morning after each game. Tickets with unknown void or push rules remain pending for venue confirmation.</p>
      </div>

      <dl className="stats-row" aria-label="Your record">
        <div>
          <dt>Record</dt>
          <dd>
            {w}-{l}
            {p > 0 ? `-${p}` : ""}
          </dd>
        </div>
        <div>
          <dt>Profit</dt>
          <dd className={profit > 0 ? "win" : profit < 0 ? "loss" : undefined}>{signedMoney(profit)}</dd>
        </div>
        <div>
          <dt>ROI</dt>
          <dd>{staked > 0 ? signedPct(profit / staked) : "n/a"}</dd>
        </div>
        <div>
          <dt>Avg CLV</dt>
          <dd>{avgClv == null ? "n/a" : signedPct(avgClv)}</dd>
        </div>
      </dl>
      <p className="note" style={{ marginTop: 10 }}>
        CLV compares your logged price with a matching closing market when that comparison is available.
        It is a price-quality measure and does not establish future profitability.
      </p>

      <section className="section" aria-labelledby="lb-h">
        <div className="section-head">
          <h2 id="lb-h">{group.name}</h2>
          {viewer.groups.length > 1 && (
            <nav className="chip-row" aria-label="Choose a group">
              {viewer.groups.map((x) => (
                <Link key={x.id} className="chip" href={`/bets?g=${x.id}`} aria-current={x.id === group.id ? "true" : undefined}>
                  {x.name}
                </Link>
              ))}
            </nav>
          )}
        </div>
        {board.length === 0 ? (
          <p className="note">No one in this group has logged a bet yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Name</th>
                  <th className="num">Bets</th>
                  <th className="num hide-sm">Settled</th>
                  <th className="num hide-sm">Staked</th>
                  <th className="num">Profit</th>
                  <th className="num">ROI</th>
                  <th className="num">CLV</th>
                </tr>
              </thead>
              <tbody>
                {board.map((r) => (
                  <tr key={r.user_id}>
                    <td>
                      {r.display_name}
                      {r.user_id === viewer.userId && <span className="tag">you</span>}
                    </td>
                    <td className="num">{r.bets}</td>
                    <td className="num hide-sm">{r.settled}</td>
                    <td className="num hide-sm">{money(r.staked)}</td>
                    <td className={`num ${r.profit > 0 ? "win" : r.profit < 0 ? "loss" : ""}`}>{signedMoney(r.profit)}</td>
                    <td className="num">{r.roi == null ? "n/a" : signedPct(r.roi)}</td>
                    <td className="num">{r.avg_clv == null ? "n/a" : signedPct(r.avg_clv)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="section" aria-labelledby="mine-h">
        <div className="section-head">
          <h2 id="mine-h">Your bets</h2>
          <p>Record a bet you already placed from the slip’s Hypothetical evaluation mode.</p>
        </div>
        {bets.length === 0 ? (
          <div className="empty">
            <strong>No bets logged yet</strong>
            <p>
              Open an available game on the <Link href="/nba">board</Link> and build a slip. In Hypothetical evaluation, enter your book, price and stake, then choose Record a bet you already placed. This saves a record; it does not place a wager.
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Bet</th>
                  <th className="num">Price</th>
                  <th className="num hide-sm">Fair</th>
                  <th className="num">Stake</th>
                  <th className="num">Result</th>
                  <th className="num">Profit</th>
                  <th className="num hide-sm">CLV</th>
                </tr>
              </thead>
              <tbody>
                {bets.map((b) => (
                  <tr key={b.id}>
                    <td>{shortDay(b.slate_date)}</td>
                    <td>
                      {b.description}
                      {b.kind !== "straight" && <span className="tag">{b.kind === "sgp" ? "same game" : "parlay"}</span>}
                    </td>
                    <td className="num">{american(b.price)}</td>
                    <td className="num hide-sm">{b.p_fair == null ? "n/a" : pct(b.p_fair, 1)}</td>
                    <td className="num">{money(b.stake, true)}</td>
                    <td className="num">{resultText(b)}</td>
                    <td className="num">{b.result == null ? "" : signedMoney((b.payout ?? 0) - b.stake)}</td>
                    <td className="num hide-sm">{b.clv == null ? "" : signedPct(b.clv)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
