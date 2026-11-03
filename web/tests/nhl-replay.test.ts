import { describe, expect, it } from "vitest";
import { replayInputs, runNhlReplay, type NhlReplayGame } from "@/lib/nhl/replay";
const team = (id: string) => ({ id, abbrev: id, name: id });
function fixture(): NhlReplayGame[] {
  return Array.from({ length: 12 }, (_, i) => {
    const date = `2026-10-${String(i + 1).padStart(2, '0')}`;
    const game = { id: String(i + 1), gameDate: date, startTimeUTC: `${date}T23:00:00Z`, home: team('A'), away: team('B'), gameType: 2 as const, state: 'FUT' };
    return { game, history: { id: game.id, gameDate: date, startTimeUTC: game.startTimeUTC, homeTeamId: 'A', awayTeamId: 'B', homeRegulationGoals: 3, awayRegulationGoals: 2, homeShots: 30, awayShots: 25,
      skaters: [{ playerId: 'p1', teamId: 'A', name: 'Prior player', position: 'C', shots: 3, goals: 1, assists: 0, toiMinutes: 20 }],
      goalies: [{ playerId: 'g1', teamId: 'B', name: 'Prior goalie', saves: 27, shotsAgainst: 30, toiMinutes: 60, starter: true }] },
      homeFinal: 3, awayFinal: 2, sourceSha256: 'a'.repeat(64) };
  });
}
describe('retrospective chronological replay', () => {
  it('uses a three-game warmup and no target/future participants or results', () => {
    const games = fixture(), result = runNhlReplay(games, '20262027');
    expect(result.gamesEvaluated).toBe(9); expect(result.skippedWarmup).toBe(3);
    for (const row of result.rows) expect(row.inputGames.every(id => Number(id) < Number(row.gameId))).toBe(true);
    const modified = structuredClone(games);
    modified[11].history.skaters.push({ ...modified[11].history.skaters[0], playerId: 'new-player', goals: 2 });
    modified[11].homeFinal = 4;
    expect(runNhlReplay(modified, '20262027').rows.map(r => r.homeWin)).toEqual(result.rows.map(r => r.homeWin));
    expect(replayInputs(games[11].game, modified.map(g => g.history)).roster.some(p => p.id === 'new-player')).toBe(false);
    expect(result.coverage.coveredStarters).toBe(9); expect(result.mode).toBe('retrospective_reconstruction');
    expect(result.promotion).toBe('not_promoted');
  });
  it('does not use same-day games and caps history at eight per team', () => {
    const games = fixture(), input = replayInputs(games[11].game, games.map(g => g.history));
    expect(input.history).toHaveLength(8); expect(input.history.some(g => g.id === '12')).toBe(false);
  });
  it('keeps deterministic metrics/bootstrap and rejects duplicate game IDs', () => {
    expect(runNhlReplay(fixture(), '20262027')).toEqual(runNhlReplay(fixture().reverse(), '20262027'));
    expect(() => runNhlReplay([...fixture(), fixture()[0]], '20262027')).toThrow();
  });
});
