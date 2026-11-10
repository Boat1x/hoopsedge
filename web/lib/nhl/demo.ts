import { buildPredictiveNhlProjection, NHL_PREDICTIVE_VERSION } from "./model";
import type { NhlGame, NhlHistoryGame, NhlRosterPlayer, NhlSlate, NhlTeam } from "./types";

/** Synthetic local-only fixtures. No player name or number is a live forecast. */
export function createDemoNhlSlate(now = new Date()): NhlSlate {
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const asOf = `${date}T14:00:00Z`;
  const teams: NhlTeam[] = [
    { id: "demo-nyr", abbrev: "NYR", name: "New York Rangers" },
    { id: "demo-njd", abbrev: "NJD", name: "New Jersey Devils" },
    { id: "demo-bos", abbrev: "BOS", name: "Boston Bruins" },
    { id: "demo-tor", abbrev: "TOR", name: "Toronto Maple Leafs" },
  ];
  const games: NhlGame[] = [0, 2].map((index) => ({
    id: `demo-nhl-${index}`, gameDate: date, startTimeUTC: `${date}T23:00:00Z`,
    home: teams[index], away: teams[index + 1], gameType: 2, state: "FUT",
  }));
  const names = ["Sample center", "Sample winger", "Sample forward", "Sample defender"];
  const roster: NhlRosterPlayer[] = teams.flatMap((team) => [
    ...names.map((name, i) => ({ id: `${team.id}-p${i}`, teamId: team.id, name: `${team.abbrev} ${name}`, position: i === 3 ? "D" : i === 0 ? "C" : "L" })),
    ...[1, 2].map((i) => ({ id: `${team.id}-g${i}`, teamId: team.id, name: `${team.abbrev} Sample goalie ${i}`, position: "G" })),
  ]);
  const history: NhlHistoryGame[] = [];
  for (let days = 1; days <= 8; days++) {
    const previousDate = new Date(Date.parse(`${date}T12:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
    for (let pair = 0; pair < 2; pair++) {
      const home = teams[pair * 2], away = teams[pair * 2 + 1];
      const homeGoals = 2 + (days + pair) % 3, awayGoals = 1 + days % 3;
      history.push({
        id: `demo-history-${pair}-${days}`, gameDate: previousDate, startTimeUTC: `${previousDate}T23:00:00Z`,
        homeTeamId: home.id, awayTeamId: away.id, homeRegulationGoals: homeGoals, awayRegulationGoals: awayGoals,
        homeShots: 29 + days % 6, awayShots: 26 + (days + pair) % 8,
        skaters: [home, away].flatMap((team, side) => names.map((_, i) => ({
          playerId: `${team.id}-p${i}`, teamId: team.id, name: `${team.abbrev} ${names[i]}`, position: i === 3 ? "D" : "C",
          shots: 2 + (days + i + side) % 4, goals: (days + i) % 4 === 0 ? 1 : 0,
          assists: (days + i + side) % 3 === 0 ? 1 : 0, toiMinutes: 17 + i + days % 3,
        }))),
        goalies: [home, away].map((team, side) => {
          const against = side === 0 ? 26 + (days + pair) % 8 : 29 + days % 6;
          return { playerId: `${team.id}-g${days % 3 === 0 ? 2 : 1}`, teamId: team.id, name: `${team.abbrev} Sample goalie ${days % 3 === 0 ? 2 : 1}`,
            saves: against - (side === 0 ? awayGoals : homeGoals), shotsAgainst: against, toiMinutes: 60, starter: true };
        }),
      });
    }
  }
  return {
    sport: "NHL", date, generatedAt: asOf, source: "demo", status: "ready", modelVersion: NHL_PREDICTIVE_VERSION, sources: [], warnings: [],
    games: games.map((game) => ({ game, projection: buildPredictiveNhlProjection({ game, history, roster: roster.filter((p) => [game.home.id, game.away.id].includes(p.teamId)), asOf }), warnings: [] })),
  };
}
