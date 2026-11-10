import { describe, expect, it } from 'vitest';
import { predictiveCountPmf, poissonPmf, evaluateNhlLine, buildPredictiveNhlProjection, buildNhlProjection } from '@/lib/nhl/model';
import parity from './fixtures/nhl-predictive-parity.json';
import { createDemoNhlSlate } from '@/lib/nhl/demo';
import { calculateNhlScenario } from '@/lib/nhl/scenarios';

describe('NHL predictive count distribution', () => {
  it.each(parity)('matches independent SciPy probabilities at mean $mean', row => {
    const p = predictiveCountPmf(row.mean, row.dispersion);
    for (const [k, probability] of row.points) expect(p[k]).toBeCloseTo(probability, 10);
    const mean = p.reduce((n, v, k) => n + v * k, 0);
    const variance = p.reduce((n, v, k) => n + v * (k - mean) ** 2, 0);
    expect(mean).toBeCloseTo(row.mean, 6);
    expect(variance).toBeCloseTo(row.mean + row.dispersion * row.mean ** 2, 3);
    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
  });
  it('preserves the Poisson limit, zero outcomes and exact integer pushes', () => {
    expect(predictiveCountPmf(3, 0)).toEqual(poissonPmf(3));
    expect(predictiveCountPmf(0, .1)).toEqual([1]);
    const p = predictiveCountPmf(27, .0575), over = evaluateNhlLine(p, 25, 'over'), under = evaluateNhlLine(p, 25, 'under');
    expect(over.push).toBeCloseTo(p[25], 12);
    expect(over.win + under.win + over.push).toBeCloseTo(1, 12);
  });
  it.each([[NaN, .1], [3, -1], [3, Infinity], [-1, .1]])('rejects invalid parameters', (mean, alpha) => {
    expect(() => predictiveCountPmf(mean, alpha)).toThrow(RangeError);
  });
  it('does not backcast fitted parameters into training dates', () => {
    const game = { id: 'past', gameDate: '2025-12-10', startTimeUTC: '2025-12-10T23:00:00Z', home: {id:'1',abbrev:'A',name:'A'}, away:{id:'2',abbrev:'B',name:'B'}, gameType:2 as const, state:'FUT' };
    const input = {game,asOf:'2025-12-10T14:00:00Z',history:[],roster:[]};
    expect(buildPredictiveNhlProjection(input)).toEqual(buildNhlProjection(input));
  });
  it('preserves fitted variability in ice-time scenarios', () => {
    const row = createDemoNhlSlate().games[0], p = row.projection!;
    const player = p.players.find(p => p.kind === 'skater')!;
    const scenario = calculateNhlScenario(row.game, p, { minutes: {[player.playerId]: player.expectedToiMinutes} });
    expect(scenario.players.find(p => p.playerId === player.playerId)?.markets).toEqual(player.markets);
  });
});
