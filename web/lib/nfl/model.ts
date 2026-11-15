import { nflPregame } from "./dates";
import type { NflAnalysis, NflForm, NflGame } from "./types";

export const NFL_MODEL_VERSION = "nfl-scoring-form-v1";
export function teamForm(teamId: string, history: NflGame[], before: number, season: number): NflForm {
  const recent = [...new Map(history.filter(game => game.status === "final" && game.seasonType === 2 && game.season === season
    && Date.parse(game.startsAt) < before && [game.home.id, game.away.id].includes(teamId)
    && game.home.score !== null && game.away.score !== null).map(game => [game.id, game])).values()]
    .sort((a, b) => b.startsAt.localeCompare(a.startsAt)).slice(0, 8);
  let wins = 0, losses = 0, ties = 0, scored = 0, allowed = 0;
  for (const game of recent) {
    const points = game.home.id === teamId ? game.home.score! : game.away.score!;
    const against = game.home.id === teamId ? game.away.score! : game.home.score!;
    scored += points; allowed += against;
    if (points > against) wins++; else if (points < against) losses++; else ties++;
  }
  return { games: recent.length, wins, losses, ties, scored: recent.length ? scored / recent.length : 0,
    allowed: recent.length ? allowed / recent.length : 0, recent };
}

export function analyzeNflGame(game: NflGame, history: NflGame[], now: number): NflAnalysis {
  // Current results are never allowed to explain an earlier fixture. Historical
  // screens show actual form but never recreate a supposedly saved prediction.
  const before = Math.min(now, Date.parse(game.startsAt));
  const homeForm = teamForm(game.home.id, history, before, game.season);
  const awayForm = teamForm(game.away.id, history, before, game.season);
  const base = { game, homeForm, awayForm, projection: null };
  if (!nflPregame(game, now)) return { ...base, reason: game.status === "final" ? "Final result. No pregame forecast was saved for this matchup."
    : game.status === "live" ? "In progress. Pregame estimates are closed." : "Pregame estimates are closed or kickoff is unconfirmed." };
  if (![2, 3].includes(game.seasonType)) return { ...base, reason: "Preseason games are not included in the scoring baseline." };
  if (homeForm.games < 3 || awayForm.games < 3) return { ...base, reason: "At least three completed regular-season games per team are needed for a scoring estimate." };
  const homePoints = (homeForm.scored + awayForm.allowed) / 2;
  const awayPoints = (awayForm.scored + homeForm.allowed) / 2;
  return { game, homeForm, awayForm, reason: null, projection: { homePoints, awayPoints, total: homePoints + awayPoints, homeForm, awayForm } };
}
