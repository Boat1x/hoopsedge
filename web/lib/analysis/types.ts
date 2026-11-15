/** Numbers and sources are created by application models, never by the LLM. */
export interface EvidenceFact { id: string; label: string; value: string }
export interface AnalysisEvidence {
  sport: 'NBA' | 'NHL' | 'NFL' | 'UFC' | 'MIXED'; title: string; modelVersion: string; asOf: string;
  source: string; facts: EvidenceFact[]; limitations: string[];
}
export interface ExplainedClaim { text: string; evidenceIds: string[] }
export interface GroundedAnalysis {
  status: 'computed' | 'generated' | 'unavailable' | 'rejected' | 'not-configured';
  summary: ExplainedClaim[]; counterpoints: ExplainedClaim[];
  evidence: AnalysisEvidence; providerModel?: string;
  fallbackReason?: 'generated'|'unavailable'|'rejected'|'not-configured';
  review?: {status:'supported'|'partial'|'unavailable';omitted:number};
}
