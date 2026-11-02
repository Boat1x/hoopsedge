import type { Leg } from "./legs";
import type { SimPack } from "./simpack";

/** Stable franchise names, never a roster: membership comes from this run's pack. */
export const NBA_TEAMS = [
  ["ATL", "Atlanta Hawks", "Hawks"], ["BOS", "Boston Celtics", "Celtics"],
  ["BKN", "Brooklyn Nets", "Nets", "BRK"], ["CHA", "Charlotte Hornets", "Hornets"],
  ["CHI", "Chicago Bulls", "Bulls"], ["CLE", "Cleveland Cavaliers", "Cavaliers", "Cavs"],
  ["DAL", "Dallas Mavericks", "Mavericks", "Mavs"], ["DEN", "Denver Nuggets", "Nuggets"],
  ["DET", "Detroit Pistons", "Pistons"], ["GSW", "Golden State Warriors", "Warriors", "GS"],
  ["HOU", "Houston Rockets", "Rockets"], ["IND", "Indiana Pacers", "Pacers"],
  ["LAC", "Los Angeles Clippers", "LA Clippers", "Clippers"], ["LAL", "Los Angeles Lakers", "LA Lakers", "Lakers"],
  ["MEM", "Memphis Grizzlies", "Grizzlies"], ["MIA", "Miami Heat", "Heat"],
  ["MIL", "Milwaukee Bucks", "Bucks"], ["MIN", "Minnesota Timberwolves", "Timberwolves", "Wolves"],
  ["NOP", "New Orleans Pelicans", "Pelicans", "NO"], ["NYK", "New York Knicks", "Knicks", "NY", "New York"],
  ["OKC", "Oklahoma City Thunder", "Thunder"], ["ORL", "Orlando Magic", "Magic"],
  ["PHI", "Philadelphia 76ers", "76ers", "Sixers"], ["PHX", "Phoenix Suns", "Suns", "PHO"],
  ["POR", "Portland Trail Blazers", "Trail Blazers", "Blazers"], ["SAC", "Sacramento Kings", "Kings"],
  ["SAS", "San Antonio Spurs", "Spurs", "SA"], ["TOR", "Toronto Raptors", "Raptors"],
  ["UTA", "Utah Jazz", "Jazz", "UTAH"], ["WAS", "Washington Wizards", "Wizards", "WSH"],
] as const;

const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export function resolveTeam(input: string): string | null {
  const n = normalize(input);
  return NBA_TEAMS.find((t) => t.some((a) => normalize(a) === n))?.[0] ?? null;
}
export function teamsInText(text: string): string[] {
  const n = ` ${normalize(text)} `;
  return NBA_TEAMS.filter((t) => t.some((a) => a.length <= 2
    ? new RegExp(`\\b${a}\\b`).test(text) : n.includes(` ${normalize(a)} `))).map((t) => t[0]);
}
export const teamName = (abbr: string) => NBA_TEAMS.find((t) => t[0] === abbr)?.[1] ?? abbr;
export const sameTeam = (a: string, b: string) => (resolveTeam(a) ?? a.toUpperCase()) === (resolveTeam(b) ?? b.toUpperCase());

/** Athlete ID and home/away affiliation are verified against this game's simulation. */
export function playerTeam(pack: SimPack | undefined, athleteId: string | null | undefined): string | null {
  const p = pack?.players.find((p) => p.id === athleteId);
  return !pack || !p ? null : p.team === 0 ? pack.home : p.team === 1 ? pack.away : null;
}
export function belongsToTeam(leg: Leg, pack: SimPack | undefined, team: string): boolean {
  if (leg.market !== "player") return false;
  const actual = playerTeam(pack, leg.athlete_id);
  return actual != null && sameTeam(actual, team);
}
