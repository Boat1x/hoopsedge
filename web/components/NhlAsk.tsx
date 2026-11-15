"use client";
import { useId, useRef, useState } from "react";
import type { NhlAgentContext, NhlAgentReply } from "@/lib/nhl/agent";
import { AnalysisExplanation } from "./AnalysisExplanation";
import type { GroundedAnalysis } from "@/lib/analysis/types";
import styles from "./NhlBoard.module.css";

export function NhlAsk({ gameId }: { gameId: string }) {
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<{ question: string; answer: string; analysis?: GroundedAnalysis }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const context = useRef<NhlAgentContext>({ gameId });
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  async function ask() {
    if (busy || !question.trim()) return;
    setBusy(true); setError("");
    const text = question;
    try {
      const response = await fetch("/api/nhl/ask", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: text, context: context.current }), signal: AbortSignal.timeout(185_000) });
      const data: NhlAgentReply & { error?: string } = await response.json();
      if (!response.ok) throw new Error(data.error ?? "The NHL assistant is unavailable.");
      context.current = data.context;
      setTurns(current => [...current.slice(-9), { question: text, answer: data.reply, analysis: data.analysis }]); setQuestion("");
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); input.current?.focus(); }
  }
  return <section className={styles.panel} aria-label="Ask the NHL model">
    <h3>Ask the NHL model</h3><p className={styles.muted}>AI explains this matchup using verified model evidence, with sources for each claim. Ask about a player by full name, a win probability, or why the model favors a team. Follow-up questions retain the matchup and player.</p>
    <div aria-live="polite">{turns.map((turn, i) => <div key={i} className={styles.sourcesContent}><strong>{turn.question}</strong><p>{turn.answer}</p>{turn.analysis && <AnalysisExplanation analysis={turn.analysis} />}</div>)}</div>
    <form className={styles.panel} onSubmit={e => { e.preventDefault(); void ask(); }}>
      <label className={styles.field} htmlFor={id}>NHL question<input ref={input} id={id} maxLength={2000} value={question} onChange={e => setQuestion(e.target.value)} placeholder="Why does the model favor this team?" /></label>
      <button className={styles.secondaryButton} disabled={busy || !question.trim()}>{busy ? "Reading model outputs…" : "Ask NHL"}</button>
    </form>
    {error && <p role="alert" className={styles.formError}>{error}</p>}
  </section>;
}
