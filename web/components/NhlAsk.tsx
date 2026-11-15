"use client";
import { useEffect, useId, useRef, useState } from "react";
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
  const request = useRef<AbortController | null>(null), version = useRef(0);
  const id = useId();
  useEffect(() => {
    version.current++; request.current?.abort(); request.current = null;
    context.current = { gameId }; setQuestion(""); setTurns([]); setBusy(false); setError("");
    return () => { version.current++; request.current?.abort(); request.current = null; };
  }, [gameId]);
  async function ask() {
    if (busy || !question.trim()) return;
    setBusy(true); setError("");
    const text = question;
    const current = ++version.current, controller = new AbortController();
    request.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 185_000);
    try {
      const response = await fetch("/api/nhl/ask", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: text, context: context.current }), signal: controller.signal });
      const data: NhlAgentReply & { error?: string } = await response.json();
      if (version.current !== current) return;
      if (controller.signal.aborted) throw new Error("Request timed out.");
      if (!response.ok) throw new Error(data.error ?? "The NHL assistant is unavailable.");
      context.current = data.context;
      setTurns(turns => [...turns.slice(-9), { question: text, answer: data.reply, analysis: data.analysis }]); setQuestion(value => value === text ? "" : value);
    } catch (error) { if (version.current === current) setError(controller.signal.aborted ? "The request took too long. Your question is preserved; try again." : (error as Error).message); }
    finally { window.clearTimeout(timeout); if (version.current === current) { request.current = null; setBusy(false); input.current?.focus(); } }
  }
  return <section className={styles.panel} aria-label="Ask the NHL model">
    <h3>Ask about this matchup</h3><p className={styles.muted}>Ask about a player, a probability, or what supports the forecast. Answers use the recorded model evidence and retain this matchup for follow-ups.</p>
    <div aria-live="polite">{turns.map((turn, i) => <div key={i} className={styles.sourcesContent}><strong>{turn.question}</strong><p>{turn.answer}</p>{turn.analysis && <AnalysisExplanation analysis={turn.analysis} />}</div>)}</div>
    <form className={styles.askForm} onSubmit={e => { e.preventDefault(); void ask(); }}>
      <label className={styles.field} htmlFor={id}>NHL question<input ref={input} id={id} maxLength={2000} value={question} onChange={e => setQuestion(e.target.value)} placeholder="Why does the model favor this team?" /></label>
      <button className={styles.secondaryButton} disabled={busy || !question.trim()}>{busy ? "Reading model outputs…" : "Ask NHL"}</button>
    </form>
    {error && <p role="alert" className={styles.formError}>{error}</p>}
  </section>;
}
