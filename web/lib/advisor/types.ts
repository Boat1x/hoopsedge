export type AdvisorSport = "NBA" | "NHL" | "NFL" | "UFC";
export type AdvisorModelBasis = "recorded-model" | "research-baseline";
export interface AdvisorFact { id: string; label: string; value: string; source: string; asOf: string | null }
export interface AdvisorModel {
  /** Conditional win probability given no push/void. Never a ticket probability. */
  probability: number | null;
  /** Unconditional push/void probability; null means unavailable. */
  pushProbability: number | null;
  kind: AdvisorModelBasis;
  asOf: string; version: string; sourceId: string;
  runId?: string; snapshotId?: string; validUntil?: string;
  status: "unvalidated" | "invalidated" | "unavailable";
  validation: string; limitations: string[];
}
export interface AdvisorQuote {
  id: string; bookKey: string; book: string; american: number;
  quotedAt: string; capturedAt: string; sourceId: string;
  source: "the-odds-api" | "recorded-nba";
  oppositeAmerican?: number; oppositeQuotedAt?: string;
  runId?: string; snapshotId?: string;
}
export interface AdvisorSelection {
  id: string; eventId: string; label: string;
  market: "moneyline" | "spread" | "total" | "team_total" | "player";
  side: string; line: number | null; participantId?: string; stat?: string;
  basis: "observed-market" | "research-only";
  model: AdvisorModel | null; quotes: AdvisorQuote[]; warnings: string[];
}
export interface AdvisorEvent {
  id: string; sport: AdvisorSport; label: string; startsAt: string | null;
  status: "scheduled" | "live" | "final" | "postponed" | "unknown";
  evidenceAt: string | null; facts: AdvisorFact[];
  lean: { selectionId: string; basis: AdvisorModelBasis | "market-favorite"; reasonFactIds: string[] } | null;
  selections: AdvisorSelection[]; warnings: string[];
  /** Exact unambiguous names/aliases the deterministic intent parser may resolve. */
  aliases?: string[];
}
export interface AdvisorData { asOf: string; events: AdvisorEvent[]; warnings: string[]; demo?: boolean }
export interface AdvisorConstraints {
  sports: AdvisorSport[];
  eventIds?: string[]; selectionIds?: string[]; excludedSelectionIds?: string[];
  /** All locks must survive every filter and appear in every returned ticket. */
  lockedSelectionIds?: string[];
  bookKey?: string;
  minAmerican: number; maxAmerican: number; preferredAmerican?: number;
  minLegs: number; maxLegs: number; count: number;
  /** Optional arithmetic only, never a suggested stake. */
  stake?: number;
}
export interface AdvisorTicket {
  id: string; bookKey: string; book: string;
  legs: Array<{ eventId: string; sport: AdvisorSport; selectionId: string; quoteId: string }>;
  calculatedDecimal: number; calculatedAmerican: number;
  oldestQuotedAt: string; expiresAt: string;
  pricingBasis: "same-book-single-price-product";
  fullTicketQuote: null; targetMatch: true; rankReason: string[];
  allWinReturn?: number; allWinProfit?: number;
}
export interface AdvisorIssue { code: string; reason: string; count: number }
export interface AdvisorSearch {
  asOf: string; constraints: AdvisorConstraints;
  status: "ready" | "no-match" | "unavailable" | "invalid";
  tickets: AdvisorTicket[]; unavailable: AdvisorIssue[];
  search: { visited: number; complete: boolean };
  explanationFacts: AdvisorFact[];
}
export interface AdvisorEventPick {
  eventId: string; sport: AdvisorSport; selectionId: string | null;
  status: "lean" | "pass"; basis: AdvisorModelBasis | null;
  probability: number | null; pushProbability: number | null;
  probabilityMeaning: "conditional-on-no-push" | null;
  model: AdvisorModel | null; reasonFactIds: string[]; reasons: string[];
}
export interface AdvisorIntent {
  action: "build" | "explain" | "clarify";
  constraints: AdvisorConstraints;
  question: string | null; summary: string[];
}
