/** Numbers and sources are created by application models, never by the LLM. */
export interface EvidenceFact { id: string; label: string; value: string }
export interface AnalysisEvidence {
  sport: 'NBA' | 'NHL' | 'UFC'; title: string; modelVersion: string; asOf: string;
  source: string; facts: EvidenceFact[]; limitations: string[];
}
export interface ExplainedClaim { text: string; evidenceIds: string[] }
export interface GroundedAnalysis {
  status: 'generated' | 'unavailable' | 'rejected' | 'not-configured';
  summary: ExplainedClaim[]; counterpoints: ExplainedClaim[];
  evidence: AnalysisEvidence; providerModel?: string;
  review?: {status:'supported'|'partial'|'unavailable';omitted:number};
}
