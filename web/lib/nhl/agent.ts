import { evaluateNhlLine } from "./model";
import type { NhlGameAnalysis, NhlPlayerProjection, NhlSlate } from "./types";
import predictiveEvidence from "./predictive-validation.json";
import historicalEvidence from "./validation-summary.json";

export interface NhlAgentContext { gameId?: string; playerId?: string }
export interface NhlAgentReply {
  analysis?: import("../analysis/types").GroundedAnalysis;
  reply: string;
  context: NhlAgentContext;
  modelVersion: string;
  asOf: string;
  source: NhlSlate["source"];
}

/** An NHL-only facade over verified snapshots. No model fitting or LLM-generated numbers. */
export class NhlAgent {
  readonly sport = "NHL";
  constructor(private readonly load: () => Promise<NhlSlate>, private readonly now = () => Date.now()) {}
  async getGames(date?: string) {
    const slate = await this.load();
    return !date || date === slate.date ? slate.games : [];
  }
  async analyzeGame(gameId: string): Promise<NhlGameAnalysis | null> {
    const slate = await this.load();
    return this.available(slate.games.find(g => g.game.id === gameId), slate);
  }
  async analyzePlayer(gameId: string, playerId: string): Promise<NhlPlayerProjection | null> {
    return (await this.analyzeGame(gameId))?.projection?.players.find(p => p.playerId === playerId) ?? null;
  }
  private available(row: NhlGameAnalysis | undefined, slate: NhlSlate): NhlGameAnalysis | null {
    if (!row) return null;
    const now = slate.source === "demo" ? Date.parse(slate.generatedAt) : this.now();
    if (!["FUT", "PRE", "SCHEDULED"].includes(row.game.state) || !Number.isFinite(Date.parse(row.game.startTimeUTC))
      || now >= Date.parse(row.game.startTimeUTC) - 120_000) {
      return { ...row, projection: null, unavailableReason: "Pregame analysis is closed. Live forecasts are unavailable." };
    }
    return row;
  }
  async explainAnalysis(question: string, context: NhlAgentContext = {}): Promise<NhlAgentReply> {
    const slate = await this.load();
    const q = question.trim().toLowerCase();
    const reply = (text: string, next = context): NhlAgentReply => ({ reply: `${slate.source === "demo" ? "Demo data — synthetic inputs. " : ""}${text}`,
      context: next, modelVersion: slate.modelVersion, asOf: slate.generatedAt, source: slate.source });
    // Team abbreviations match whole tokens, avoiding accidental substring matches.
    const mentions = slate.games.filter(({ game }) => [game.home, game.away].some(t =>
      [t.abbrev, t.name, t.name.split(" ").at(-1)!].some(name => q.split(/[^a-z0-9]+/).join(" ").includes(name.toLowerCase())
        && (name.length > 3 || q.split(/[^a-z0-9]+/).includes(name.toLowerCase())))));
    const namedPlayers = slate.games.flatMap(g => (g.projection?.players ?? []).filter(p => q.includes(p.name.toLowerCase())).map(p => ({ gameId: g.game.id, playerId: p.playerId })));
    const gameIds = [...new Set([...mentions.map(g => g.game.id), ...namedPlayers.map(p => p.gameId)])];
    if (gameIds.length > 1) return reply("That matches multiple games. Choose one matchup before asking for its projections.", {});
    const gameId = gameIds[0] ?? context.gameId;
    const row = this.available(slate.games.find(g => g.game.id === gameId), slate);
    if (!row) return reply(slate.games.length ? "Choose an NHL matchup or name a team on the current slate." : "The NHL schedule or model inputs are unavailable. No forecast can be supplied.", {});
    if (!row.projection) return reply(row.unavailableReason ?? "This game's projection is unavailable.", { gameId });
    const p = row.projection, game = row.game;
    const named = namedPlayers.filter(n => n.gameId === gameId);
    if (named.length > 1) return reply("Choose one player to inspect their projection.", { gameId });
    const playerId = named[0]?.playerId ?? (context.gameId === gameId ? context.playerId : undefined);
    const next = { gameId, playerId };
    const player = p.players.find(player => player.playerId === playerId);
    const prefix = `${game.away.abbrev} at ${game.home.abbrev}. ${p.modelVersion}, as of ${p.asOf}. Uncalibrated model estimates. `;
    if (/injur|confirmed|lineup|power.?play|penalty.?kill|travel|rest\b|xg\b/.test(q)) {
      return reply(prefix + "Verified injuries, starters, lineup roles, special teams, rest effects and shot-quality xG are unavailable in this model. A recent appearance does not confirm participation.", next);
    }
    if (/accuracy|calibrat|performance|backtest/.test(q) && predictiveEvidence.modelVersion === p.modelVersion) return reply(prefix + predictiveEvidence.reports.map(r=>`${r.games} real games replayed retrospectively (${r.from} through ${r.through}); starting-goalie saves CRPS ${r.players.saves.candidate.crps.toFixed(3)} versus prior ${r.players.saves.baseline.crps.toFixed(3)}. Central 80% save ranges covered ${(r.players.saves.candidate.coverage80*100).toFixed(1)}% of starts.`).join(" ") + " Player dispersion was fitted on earlier dates. Team scoring means were retained. Prospective calibration and profitability remain unestablished.",next);
    if (/accuracy|calibrat|performance|backtest/.test(q) && historicalEvidence.modelVersion !== p.modelVersion) return reply(prefix + "No historical report is available for this model version.", next);
    if (/why|factor|explain|favor/.test(q) && !/accuracy|calibrat|performance|backtest/.test(q)) return reply(prefix + `Team scoring combines shrunk goals scored and opponent goals conceded, with ${p.assumptions.teamPriorGames} prior-equivalent games at ${p.assumptions.teamGoalsPrior} goals. Home multiplier: ${p.assumptions.homeAdvantage}. The tie-break winner share follows regulation scoring-rate share. These are disclosed assumptions, not validated causal effects.`, next);
    if (/accuracy|calibrat|performance|backtest/.test(q)) return reply(prefix + historicalEvidence.reports.map(r => `${r.season}: ${r.games} real games replayed retrospectively; win log loss ${r.winLogLoss?.toFixed(4)} versus ${r.benchmarkLogLoss.toFixed(4)} benchmark; Brier ${r.winBrier?.toFixed(4)}; total-goal MAE ${r.totalMae?.toFixed(2)}.`).join(" ") + " These are retrospective reconstructions, not archived pregame forecasts. Prospective calibration remains unestablished; no model was promoted.", next);
    if (player) {
      const stat = /save/.test(q) ? "saves" : /shot/.test(q) ? "shots_on_goal" : /assist/.test(q) ? "assists" : /point/.test(q) ? "points" : /goal/.test(q) ? "goals" : undefined;
      const market = player.markets.find(m => m.stat === stat);
      const threshold = q.match(/\b(over|under)\s+(\d+(?:\.\d+)?)\b/);
      if (threshold && market && Number(threshold[2]) <= 100) {
        const probabilities = evaluateNhlLine(market.pmf, Number(threshold[2]), threshold[1] as "over" | "under");
        return reply(prefix + `${player.name}: ${threshold[1]} ${threshold[2]} ${market.stat.replaceAll("_", " ")}: ${(probabilities.win * 100).toFixed(1)}%; push ${(probabilities.push * 100).toFixed(1)}%. ${player.kind === "goalie" ? "Conditional on starting for 60 minutes; starter unconfirmed." : "Conditional on participation."}`, next);
      }
      if (stat && !market) return reply(prefix + `That statistic is unavailable for ${player.name}.`, next);
      return reply(prefix + `${player.name}: ${player.markets.map(m => `${m.stat.replaceAll("_", " ")} ${m.mean.toFixed(2)}`).join(", ")}; expected ice time ${player.expectedToiMinutes.toFixed(1)} minutes. ${player.sampleGames} prior appearances. Participation unconfirmed; goalie estimates assume starting.`, next);
    }
    if (/player|shots?|saves?|assists?|ice time/.test(q)) return reply(prefix + "Name a player from this matchup to retrieve their structured projection.", next);
    if (!/analy|matchup|project|total|score|win|chance|probabilit|game|compare/.test(q)) return reply(prefix + "I can explain matchup forecasts, model factors, player projections, and over/under thresholds. This question is not supported by the available model outputs.", next);
    return reply(prefix + `Expected final goals: ${game.away.abbrev} ${p.awayExpectedFinalGoals.toFixed(2)}, ${game.home.abbrev} ${p.homeExpectedFinalGoals.toFixed(2)}. Full-game win probability: ${game.home.abbrev} ${(p.moneyline.homeWin * 100).toFixed(1)}%, ${game.away.abbrev} ${(p.moneyline.awayWin * 100).toFixed(1)}%. Regulation tie ${(p.regulation.draw * 100).toFixed(1)}%. Expected final total ${p.expectedTotal.toFixed(2)}. Full-game outcomes include the deciding OT/SO goal.`, next);
  }
}
