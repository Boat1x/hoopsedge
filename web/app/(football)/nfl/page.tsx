import { Suspense } from "react";
import NflBoard, { NflLoadingSkeleton } from "@/components/NflBoard";
import { NoGroup } from "@/components/NoGroup";
import { requireViewer } from "@/lib/data";
import { getNflSlate } from "@/lib/nfl/data";
import type { NflView } from "@/lib/nfl/types";
import PersonalPicks, { type PersonalPickGame } from "@/components/PersonalPicks";

export const metadata = { title: "NFL games & picks" };
export const maxDuration = 30;
async function Board({ date, view, gameId, viewerId }: { date?: string; view: NflView; gameId?: string; viewerId: string }) {
  const slate = await getNflSlate(date);
  const games: PersonalPickGame[] = slate.games.map(({ game, projection, markets }) => {
    const moneylines = (markets ?? []).filter(market => market.market === "h2h");
    const moneyline = moneylines.find(market => market.state === "fresh" && market.bookKey === "draftkings")
      ?? moneylines.find(market => market.state === "fresh") ?? moneylines[0];
    const home = moneyline?.sides.find(side => side.selection === "home"), away = moneyline?.sides.find(side => side.selection === "away");
    return { id: game.id, startTime: game.startsAt,
    status: game.status === "unavailable" ? "unknown" : game.status, home: game.home, away: game.away,
    homeScore: game.home.score ?? undefined, awayScore: game.away.score ?? undefined,
    summary: projection ? `Recent form: ${projection.awayForm.games} ${game.away.abbr} games · ${projection.homeForm.games} ${game.home.abbr} games` : undefined,
    quote: moneyline && home && away ? { book: moneyline.book, home: home.price, away: away.price, quotedAt: moneyline.quotedAt } : null,
    detailHref: `/nfl?date=${slate.date}&view=research&game=${game.id}` };
  });
  return <NflBoard slate={slate} view={view} gameId={gameId} picks={<PersonalPicks sport="NFL" viewerId={viewerId} games={games} scope={slate.weekStart} serverNow={Date.parse(slate.generatedAt)} />} />;
}
export default async function NflPage({ searchParams }: { searchParams: Promise<{ date?: string; view?: string; game?: string }> }) {
  const viewer = await requireViewer();
  if (!viewer.groups.length) return <NoGroup name={viewer.profile.display_name} />;
  const query = await searchParams;
  const view: NflView = ["picks", "research", "results"].includes(query.view ?? "") ? query.view as NflView : "board";
  return <Suspense key={`${query.date ?? "current"}-${view}`} fallback={<NflLoadingSkeleton />}><Board date={query.date} view={view} gameId={query.game} viewerId={viewer.userId} /></Suspense>;
}
