import Link from "next/link";
import { NoGroup } from "@/components/NoGroup";
import { notFound } from "next/navigation";

import { Led } from "@/components/Led";
import Workbench from "@/components/Workbench";
import { favoriteLine, flaggedByGame, outsByGame } from "@/lib/board";
import { getGame, getLatestSlate, getPicks, getProjections, getSlate, requireViewer } from "@/lib/data";
import { american, line, pct, tipTime } from "@/lib/format";
import { legFromPick } from "@/lib/slip";

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ d?: string }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const date = sp.d && /^\d{4}-\d{2}-\d{2}$/.test(sp.d) ? sp.d : (await getLatestSlate())?.slate_date;
  const g = date ? await getGame(date, id) : null;
  return { title: g ? `${g.away_abbr} at ${g.home_abbr}` : "Game" };
}

export default async function GamePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ d?: string; add?: string }>;
}) {
  const viewer = await requireViewer();
  if (!viewer.groups.length) return <NoGroup name={viewer.profile.display_name} />;
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const latest = await getLatestSlate();
  const date = sp.d && /^\d{4}-\d{2}-\d{2}$/.test(sp.d) ? sp.d : latest?.slate_date;
  if (!date) notFound();
  const [slate, game] = await Promise.all([getSlate(date), getGame(date, id)]);
  if (!game || !slate) notFound();
  const [projections, allPicks] = await Promise.all([getProjections(date, id), getPicks(date)]);
  const picks = allPicks.filter((p) => p.game_id === id);
  const addId = Number(sp.add);
  const initial = Number.isInteger(addId) ? picks.filter((p) => p.id === addId).map(legFromPick) : [];
  const outs = outsByGame(slate.injury_notes).get(id) ?? [];
  const flagged = flaggedByGame(slate.injury_notes).get(id) ?? [];
  const homeWin = game.p_home_win ?? null;

  return (
    <div className="game-page">
      <Link href="/" className="back">
        Board
      </Link>

      <section className="board score-panel" aria-label={`${game.away_name ?? game.away_abbr} at ${game.home_name ?? game.home_abbr}`}>
        <div className="score-line">
          <div className="score-side">
            <Led tone="white" className="abbr">{game.away_abbr}</Led>
            <Led className="pts">{game.proj_away?.toFixed(1) ?? "n/a"}</Led>
            <span className="name">{game.away_name}</span>
          </div>
          <div className="score-mid">
            {tipTime(game.start_utc)} ET
            <br />
            projected
          </div>
          <div className="score-side home">
            <Led tone="white" className="abbr">{game.home_abbr}</Led>
            <Led className="pts">{game.proj_home?.toFixed(1) ?? "n/a"}</Led>
            <span className="name">{game.home_name}</span>
          </div>
        </div>
        <div className="score-facts">
          <div className="fact">
            <span className="k">Model spread</span>
            <Led className="v">{favoriteLine(game, game.fair_home_spread)}</Led>
          </div>
          <div className="fact">
            <span className="k">{game.book ?? "Book"} spread</span>
            <Led tone="white" className="v">{favoriteLine(game, game.book_home_spread)}</Led>
          </div>
          <div className="fact">
            <span className="k">Model total</span>
            <Led className="v">{line(game.proj_total)}</Led>
          </div>
          <div className="fact">
            <span className="k">{game.book ?? "Book"} total</span>
            <Led tone="white" className="v">{line(game.book_total)}</Led>
          </div>
          <div className="fact">
            <span className="k">Win chance</span>
            <Led className="v">{homeWin == null ? "n/a" : `${game.home_abbr} ${pct(homeWin)}`}</Led>
          </div>
          {(game.book_home_ml != null || game.book_away_ml != null) && (
            <div className="fact">
              <span className="k">Moneyline</span>
              <Led tone="white" className="v">
                {`${game.away_abbr} ${american(game.book_away_ml)} ${game.home_abbr} ${american(game.book_home_ml)}`}
              </Led>
            </div>
          )}
          <div className="fact">
            <span className="k">Overtime</span>
            <Led className="v">{pct(game.p_ot)}</Led>
          </div>
        </div>
      </section>

      {(outs.length > 0 || flagged.length > 0) && (
        <p className="note" style={{ marginTop: 12 }}>
          {outs.length > 0 && <>Left out of the simulation: {outs.map((o) => `${o.name} (${o.status.toLowerCase()})`).join(", ")}. </>}
          {flagged.length > 0 && <>Included but uncertain: {flagged.map((o) => `${o.name} (${o.status.toLowerCase()})`).join(", ")}.</>}
        </p>
      )}

      <Workbench
        date={date}
        game={{
          game_id: game.game_id,
          home_abbr: game.home_abbr,
          away_abbr: game.away_abbr,
          book: game.book,
          book_home_spread: game.book_home_spread,
          book_total: game.book_total,
          proj_home: game.proj_home,
          proj_away: game.proj_away,
        }}
        projections={projections}
        picks={picks}
        weights={slate.blend_weights ?? {}}
        minEdge={slate.min_edge}
        bankroll={viewer.profile.bankroll}
        kellyMult={viewer.profile.kelly_mult}
        groups={viewer.groups.map((g) => ({ id: g.id, name: g.name }))}
        initial={initial}
      />
    </div>
  );
}
