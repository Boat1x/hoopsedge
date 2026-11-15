import type { GroundedAnalysis } from '@/lib/analysis/types';

export function AnalysisExplanation({ analysis }: { analysis: GroundedAnalysis }) {
  const {evidence}=analysis;
  return <section className="model-explanation" aria-label={`${evidence.sport} model explanation`}>
    <div className="model-explanation-heading"><h4>{analysis.status==='generated'?'Model interpretation':'Recorded evidence'}</h4><span>{evidence.sport}</span></div>
    {analysis.status==='generated'||analysis.status==='computed'?<>
      {analysis.summary.map((c,i)=><p key={i}>{c.text} <small className="evidence-refs">[{c.evidenceIds.join(', ')}]</small></p>)}
      <h5>What could change the read</h5>
      {analysis.counterpoints.map((c,i)=><p key={i}>{c.text} <small className="evidence-refs">[{c.evidenceIds.join(', ')}]</small></p>)}
    </>:<p className="hint">The language-model explanation is unavailable. Recorded calculations and their limitations are preserved below.</p>}
    <details><summary>Evidence and sources · {evidence.facts.length} records</summary>
      <p className="hint">{evidence.title} · {evidence.modelVersion} · As of <time dateTime={evidence.asOf}>{evidence.asOf}</time></p>
      <dl>{evidence.facts.map(f=><div key={f.id}><dt>[{f.id}] {f.label}</dt><dd>{f.value}</dd></div>)}</dl>
      <p className="hint">{evidence.source}</p>
    </details>
    <p className="model-explanation-note">{analysis.status==='generated'?'Sources and statistical models supply the numbers. AI interprets the evidence and can make mistakes.':'This summary uses recorded evidence directly. Model estimates retain the limitations shown in their sources.'}</p>
  </section>;
}
