"use client";
import { useSlateDate } from "./SlateDate";
import { useEffect, useRef, useState } from "react";
import { useMaybeSlip } from "./SlipProvider";
import { ChatMessage } from "./ChatMessage";
import { AnalysisExplanation } from "./AnalysisExplanation";
import type { AnalysisArtifact } from "@/lib/assistant/artifacts";
import type { StoredTurn } from "@/lib/assistant/storage";
import { conflicts, legLabel } from "@/lib/legs";

// Browser storage is optional; a blocked or full store must never fail a saved answer.
function readStored(key: string, session = false): string | null {
  try { return (session ? sessionStorage : localStorage).getItem(key); } catch { return null; }
}
function writeStored(key: string, value: string | null, session = false) {
  try { const store = session ? sessionStorage : localStorage; if (value === null) store.removeItem(key); else store.setItem(key, value); } catch { /* the server still owns conversation history */ }
}

async function applyCard(
  card: AnalysisArtifact,
  getSlip: () => ReturnType<typeof useMaybeSlip>,
  replace: boolean,
) {
  const r = await fetch("/api/chat/slip", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(card),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error);
  const current = getSlip();
  if (!current) throw new Error("The slip is unavailable.");
  if (current.retained || card.date !== current.date || card.modelRun !== current.packRun || card.quoteSnapshot !== current.quoteSnapshotId)
    throw new Error("The selected date or source data changed. Re-analyze this result before adding it.");
  const next = replace ? j.legs : [...current.legs, ...j.legs];
  if (next.length > 10) throw new Error("The slip supports at most ten legs.");
  if (
    next.some((l: import("@/lib/slip").SlipLeg, i: number) =>
      next
        .slice(0, i)
        .some((p: import("@/lib/slip").SlipLeg) => conflicts(l, p)),
    )
  )
    throw new Error(
      "Some displayed legs conflict with the current slip. Use Replace slip after reviewing the preview.",
    );
  if (!current.replace(next))
    throw new Error(
      "These legs cannot be added to the current slip. Check for a closed game.",
    );
  current.setOpen(true);
}

interface Summary {
  id: string;
  title: string;
  revision: number;
}
interface Submission {
  date: string | null;
  explicitDate: boolean;
  slipDate?: string;
  conversationId: string;
  revision: number;
  requestId: string;
  question: string;
  slip: import("@/lib/slip").SlipLeg[];
  artifactId?: string;
  gameId: string;
}
export function AskChat({
  scopeKey,
  date,
  chatEnabled,
  games,
}: {
  scopeKey: string;
  date: string | null;
  chatEnabled: boolean;
  games: { id: string; label: string }[];
}) {
  const dateContext = useSlateDate();
  const slip = useMaybeSlip();
  const slipRef = useRef(slip);
  slipRef.current = slip;
  const [id, setId] = useState(""),
    [revision, setRevision] = useState(0),
    [turns, setTurns] = useState<StoredTurn[]>([]);
  const [list, setList] = useState<Summary[]>([]),
    [text, setText] = useState(""),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [gameId, setGameId] = useState("");
  const [retry, setRetry] = useState<Submission | null>(null);
  const controller = useRef<AbortController | null>(null),
    generation = useRef(0),
    input = useRef<HTMLTextAreaElement>(null),
    end = useRef<HTMLDivElement>(null),
    inFlight = useRef(false);
  const appliedReceipts = useRef(new Set<string>());
  const lastKey = `hoopsedge:ask:last:${scopeKey}`;
  async function refreshList() {
    const g = generation.current;
    const r = await fetch("/api/chat");
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    if (g === generation.current) setList(j.conversations ?? []);
  }
  async function open(conversationId: string) {
    const g = ++generation.current;
    controller.current?.abort();
    inFlight.current = false;
    setBusy(false);
    setLoading(true);
    setError("");
    setRetry(null);
    setNotice("");
    try {
      const r = await fetch(
        `/api/chat?id=${encodeURIComponent(conversationId)}`,
      );
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      if (g !== generation.current) return;
      if (!j.conversation)
        throw new Error(
          "This conversation is unavailable to your account and group.",
        );
      setId(conversationId);
      setTurns(j.conversation.messages);
      setRevision(j.conversation.revision);
      writeStored(lastKey, conversationId);
      const savedGame = [...j.conversation.messages].reverse().find((m) => m.role === "user")?.selectedGameId;
      setGameId(games.some(g => g.id === savedGame) ? savedGame : "");
    } catch (e) {
      if (g === generation.current) setError((e as Error).message);
    } finally {
      if (g === generation.current) setLoading(false);
    }
  }
  function newChat() {
    generation.current++;
    controller.current?.abort();
    inFlight.current = false;
    setBusy(false);
    setLoading(false);
    setId(crypto.randomUUID());
    setTurns([]);
    setRevision(0);
    setError("");
    setRetry(null);
    setNotice("");
    setText("");
    writeStored(lastKey, null);
    input.current?.focus();
  }
  useEffect(() => {
    setId(crypto.randomUUID());
    setBusy(false); inFlight.current = false; setText("");
    setTurns([]); setRevision(0); setList([]); setError(""); setNotice(""); setRetry(null);
    const saved = readStored(lastKey);
    if (saved) void open(saved);
    else setLoading(false);
    const g = generation.current;
    refreshList().catch((e) => { if (g === generation.current) setError(e.message); });
    return () => {
      generation.current++;
      controller.current?.abort();
    };
  }, [lastKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (gameId && !games.some(g => g.id === gameId)) setGameId(""); }, [games, gameId]);
  useEffect(() => {
    if (turns.length)
      end.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [turns]);
  async function send(
    question: string,
    requestId = crypto.randomUUID(),
    artifactId?: string,
    savedSubmission?: Submission,
  ) {
    question = question.trim();
    if (!question || inFlight.current || loading) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    setRetry(null);
    const g = generation.current;
    const abort = new AbortController();
    controller.current = abort;
    const timer = setTimeout(() => abort.abort(), 60000);
    setText("");
    let received = false;
    const submission = savedSubmission ?? {
      date, explicitDate: dateContext?.explicit ?? false, slipDate: slipRef.current?.date,
      conversationId: id,
      revision,
      requestId,
      question,
      slip: slipRef.current?.legs ?? [],
      artifactId,
      gameId,
    };
    try {
      const r = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: abort.signal,
        body: JSON.stringify(submission),
      });
      const j = await r.json();
      received = true;
      if (!r.ok || j.error)
        throw new Error(j.error ?? "The chat response could not be loaded.");
      if (g !== generation.current) return;
      setTurns((cur) => [
        ...cur,
        { role: "user", content: question },
        { role: "assistant", content: j.reply, artifacts: j.artifacts, analysis: j.analysis },
      ]);
      setRevision(j.revision ?? revision);
      writeStored(lastKey, id);
      await refreshList().catch(() => {
        if (g === generation.current) setNotice("Your answer was saved. Reopen Ask to refresh the history list.");
      });
      if (g !== generation.current) return;
      if (j.slipAction) {
        const card = j.artifacts?.find(
          (c: AnalysisArtifact) => c.id === j.slipAction.artifactId,
        );
        const receiptKey = `${lastKey}:applied:${requestId}`;
        if (card && !appliedReceipts.current.has(receiptKey) && !readStored(receiptKey, true)) {
          try {
            if (
              j.slipAction.mode === "replace" &&
              !window.confirm(
                `Replace all ${slipRef.current?.legs.length ?? 0} current legs with:\n${card.legs.map((l: import("@/lib/slip").SlipLeg) => legLabel(l, l.teams ?? { home: "Home", away: "Away" })).join("\n")}?`,
              )
            ) {
              setNotice(
                "Replacement canceled. Your current slip is unchanged.",
              );
              return;
            }
            await applyCard(
              card,
              () => g === generation.current ? slipRef.current : null,
              j.slipAction.mode === "replace",
            );
            appliedReceipts.current.add(receiptKey);
            writeStored(receiptKey, "1", true);
            setNotice(
              j.slipAction.mode === "replace"
                ? "Slip replaced with the displayed legs."
                : "Displayed legs added to your slip.",
            );
          } catch (e) {
            if (g !== generation.current) return;
            setError(
              `Your analysis was saved, but the slip update was not applied: ${(e as Error).message}`,
            );
          }
        }
      }
    } catch (e) {
      if (g === generation.current) {
        setError(
          abort.signal.aborted
            ? "Request stopped. Reopen this conversation to check whether the server saved a response, or retry."
            : (e as Error).message,
        );
        setRetry({
          ...submission,
          requestId: received ? crypto.randomUUID() : requestId,
        });
        setText(question);
      }
    } finally {
      clearTimeout(timer);
      if (g === generation.current) {
        inFlight.current = false;
        setBusy(false);
        controller.current = null;
        input.current?.focus();
      }
    }
  }
  const suggestions = [
    ...(games.length ? ["Show the available slate"] : []),
    ...(slip?.legs.length ? ["Analyze my slip"] : []),
    "Explain how parlay odds work",
    "Explain model fair odds simply",
  ];
  return (
    <section className="ask-workspace" aria-label="Basketball research chat">
      <header className="ask-toolbar">
        <div>
          <strong>Research assistant</strong>
          <p className="hint">{turns.some(t => t.selectedDate && t.selectedDate !== date) && "Conversation includes dated historical turns. "}{date ? `Selected day: ${date} · America/New_York` : "No saved slate · educational questions are available"}</p>
        </div>
        <span className="ask-research-badge">
          Research · recommendations disabled
        </span>
      </header>
      {(list.length > 0 || turns.length > 0) && <div className="ask-history">
        {list.length > 0 && <label>
          Conversation
          <select
            aria-label="Conversation history"
            value={list.some((c) => c.id === id) ? id : ""}
            disabled={busy}
            onChange={(e) => e.target.value && open(e.target.value)}
          >
            <option value="" disabled>Choose a saved conversation</option>
            {list.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </label>}
        <button className="btn quiet small" onClick={newChat}>
          New chat
        </button>
      </div>}
      {games.length > 0 && <label className="ask-game-context">
        Game context{" "}
        <select
          aria-label="Active game"
          value={gameId}
          disabled={busy}
          onChange={(e) => setGameId(e.target.value)}
        >
          <option value="">All available games</option>
          {games.map((g) => (
            <option value={g.id} key={g.id}>
              {g.label}
            </option>
          ))}
        </select>
      </label>}
      {!!slip?.legs.length && (
        <details className="ask-slip-summary">
          <summary>Current slip · {slip.legs.length} legs</summary>
          {slip.legs.length ? (
            <ol>
              {slip.legs.map((l, i) => (
                <li key={i}>
                  {legLabel(l, l.teams ?? { home: "Home", away: "Away" })}
                </li>
              ))}
            </ol>
          ) : (
            <p>No legs selected.</p>
          )}
          <button
            className="btn small quiet"
            disabled={busy}
            onClick={() => send("Analyze my slip")}
          >
            Analyze current slip
          </button>
          <button
            className="btn small quiet"
            onClick={() => slip.setOpen(true)}
          >
            Open slip
          </button>
        </details>
      )}
      <div
        className="ask-conversation"
        role="log"
        aria-label="Conversation messages"
        aria-busy={busy}
      >
        {loading ? (
          <p role="status">Loading conversation…</p>
        ) : (
          !turns.length && (
            <div className="ask-welcome">
              <h2>Understand a game. Explore a ticket.</h2>
              <p>
                {games.length ? "Ask about saved projections, a player line, or a slip you already built." : "Ask how odds and model estimates work. Open NBA research to explore the available games and statistics."}
              </p>
              <div className="chip-row">
                {suggestions.map((s) => (
                  <button
                    className="chip"
                    disabled={busy}
                    key={s}
                    onClick={() => send(s)}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )
        )}
        {turns.map((t, i) => (
          <article className={`turn ${t.role}`} key={i}>
            <span className="hint">{t.role === "user" ? "You" : "Slide"}</span>
            <div className="bubble">
              <ChatMessage content={t.content} />
            </div>
            {t.analysis && <AnalysisExplanation analysis={t.analysis} />}
            {t.artifacts?.map((card) => (
              <AskCard
                key={card.id}
                card={card}
                busy={busy}
                onAsk={(q, artifactId) =>
                  send(q, crypto.randomUUID(), artifactId)
                }
              />
            ))}
          </article>
        ))}
        {busy && (
          <p role="status">
            Processing your question from saved application data…{" "}
            <button
              className="remove"
              onClick={() => controller.current?.abort()}
            >
              Stop
            </button>
          </p>
        )}
        <div ref={end} />
      </div>
      {notice && <p role="status">{notice}</p>}
      {error && (
        <div role="alert" className="error">
          <p>{error}</p>
          {retry && (
            <button
              className="btn small quiet"
              disabled={busy}
              onClick={() =>
                send(retry.question, retry.requestId, retry.artifactId, retry)
              }
            >
              Retry request
            </button>
          )}
          {(turns.length > 0 || list.some(c => c.id === id)) && <button
            className="btn small quiet"
            disabled={busy}
            onClick={() => open(id)}
          >
            Reopen conversation
          </button>}
        </div>
      )}
      <form
        className="ask-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
      >
        <label className="visually-hidden" htmlFor="ask-question">
          Question
        </label>
        <textarea
          ref={input}
          id="ask-question"
          rows={2}
          maxLength={2000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Ask about a game, player or ticket…"
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              void send(text);
            }
          }}
        />
        <button className="btn" disabled={busy || loading || !text.trim()}>
          Send
        </button>
      </form>
      <p className="hint">
        Enter to send · Shift+Enter for a new line. Saved-data analysis does not
        download odds or place wagers.
        {!chatEnabled
          ? " General language-model conversation is not configured here. Built-in explanations and hypothetical arithmetic remain available."
          : ""}
      </p>
    </section>
  );
}

function AskCard({
  card,
  busy,
  onAsk,
}: {
  card: AnalysisArtifact;
  busy: boolean;
  onAsk: (q: string, id?: string) => void;
}) {
  const slip = useMaybeSlip(),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const slipRef = useRef(slip);
  slipRef.current = slip;
  const stale =
    !!slip &&
    (card.date !== slip.date ||
      card.modelRun !== slip.packRun ||
      card.quoteSnapshot !== slip.quoteSnapshotId);
  const closed = !!slip && card.gameIds.some((g) => slip.started(g));
  async function add(replace: boolean) {
    if (!slip || !card.legs) return;
    setPending(true);
    setError("");
    try {
      await applyCard(card, () => slipRef.current, replace);
      setNotice(
        replace
          ? "Slip replaced with the displayed legs."
          : "Displayed legs added to your slip.",
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="ask-result" aria-label={card.title}>
      <div className="ask-card-title">
        <span className="eyebrow">{card.kind}</span>
        <h3>{card.title}</h3>
      </div>
      {card.legs && (
        <ol>
          {card.legs.map((l, i) => (
            <li key={i}>
              {legLabel(l, l.teams ?? { home: "Home", away: "Away" })}
              {l.researchOnly
                ? " · research selection"
                : ` · ${l.book} ${l.priceText}`}
            </li>
          ))}
        </ol>
      )}
      <dl>
        {card.facts.map((f, i) => (
          <div key={i}>
            <dt>{f.label}</dt>
            <dd>{f.value}</dd>
          </div>
        ))}
      </dl>
      {card.assumptions.map((s, i) => (
        <p key={i} className="hint">
          {s}
        </p>
      ))}
      <details>
        <summary>Sources and snapshot</summary>
        {card.inputVerification?.map((status, index) => <p key={index}>Input verification at calculation: {status}</p>)}
        <p>
          {card.source} · {card.date}
        </p>
        <p>Model run: {card.modelRun ?? "unavailable"}</p>
        <p>Model version: {card.modelVersion ?? "not recorded in this result"}</p>
        <p>Quote snapshot: {card.quoteSnapshot ?? "unavailable"}</p>
        <p>Calculated: {card.calculatedAt}</p>
      </details>
      {stale && (
        <p className="note">
          Historical result · new data is available. Re-analyze before adding.
        </p>
      )}
      {closed && (
        <p className="note">
          Pregame cutoff reached. This saved result remains available for
          review.
        </p>
      )}
      {card.legs?.length && slip && !closed ? (
        <div className="ask-card-actions">
          {!stale && <button
            className="btn small"
            disabled={busy || pending}
            onClick={() => add(false)}
          >
            Add to slip
          </button>}
          {!stale && slip.legs.length > 0 && (
            <button
              className="btn quiet small"
              disabled={busy || pending || stale || closed}
              onClick={() => {
                if (
                  window.confirm(
                    `Replace all ${slip.legs.length} current legs with the ${card.legs!.length} legs displayed in this card?`,
                  )
                )
                  void add(true);
              }}
            >
              Replace slip
            </button>
          )}
          <button className="btn quiet small" disabled={busy || pending}
            onClick={() => onAsk(stale ? "Re-analyze this candidate" : "Analyze this candidate", card.id)}>
            {stale ? 'Re-analyze with current data' : 'Explain this candidate'}
          </button>
          {!stale && card.legs.length > 1 && <button className="btn quiet small" disabled={busy || pending}
            onClick={() => onAsk("Compare this candidate with each leg removed", card.id)}>Compare legs</button>}
        </div>
      ) : null}
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </section>
  );
}
