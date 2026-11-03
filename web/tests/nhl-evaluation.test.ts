import { describe, expect, it } from "vitest";
import { countCrps, evaluateNhlSnapshots, type NhlEvaluationRecord } from "@/lib/nhl/evaluation";

function record(): NhlEvaluationRecord {
  const forecast = { homeWin: .75, regulation: [.5, .3, .2] as [number, number, number], totalPmf: [0, 0, .5, .5],
    players: [{ playerId: "g1", stat: "saves" as const, pmf: [0, .5, .5] }] };
  return { gameId: "synthetic-game", startTime: "2026-11-03T23:00:00Z", predictedAt: "2026-11-03T14:00:00Z",
    archivedAt: "2026-11-03T14:00:01Z", inputsObservedThrough: "2026-11-03T13:00:00Z", trainingThrough: "2026-11-02T12:00:00Z", outcomeObservedAt: "2026-11-04T03:00:00Z",
    modelVersion: "candidate", baselineVersion: "baseline", inputSha256: "a".repeat(64), source: "synthetic",
    prediction: forecast, baseline: { ...forecast, homeWin: .5 }, outcome: { homeWon: true, regulation: "home", finalTotal: 3, players: [{ playerId: "g1", stat: "saves", value: 2 }] } };
}
describe("NHL chronological archive evaluation", () => {
  it("scores known probabilities, paired player distributions and empty calibration bins", () => {
    const report = evaluateNhlSnapshots([record()]);
    expect(report.candidate.winLogLoss).toBeCloseTo(-Math.log(.75));
    expect(report.candidate.winBrier).toBe(.0625);
    expect(report.candidate.totalCrps).toBe(.25);
    expect(report.candidate.playerMetrics.saves.crps).toBe(.25);
    expect(report.candidate.calibration[0].observedRate).toBeNull();
    expect(report.pairedWinLogLossDifference).toBeLessThan(0);
    expect(report.promotion).toBe("not_evaluated");
  });
  it("rejects future information, post-start archives, duplicate games and mixed provenance", () => {
    for (const field of ["trainingThrough", "inputsObservedThrough", "archivedAt", "predictedAt"] as const) {
      expect(() => evaluateNhlSnapshots([{ ...record(), [field]: "2026-11-04T00:00:00Z" }])).toThrow();
    }
    expect(() => evaluateNhlSnapshots([record(), record()])).toThrow();
    expect(() => evaluateNhlSnapshots([record(), { ...record(), gameId: "second", source: "real" }])).toThrow();
    expect(() => evaluateNhlSnapshots([{ ...record(), inputSha256: "missing" }])).toThrow();
  });
  it("treats missing player observations as missing, never as zero", () => {
    const row = record(); row.baseline = { ...row.baseline, players: [] };
    const report = evaluateNhlSnapshots([row]);
    expect(report.candidate.playerMetrics).toEqual({});
    expect(report.candidate.missingPlayerPairs).toBe(1);
  });
  it("scores observations outside the numerical support and rejects invalid PMFs", () => {
    expect(countCrps([1], 3)).toBe(3);
    expect(() => countCrps([.2, .2], 2)).toThrow();
  });
});
