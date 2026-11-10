import type { GroundedAnalysis } from '@/lib/analysis/types';

export function AnalysisExplanation({ analysis }: { analysis: GroundedAnalysis }) {
  const {evidence}=analysis;
  return <section className="model-explanation" aria-label={`${evidence.sport} model explanation`}>
    <div className="model-explanation-heading"><h4>{analysis.status==='generated'?'Model interpretation':'Verified model evidence'}</h4><span>{evidence.sport}</span></div>
    {analysis.status==='generated'?<>
      {analysis.summary.map((c,i)=><p key={i}>{c.text} <small className="evidence-refs">[{c.evidenceIds.join(', ')}]</small></p>)}
      <h5>What could change the read</h5>
      {analysis.counterpoints.map((c,i)=><p key={i}>{c.text} <small className="evidence-refs">[{c.evidenceIds.join(', ')}]</small></p>)}
    </>:<p className="hint">The language-model explanation is unavailable. The verified calculations and their limitations are preserved below.</p>}
    <details><summary>Evidence and sources · {evidence.facts.length} records</summary>
      <p className="hint">{evidence.title} · {evidence.modelVersion} · As of <time dateTime={evidence.asOf}>{evidence.asOf}</time></p>
      <dl>{evidence.facts.map(f=><div key={f.id}><dt>[{f.id}] {f.label}</dt><dd>{f.value}</dd></div>)}</dl>
      <p className="hint">{evidence.source}</p>
    </details>
    <p className="model-explanation-note">The statistical model supplies the numbers. AI interprets the evidence and can make mistakes.</p>
  </section>;
}
