/** NHL records use league IDs, ISO timestamps and the NHL's Eastern game date. */
export interface NhlTeam { id: string; abbrev: string; name: string }

export interface NhlGame {
  id: string;
  gameDate: string;
  startTimeUTC: string;
  home: NhlTeam;
  away: NhlTeam;
  gameType: 2 | 3;
  state: string;
  /** Actual provider scoreboard, never the model's expected score. */
  score?: { home: number; away: number };
}

export interface NhlSkaterGame {
  playerId: string; teamId: string; name: string; position: string;
  /** Official regulation + overtime player stats; shootouts are excluded. */
  shots: number; goals: number; assists: number; toiMinutes: number;
}

export interface NhlGoalieGame {
  playerId: string; teamId: string; name: string;
  /** Saves and shots against exclude shootout attempts and empty-net goals. */
  saves: number; shotsAgainst: number; toiMinutes: number; starter: boolean;
}

export interface NhlHistoryGame {
  id: string;
  gameDate: string;
  startTimeUTC: string;
  /** Optional actual completion timestamp, never an estimated completion time. */
  completedAt?: string;
  homeTeamId: string; awayTeamId: string;
  /** Goals at the end of regulation, excluding OT and the shootout marker. */
  homeRegulationGoals: number; awayRegulationGoals: number;
  /** Official game shots on goal (regulation + OT, excluding shootout). */
  homeShots: number; awayShots: number;
  skaters: NhlSkaterGame[];
  goalies: NhlGoalieGame[];
  qualityWarnings?: string[];
}

export interface NhlRosterPlayer {
  id: string; teamId: string; name: string; position: string;
}

export type NhlStat = "shots_on_goal" | "goals" | "assists" | "points" | "saves";
export interface NhlMarketProjection {
  stat: NhlStat;
  mean: number;
  /** Index = integer outcome. Numerical omitted count-distribution tail is below 1e-12. */
  pmf: number[];
}

export interface NhlPlayerProjection {
  playerId: string; teamId: string; name: string; position: string;
  kind: "skater" | "goalie";
  sampleGames: number;
  lowSample: boolean;
  expectedToiMinutes: number;
  conditionalOnStarting: boolean;
  /** A recent start never establishes a future confirmed starter. */
  starterStatus: "unconfirmed";
  markets: NhlMarketProjection[];
  goalie?: { saveProbability: number; expectedShotsAgainst: number; expectedGoalsAgainst: number };
}

export interface NhlModelOptions {
  teamPriorGames?: number;
  teamGoalsPrior?: number;
  teamShotsPrior?: number;
  /** Explicit multiplicative assumption; 1 means no home-ice adjustment. */
  homeAdvantage?: number;
  playerPriorMinutes?: number;
  goaliePriorShots?: number;
  goalieSaveProbabilityPrior?: number;
  maxTeamGames?: number;
  maxPlayerGames?: number;
  lowSampleGames?: number;
}

export interface NhlProjection {
  modelVersion: string;
  asOf: string;
  status: "baseline" | "research";
  /** Regulation scoring means, not final scoreboard forecasts. */
  homeExpectedGoals: number; awayExpectedGoals: number;
  /** Final scoreboard means, including the OT/SO deciding goal. */
  homeExpectedFinalGoals: number; awayExpectedFinalGoals: number;
  expectedTotal: number;
  regulation: { homeWin: number; draw: number; awayWin: number };
  moneyline: { homeWin: number; awayWin: number };
  /** Final game total, including one deciding goal on every regulation tie. */
  totalPmf: number[];
  players: NhlPlayerProjection[];
  sample: { homeGames: number; awayGames: number; excludedGames: number };
  assumptions: Required<NhlModelOptions>;
  warnings: string[];
  limits: string[];
  /** Disclosed, shrunk inputs, not fitted ratings or shot-quality xG. */
  teamInputs?: {
    home: NhlTeamRates;
    away: NhlTeamRates;
  };
}

export interface NhlTeamRates {
  games: number; goalsFor: number; goalsAgainst: number; shotsFor: number; shotsAgainst: number;
}

export interface NhlModelInput {
  game: NhlGame;
  history: NhlHistoryGame[];
  roster: NhlRosterPlayer[];
  asOf: string;
  options?: NhlModelOptions;
}

export interface NhlLineProbability {
  win: number; push: number; loss: number; fairDecimal: number | null;
}

export interface NhlGameAnalysis {
  game: NhlGame;
  projection: NhlProjection | null;
  unavailableReason?: string;
  warnings: string[];
  odds?: NhlMoneylineQuote[];
}

export interface NhlMoneylineQuote {
  bookKey: string; book: string; home: number; away: number;
  quotedAt: string; capturedAt: string; cutoffAt: string;
}

export interface NhlSource { url: string; fetchedAt: string; sha256: string }

export interface NhlSlate {
  sport: "NHL";
  date: string;
  generatedAt: string;
  source: "nhl" | "demo";
  status: "ready" | "partial" | "unavailable" | "empty";
  games: NhlGameAnalysis[];
  sources: NhlSource[];
  warnings: string[];
  modelVersion: string;
  /** Schedule is ready while the slower player/history analysis is loading. */
  analysisPending?: boolean;
  oddsStatus?: "available" | "empty" | "unavailable";
}
