import { describe, expect, it } from "vitest";
import { NhlAgent } from "@/lib/nhl/agent";
import { createDemoNhlSlate } from "@/lib/nhl/demo";

const slate = createDemoNhlSlate(new Date("2026-11-03T14:00:00Z"));
const game = slate.games[0];
const agent = new NhlAgent(async () => slate);
describe("NHL snapshot agent", () => {
  it("retrieves matchup outputs and retains player context for follow-ups", async () => {
    const response = await agent.explainAnalysis("Analyze the Rangers game");
    expect(response.context.gameId).toBe(game.game.id);
    expect(response.reply).toContain("Demo data");
    expect(response.reply).toContain(game.projection!.expectedTotal.toFixed(2));
    const player = game.projection!.players.find(p => p.kind === "skater")!;
    const first = await agent.explainAnalysis(`Project ${player.name}`, response.context);
    expect(first.context.playerId).toBe(player.playerId);
    const next = await agent.explainAnalysis("What about over 2.5 shots?", first.context);
    expect(next.reply).toContain("over 2.5 shots on goal");
    expect(next.reply).toContain("Conditional on participation");
  });
  it("does not invent injuries, accuracy, other-slate players or unsupported answers", async () => {
    for (const question of ["Who is injured?", "Is the goalie confirmed?"]) {
      expect((await agent.explainAnalysis(question, { gameId: game.game.id })).reply).toContain("unavailable");
    }
    expect((await agent.explainAnalysis("What is your accuracy?", { gameId: game.game.id })).reply).toContain("unestablished");
    expect((await agent.explainAnalysis("What is your accuracy?", { gameId: game.game.id })).reply).toContain("real games replayed retrospectively");
    expect((await agent.explainAnalysis("How many shots for missing player?", { gameId: game.game.id })).reply).toContain("Name a player");
    expect((await agent.explainAnalysis("Tell me a joke", { gameId: game.game.id })).reply).toContain("not supported");
    expect((await agent.explainAnalysis("Compare Rangers and Bruins")).reply).toContain("multiple games");
  });
  it("withholds stale live forecasts after cutoff and never falls back to demo", async () => {
    const live = new NhlAgent(async () => ({ ...slate, source: "nhl" }), () => Date.parse(game.game.startTimeUTC));
    expect((await live.analyzeGame(game.game.id))!.projection).toBeNull();
    const response = await live.explainAnalysis("Analyze game", { gameId: game.game.id });
    expect(response.reply).toContain("closed");
    expect(response.reply).not.toContain("Demo");
  });
  it("answers performance explanations from the matching report only", async () => {
    const response = await agent.explainAnalysis("Explain model performance", { gameId: game.game.id });
    expect(response.reply).toContain("real games replayed retrospectively");
    const changed = structuredClone(slate);
    changed.games[0].projection!.modelVersion = "unvalidated-new-version";
    const other = new NhlAgent(async () => changed);
    expect((await other.explainAnalysis("Explain model performance", { gameId: game.game.id })).reply).toContain("No historical report is available for this model version");
  });
});
