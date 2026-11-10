import type { SlipLeg } from "../slip";

/** Only application tools construct these; provider prose cannot populate a card. */
export interface AnalysisArtifact {
  id: string;
  kind: "game" | "player" | "market" | "ticket" | "comparison" | "hypothetical";
  title: string;
  date: string;
  modelRun: string | null;
  /** Published model version, independent of the application deployment SHA. */
  modelVersion?: string | null;
  inputVerification?: string[];
  quoteSnapshot: string | null;
  calculatedAt: string;
  source: string;
  gameIds: string[];
  facts: { label: string; value: string }[];
  assumptions: string[];
  legs?: SlipLeg[];
  entities?: {
    gameId: string;
    athleteId?: string;
    market?: string;
    stat?: string;
    line?: number;
    side?: string;
  }[];
}
export interface ResearchResult {
  analysis?: import("../analysis/types").GroundedAnalysis;
  reply: string;
  artifacts: AnalysisArtifact[];
  proposals: { label: string; legs: SlipLeg[] }[];
  tools: string[];
  unverified: string[];
  slipAction?: { mode: "add" | "replace"; artifactId: string };
}
