"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { advisorQuoteStatus, defaultAdvisorConstraints, rankEventPicks } from "@/lib/advisor/engine";
import { targetAdvisorConstraints } from "@/lib/advisor/intent";
import { advisorConstraints as validateAdvisorConstraints } from "@/lib/advisor/request";
import type { AdvisorConstraints, AdvisorData, AdvisorEvent, AdvisorIntent, AdvisorQuote, AdvisorSearch, AdvisorSelection, AdvisorSport, AdvisorTicket } from "@/lib/advisor/types";
import { advisorSnapshot, advisorTicketText, parseSavedAdvisorTicket, type SavedAdvisorTicket } from "@/lib/advisor/saved";
import type { GroundedAnalysis } from "@/lib/analysis/types";
import { AnalysisExplanation } from "./AnalysisExplanation";
import styles from "./ParlayAdvisor.module.css";

export interface ParlayAdvisorProps {
  initialData: AdvisorData | null;
  initialSports: AdvisorSport[];
  initialDate: string;
  viewerId: string;
}
type View = "explore" | "build" | "picks";
type Message = { role: "user" | "assistant"; text: string };
type Evaluation = { data: AdvisorData; result: AdvisorSearch; interpretation: AdvisorIntent | null; analysis: GroundedAnalysis | null; selectedSelectionId?: string | null };
const SPORTS: AdvisorSport[] = ["NBA", "NHL", "NFL", "UFC"];
const NAMES = { NBA: "Basketball", NHL: "Hockey", NFL: "Football", UFC: "Fight cards" };
const TARGETS = [400, 1000, 5000, 14000];
const american = (price: number) => `${price > 0 ? "+" : ""}${Math.round(price).toLocaleString("en-US")}`;
const americanBound = (price: number) => `${price > 0 ? "+" : ""}${price.toLocaleString("en-US", { maximumFractionDigits: 4 })}`;
const stamp = (value: string | null) => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York", timeZoneName: "short" }) : "Time unavailable";
const age = (value: string, now: number) => {
  const seconds = Math.floor((now - Date.parse(value)) / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return "Quote time unavailable";
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s old`;
};
const marketLabel = (market: string) => ({ moneyline: "Winner", spread: "Spread", total: "Total", team_total: "Team total", player: "Player prop" })[market] ?? market;

function selectionRows(data: AdvisorData | null) {
  return data?.events.flatMap(event => event.selections.map(selection => ({ event, selection }))) ?? [];
}

/** Account changes remount all request, draft and saved-ticket state. */
export default function ParlayAdvisor(props: ParlayAdvisorProps) {
  return <AdvisorWorkspace key={`${props.viewerId}:${props.initialDate}:${props.initialSports.join(",")}`} {...props} />;
}

function AdvisorWorkspace({ initialData, initialSports, initialDate, viewerId }: ParlayAdvisorProps) {
  const [sports, setSports] = useState<AdvisorSport[]>(initialSports);
  const [date, setDate] = useState(initialDate);
  const [data, setData] = useState(initialData);
  const [view, setView] = useState<View>("build");
  const [constraints, setConstraints] = useState<AdvisorConstraints>(() => ({ ...targetAdvisorConstraints(1000, defaultAdvisorConstraints(initialSports)), count: 6 }));
  const [targetDraft, setTargetDraft] = useState("1000");
  const [customTarget, setCustomTarget] = useState(false);
  const [market, setMarket] = useState("all");
  const [search, setSearch] = useState("");
  const [focusedEventId, setFocusedEventId] = useState("");
  const [visibleLimit, setVisibleLimit] = useState(40);
  const [result, setResult] = useState<AdvisorSearch | null>(null);
  const [analysis, setAnalysis] = useState<GroundedAnalysis | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState("");
  const [selectedSelectionId, setSelectedSelectionId] = useState("");
  const [loading, setLoading] = useState(false), [evaluating, setEvaluating] = useState(false);
  const [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);
  const [now, setNow] = useState(() => initialData ? Date.parse(initialData.asOf) : Date.now());
  const [saved, setSaved] = useState<SavedAdvisorTicket[]>([]);
  const [synced, setSynced] = useState<string[]>([]);
  const [deviceSavedIds, setDeviceSavedIds] = useState<string[]>([]);
  const [storageMode, setStorageMode] = useState<"loading" | "account" | "local" | "unavailable">("loading");
  const [saving, setSaving] = useState<string[]>([]), [removing, setRemoving] = useState<string[]>([]);
  const [shareText, setShareText] = useState("");
  const [restoredScope, setRestoredScope] = useState("");
  const requestVersion = useRef(0), evaluationController = useRef<AbortController | null>(null);
  const deletedTicketIds = useRef(new Set<string>());
  const savedRef = useRef(saved), syncedRef = useRef(synced);
  const questionInput = useRef<HTMLTextAreaElement | null>(null);
  const conversation = useRef<HTMLElement | null>(null), shareFallback = useRef<HTMLDivElement | null>(null);
  savedRef.current = saved; syncedRef.current = synced;
  const boot = useRef(true), suppliedScope = useRef(""), skipDraftRestoreScope = useRef("");
  const storageKey = `slide:advisor:tickets:v1:${viewerId}`;
  const scope = `${sports.join(",")}:${date}`;
  const draftKey = `slide:advisor:draft:v1:${viewerId}:${scope}`;

  function invalidate() {
    requestVersion.current++; evaluationController.current?.abort();
    setEvaluating(false); setResult(null); setAnalysis(null); setError("");
  }
  function updateConstraints(next: AdvisorConstraints) { invalidate(); setConstraints(next); }
  function updateScope(nextSports: AdvisorSport[], nextDate = date) {
    setRestoredScope("");
    const sameDate = nextDate === date;
    if (sameDate && (constraints.lockedSelectionIds?.length || constraints.excludedSelectionIds?.length) && sports.some(sport => !nextSports.includes(sport)))
      setNotice("Your kept and excluded selections are preserved. Re-add a removed sport or remove its kept selections before building.");
    invalidate(); setData(null); setSports(nextSports); setDate(nextDate); setMessages([]); setSelectedSelectionId(""); setFocusedEventId(""); setSearch(""); setMarket("all");
    setConstraints(previous => ({ ...previous, sports: nextSports, eventIds: undefined, selectionIds: undefined, lockedSelectionIds: sameDate ? previous.lockedSelectionIds : [], excludedSelectionIds: sameDate ? previous.excludedSelectionIds : [], bookKey: sameDate ? previous.bookKey : undefined }));
  }
  function target(value: number) {
    setTargetDraft(String(value)); updateConstraints(targetAdvisorConstraints(value, constraints));
  }
  const validTarget = Number.isInteger(Number(targetDraft)) && Number(targetDraft) >= 100 && Number(targetDraft) <= 100000;

  function showConversation() {
    conversation.current?.scrollIntoView?.({ behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    questionInput.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (window.location.pathname !== '/advisor') return;
    const url = new URL(window.location.href);
    url.searchParams.delete('sport');
    if (sports.length) url.searchParams.set('sports', sports.join(',')); else url.searchParams.delete('sports');
    url.searchParams.set('date', date);
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, [scope]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 9000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => { if (shareText) shareFallback.current?.scrollIntoView?.({ block: 'center' }); }, [shareText]);

  useEffect(() => {
    if (!sports.length) return;
    if (skipDraftRestoreScope.current === scope) { skipDraftRestoreScope.current = ""; setRestoredScope(scope); return; }
    try {
      const stored = JSON.parse(localStorage.getItem(draftKey) ?? "null");
      const parsed = validateAdvisorConstraints(stored?.constraints, sports);
      if (parsed && Number.isInteger(parsed.minLegs) && Number.isInteger(parsed.maxLegs) && parsed.minLegs >= 2 && parsed.maxLegs <= 8 && parsed.minLegs <= parsed.maxLegs
        && parsed.minAmerican >= 100 && parsed.maxAmerican <= 100000 && parsed.minAmerican <= parsed.maxAmerican
        && typeof stored.targetDraft === "string" && /^\d{3,6}$/.test(stored.targetDraft) && Number(stored.targetDraft) >= 100 && Number(stored.targetDraft) <= 100000) {
        setConstraints(parsed); setTargetDraft(stored.targetDraft); setCustomTarget(stored.customTarget === true);
        setMarket(["all", "selected", "moneyline", "spread", "total", "team_total", "player"].includes(stored.market) ? stored.market : "all");
        setSearch(typeof stored.search === "string" ? stored.search.slice(0, 200) : "");
      }
    } catch { /* Invalid drafts cannot provide source evidence or block the workspace. */ }
    setRestoredScope(scope);
  // A draft belongs to one viewer, sport scope and date; results are never restored.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);

  useEffect(() => {
    if (!sports.length || restoredScope !== scope) return;
    try { localStorage.setItem(draftKey, JSON.stringify({ constraints, targetDraft, customTarget, market, search })); }
    catch { /* Saving the draft is optional; account ticket saves remain available. */ }
  }, [draftKey, restoredScope, scope, sports.length, constraints, targetDraft, customTarget, market, search]);

  useEffect(() => {
    const received = performance.now(), serverAt = Date.parse(data?.asOf ?? "");
    const tick = () => setNow(Math.max(Date.now(), Number.isFinite(serverAt) ? serverAt + performance.now() - received : 0));
    tick(); const timer = window.setInterval(tick, 1000);
    const visible = () => { if (document.visibilityState === "visible") tick(); };
    window.addEventListener("focus", tick); document.addEventListener("visibilitychange", visible);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", tick); document.removeEventListener("visibilitychange", visible); };
  }, [data?.asOf]);

  useEffect(() => {
    if (boot.current) { boot.current = false; if (initialData && reload === 0) return; }
    if (!sports.length) { setLoading(false); return; }
    if (suppliedScope.current === scope) { suppliedScope.current = ""; return; }
    const controller = new AbortController(); let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 90000);
    setLoading(true); setError("");
    fetch(`/api/advisor?sports=${encodeURIComponent(sports.join(","))}&date=${date}`, { signal: controller.signal, cache: "no-store" })
      .then(async response => { const body = await response.json(); if (!response.ok) throw Error(body.error || "Current research is unavailable. Try refreshing."); if (!Array.isArray(body.events)) throw Error("The research response was incomplete. Try refreshing."); return body as AdvisorData; })
      .then(body => { if (active) setData(body); })
      .catch(cause => { if (active) setError(controller.signal.aborted ? "Research took too long to load. Try refreshing." : cause.message); })
      .finally(() => { window.clearTimeout(timeout); if (active) setLoading(false); });
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); };
  // The scope string intentionally represents sports and date together.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, reload]);

  useEffect(() => () => { requestVersion.current++; evaluationController.current?.abort(); }, []);

  function writeSaved(tickets: SavedAdvisorTicket[], remoteIds: string[]) {
    savedRef.current = tickets; syncedRef.current = remoteIds; setSaved(tickets); setSynced(remoteIds);
    try { localStorage.setItem(storageKey, JSON.stringify({ tickets, remoteIds })); setDeviceSavedIds(tickets.map(ticket => ticket.id)); return true; }
    catch { setNotice("This browser could not retain a device copy. Account saves are still available."); return false; }
  }

  useEffect(() => {
    let active = true;
    let cached: SavedAdvisorTicket[] = [], remoteIds: string[] = [];
    try {
      const stored = JSON.parse(localStorage.getItem(storageKey) ?? "null");
      if (stored && Array.isArray(stored.tickets)) cached = stored.tickets.map(parseSavedAdvisorTicket).filter((ticket: SavedAdvisorTicket | null): ticket is SavedAdvisorTicket => !!ticket).slice(0, 100);
      if (Array.isArray(stored?.remoteIds)) remoteIds = stored.remoteIds.filter((id: unknown) => typeof id === "string");
    } catch { /* A corrupt local copy never prevents source/account loading. */ }
    savedRef.current = cached; syncedRef.current = remoteIds; setSaved(cached); setSynced(remoteIds); setDeviceSavedIds(cached.map(ticket => ticket.id));
    const initialRemoteIds = new Set(remoteIds), controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    fetch("/api/advisor/tickets", { signal: controller.signal, cache: "no-store" }).then(async response => {
      const body = await response.json(); if (!response.ok) throw Error(body.error || "Saved tickets are unavailable.");
      if (!active) return;
      setStorageMode(body.mode === "account" ? "account" : "local");
      if (body.mode !== "account") return;
      const remote: SavedAdvisorTicket[] = Array.isArray(body.tickets) ? body.tickets.map(parseSavedAdvisorTicket).filter((ticket: SavedAdvisorTicket | null): ticket is SavedAdvisorTicket => !!ticket && !deletedTicketIds.current.has(ticket.id)) : [];
      const ids = remote.map(ticket => ticket.id);
      // Keep saves made while this read was in flight, without resurrecting
      // removed tickets or dropping unrelated account copies from the response.
      const local = savedRef.current.filter(ticket => !initialRemoteIds.has(ticket.id) && !ids.includes(ticket.id) && !deletedTicketIds.current.has(ticket.id));
      const addedRemoteIds = syncedRef.current.filter(id => !initialRemoteIds.has(id) && !deletedTicketIds.current.has(id));
      const merged = [...local, ...remote].slice(0, 100);
      writeSaved(merged, [...new Set([...ids, ...addedRemoteIds])].filter(id => merged.some(ticket => ticket.id === id)));
    }).catch(() => { if (active) setStorageMode("unavailable"); }).finally(() => window.clearTimeout(timeout));
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); };
  // Account identity is the component key; storageKey is constant for this mount.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  const rows = useMemo(() => selectionRows(data), [data]);
  const researchEvents = useMemo(() => (data?.events ?? []).filter(event => sports.includes(event.sport)), [data, sports]);
  const scopedEvents = useMemo(() => researchEvents.filter(event => constraints.eventIds == null || constraints.eventIds.includes(event.id)), [researchEvents, constraints.eventIds]);
  const events = useMemo(() => researchEvents.filter(event => !focusedEventId || event.id === focusedEventId), [researchEvents, focusedEventId]);
  const overviewEvent = events.length === 1 ? events[0] : null;
  const matchingRows = useMemo(() => rows.filter(({ event, selection }) => researchEvents.some(item => item.id === event.id && item.sport === event.sport)
    && (market === "all" || market === "selected" ? market !== "selected" || !!constraints.selectionIds?.includes(selection.id) : selection.market === market)
    && (!search.trim() || `${event.label} ${event.aliases?.join(' ') ?? ''} ${selection.label} ${selection.stat ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()))), [rows, researchEvents, market, search, constraints.selectionIds]);
  const visibleRows = matchingRows.filter(({ event }) => events.includes(event));
  const browseEvents = researchEvents.filter(event => !search.trim() || `${event.label} ${event.aliases?.join(' ') ?? ''} ${event.selections.map(selection => selection.label).join(' ')}`.toLowerCase().includes(search.trim().toLowerCase()));
  const buildRows = matchingRows.filter(({ event }) => scopedEvents.includes(event));
  const poolTooLarge = (market !== "all" || !!search.trim()) && buildRows.length > 1000;
  useEffect(() => setVisibleLimit(40), [scope, market, search, constraints.eventIds, focusedEventId]);
  const books = useMemo(() => [...new Map(rows.flatMap(({ selection }) => selection.quotes.map(quote => [quote.bookKey, quote.book] as const))).entries()].sort((a, b) => a[1].localeCompare(b[1])), [rows]);
  useEffect(() => {
    if (!loading && data && focusedEventId && !researchEvents.some(event => event.id === focusedEventId)) setFocusedEventId('');
  }, [data, loading, focusedEventId, researchEvents]);
  const eventPicks = rankEventPicks(events, now);
  const selected = rows.find(row => row.selection.id === selectedSelectionId);
  const selectedName = (id: string) => rows.find(row => row.selection.id === id)?.selection.label ?? "Selection outside this view";
  const lockIds = constraints.lockedSelectionIds ?? [], excludedIds = constraints.excludedSelectionIds ?? [];

  function changeSelection(id: string, kind: "lock" | "exclude") {
    const existing = kind === "lock" ? lockIds : excludedIds;
    if (kind === "lock" && !existing.includes(id) && existing.length >= 8) { setNotice("A ticket supports up to eight kept selections. Remove a kept selection first."); return; }
    const next = existing.includes(id) ? existing.filter(value => value !== id) : [...existing, id];
    updateConstraints({ ...constraints, lockedSelectionIds: kind === "lock" ? next : lockIds.filter(value => value !== id), excludedSelectionIds: kind === "exclude" ? next : excludedIds.filter(value => value !== id) });
  }
  function changeEventFilter(value: string) {
    if (view === 'build') updateConstraints({ ...constraints, eventIds: value === "__none" ? [] : value ? [value] : undefined, selectionIds: undefined });
    else { setFocusedEventId(value === '__none' ? '' : value); if (market === 'selected') updateConstraints({ ...constraints, selectionIds: undefined }); }
    if (market === 'selected') setMarket('all');
  }
  function clearFilters() { setFocusedEventId(''); setSearch(''); setMarket('all'); updateConstraints({ ...constraints, ...(view === 'build' ? { eventIds: undefined } : {}), selectionIds: undefined }); }
  const hasFilters = (view === 'build' ? constraints.eventIds != null : !!focusedEventId) || market !== 'all' || !!search.trim();

  async function evaluate(text = "", pickId = selectedSelectionId, analysisOnly = false) {
    if (!sports.length || loading || evaluating) return;
    if (!analysisOnly && (!validTarget || poolTooLarge)) { setError(!validTarget ? 'Enter a valid target before asking Slide to search.' : 'Narrow the selection filters before asking Slide to search.'); return; }
    const version = ++requestVersion.current, controller = new AbortController();
    evaluationController.current?.abort(); evaluationController.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 90000);
    const filteredPool = market !== "all" || search.trim() ? buildRows.map(row => row.selection.id) : undefined;
    const focus = rows.find(row => row.selection.id === pickId);
    const requested = { ...constraints, sports, selectionIds: filteredPool, count: 6,
      ...(analysisOnly && focus ? { eventIds: [focus.event.id], selectionIds: undefined, lockedSelectionIds: [], excludedSelectionIds: [] } : {}) };
    if (new TextEncoder().encode(JSON.stringify(requested)).length > 180000) { setError("These filters are too broad to send. Choose an event or a more specific search."); window.clearTimeout(timeout); return; }
    setEvaluating(true); setError(""); setAnalysis(null);
    if (text.trim()) { setMessages(previous => [...previous, { role: "user", text: text.trim() }]); setQuestion(""); }
    try {
      const response = await fetch("/api/advisor", { method: "POST", headers: { "content-type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ sports, date, constraints: requested, ...(text.trim() ? { question: text.trim() } : {}), ...(pickId ? { selectedSelectionId: pickId } : {}) }) });
      const body = await response.json(); if (version !== requestVersion.current) return;
      if (!response.ok) throw Error(body.error || "The assistant could not complete this search.");
      const responseData = body as Evaluation;
      if (!responseData.result || !Array.isArray(responseData.data?.events)) throw Error("The response was incomplete. Try again.");
      setAnalysis(responseData.analysis);
      setSelectedSelectionId(responseData.selectedSelectionId ?? "");
      if (analysisOnly) {
        setMessages(previous => [...previous, { role: 'assistant', text: 'The explanation below uses this selection’s recorded evidence. Your parlay settings are unchanged.' }]);
        return;
      }
      setData(responseData.data); setResult(responseData.result);
      const next = responseData.interpretation?.constraints ?? responseData.result.constraints;
      setConstraints(next);
      if (next.sports.join(",") !== sports.join(",")) { suppliedScope.current = `${next.sports.join(",")}:${date}`; skipDraftRestoreScope.current = suppliedScope.current; setSports(next.sports); }
      if (responseData.interpretation && JSON.stringify(next.selectionIds) !== JSON.stringify(requested.selectionIds)) { setMarket(next.selectionIds ? "selected" : "all"); setSearch(""); }
      if (next.preferredAmerican != null) { setTargetDraft(String(next.preferredAmerican)); setCustomTarget(!TARGETS.includes(next.preferredAmerican)); }
      if (responseData.interpretation?.summary.length) setMessages(previous => [...previous, { role: "assistant", text: responseData.interpretation!.summary.join("\n") }]);
      else if (text.trim()) setMessages(previous => [...previous, { role: "assistant", text: responseData.result.tickets.length ? `Found ${responseData.result.tickets.length} candidate${responseData.result.tickets.length === 1 ? "" : "s"} from the available evidence. Review their prices and limitations below.` : "No eligible combination matched these settings. The source details below explain what is missing." }]);
      if (!text.trim() || responseData.interpretation?.action === "build") setView("build");
    } catch (cause) {
      if (version === requestVersion.current) setError(controller.signal.aborted ? "The request took too long. Your selections are preserved; try again." : cause instanceof Error ? cause.message : "The assistant is temporarily unavailable.");
    } finally { window.clearTimeout(timeout); if (version === requestVersion.current) setEvaluating(false); }
  }

  async function save(ticket: AdvisorTicket) {
    if (!data || !result || now >= Date.parse(ticket.expiresAt) || saving.includes(ticket.id)) return;
    let local: SavedAdvisorTicket;
    try { local = advisorSnapshot(data, result, ticket, crypto.randomUUID(), now); }
    catch { setNotice("This ticket's source details are incomplete. Run the search again."); return; }
    setSaving(previous => [...previous, ticket.id]); setNotice("");
    try {
      const response = await fetch("/api/advisor/tickets", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: local.id, sports, date, constraints: result.constraints, ticketId: ticket.id }), signal: AbortSignal.timeout(15000) });
      const body = await response.json();
      if (!response.ok) {
        // A moved/closed contract must be rebuilt, not presented as a newly saved current ticket.
        if (response.status === 409 || response.status === 400) { setNotice(body.error || "The offers changed. Run the search again before saving."); return; }
        throw Error(body.error || "Account storage is unavailable.");
      }
      const stored = parseSavedAdvisorTicket(body.ticket);
      if (!stored) throw Error("Saved ticket details were incomplete.");
      const account = body.mode === "account";
      const persisted = writeSaved([stored, ...savedRef.current.filter(value => value.id !== stored.id)].slice(0, 100), account ? [...syncedRef.current.filter(id => id !== stored.id), stored.id] : syncedRef.current);
      setStorageMode(account ? "account" : persisted ? "local" : "unavailable"); setNotice(account ? "Research ticket saved to your Slide account." : persisted ? "Research ticket saved on this device. It will not sync to another device." : "Device saving is unavailable. This copy remains in this open page only.");
    } catch {
      const persisted = writeSaved([local, ...savedRef.current].slice(0, 100), syncedRef.current); setStorageMode("unavailable");
      setNotice(persisted ? "Account saving is unavailable. A research snapshot is saved on this device only." : "Account and device saving are unavailable. This copy remains in this open page only.");
    } finally { setSaving(previous => previous.filter(id => id !== ticket.id)); }
  }

  async function removeSaved(ticket: SavedAdvisorTicket) {
    if (removing.includes(ticket.id)) return;
    setRemoving(previous => [...previous, ticket.id]);
    try {
      const account = syncedRef.current.includes(ticket.id), deviceCopy = deviceSavedIds.includes(ticket.id);
      if (account) {
        const response = await fetch("/api/advisor/tickets", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: ticket.id }), signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw Error("This account ticket could not be removed. Try again.");
      }
      const previous = savedRef.current, previousSynced = syncedRef.current;
      const persisted = writeSaved(previous.filter(value => value.id !== ticket.id), previousSynced.filter(id => id !== ticket.id));
      if (!persisted && !account && deviceCopy) {
        savedRef.current = previous; syncedRef.current = previousSynced; setSaved(previous); setSynced(previousSynced);
        setNotice("This browser could not remove its saved copy. The ticket is still shown; try again when device storage is available.");
        return;
      }
      deletedTicketIds.current.add(ticket.id);
      setNotice(persisted ? "Saved research ticket removed." : account
        ? "Removed from your account. This browser could not clear its device copy; it may reappear while offline."
        : "Session copy removed. Device storage is still unavailable.");
    } catch (cause) { setNotice(cause instanceof Error ? cause.message : "Ticket removal is unavailable."); }
    finally { setRemoving(previous => previous.filter(id => id !== ticket.id)); }
  }

  async function share(ticket: SavedAdvisorTicket) {
    const text = advisorTicketText(ticket);
    try {
      if (navigator.share) { await navigator.share({ title: "Slide research ticket", text }); return; }
      await navigator.clipboard.writeText(text); setNotice("Research ticket copied with its source quote times.");
    } catch (cause) { if (!(cause instanceof DOMException && cause.name === "AbortError")) setShareText(text); }
  }

  const hasSessionCopies = saved.some(ticket => !synced.includes(ticket.id) && !deviceSavedIds.includes(ticket.id));

  const selectionActions = (selection: AdvisorSelection) => <div className={styles.actions}>
    <button type="button" className={styles.action} aria-pressed={lockIds.includes(selection.id)} onClick={() => changeSelection(selection.id, "lock")} aria-label={`${lockIds.includes(selection.id) ? "Unlock" : "Keep"} ${selection.label}`}>{lockIds.includes(selection.id) ? "✓ Kept" : "Keep in parlay"}</button>
    <button type="button" className={styles.action} aria-pressed={excludedIds.includes(selection.id)} onClick={() => changeSelection(selection.id, "exclude")} aria-label={`${excludedIds.includes(selection.id) ? "Include" : "Exclude"} ${selection.label}`}>{excludedIds.includes(selection.id) ? "Excluded" : "Exclude"}</button>
    <button type="button" className={styles.action} onClick={() => { setSelectedSelectionId(selection.id); showConversation(); void evaluate("Why this pick?", selection.id, true); }} disabled={evaluating || loading}>Why this pick?</button>
  </div>;

  return <div className={styles.workspace}>
    <header className={styles.header}><div><h1>Research &amp; parlays</h1><p>Your picks. The data behind them.</p></div>{sports.length > 0 && <div className={styles.headerActions}><button type="button" className={styles.button} onClick={showConversation}>Ask Slide</button><button type="button" className={styles.button} aria-label="Refresh data" disabled={loading} onClick={() => { invalidate(); setData(null); setReload(value => value + 1); }}>{loading ? "Loading…" : "Refresh"}</button></div>}</header>
    {!sports.length ? <section className={styles.welcome} aria-labelledby="advisor-start"><span className={styles.eyebrow}>Start with a sport</span><h2 id="advisor-start">What are you following?</h2><p>Pick a sport to see its games, recorded odds and research. You can combine sports after choosing your first.</p><div className={styles.sportCards}>{SPORTS.map(sport => <button type="button" className={styles.sportCard} aria-label={`${sport} ${NAMES[sport]}`} key={sport} onClick={() => updateScope([sport])}><strong>{sport}</strong><span>{NAMES[sport]} ↗</span></button>)}</div><p className={styles.muted}>Your target guides the search. Available evidence determines what appears.</p></section> : <>
      <div className={styles.scope}><div className={styles.sports} aria-label="Sports">{SPORTS.map(sport => <button className={styles.chip} type="button" key={sport} aria-pressed={sports.includes(sport)} onClick={() => updateScope(sports.includes(sport) ? sports.filter(value => value !== sport) : SPORTS.filter(value => sports.includes(value) || value === sport))}>{sport}</button>)}</div><label className={styles.dateField}>Research date<input aria-label="Research date" type="date" value={date} onChange={event => { if (/^\d{4}-\d{2}-\d{2}$/.test(event.target.value)) updateScope(sports, event.target.value); }} /></label></div>
      <div className={styles.tabs} role="tablist" aria-label="Research workspace">{([['explore', 'Explore data'], ['build', 'Build a parlay'], ['picks', 'Slide Picks']] as const).map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={view === id} aria-controls={`advisor-${id}`} id={`advisor-tab-${id}`} className={styles.tab} tabIndex={view === id ? 0 : -1} onClick={() => setView(id)} onKeyDown={event => {
          const order: View[] = ['explore', 'build', 'picks']; const index = order.indexOf(id);
          const next = event.key === 'ArrowRight' ? order[(index + 1) % 3] : event.key === 'ArrowLeft' ? order[(index + 2) % 3] : event.key === 'Home' ? order[0] : event.key === 'End' ? order[2] : null;
          if (next) { event.preventDefault(); setView(next); document.getElementById(`advisor-tab-${next}`)?.focus(); }
        }}>{label}</button>)}</div>
      {data?.demo && <p className={styles.notice}>Demo research uses fixture data. Prices below are illustrative fixtures, not live sportsbook offers.</p>}
      {error && <p className={styles.error} role="alert">{error}</p>}
      {loading && <p className={styles.notice} role="status">Loading {sports.join(" + ")} events and recorded evidence…</p>}
      <div className={styles.columns}><div className={styles.main}>
        <details className={styles.filters} open={view !== "build"}><summary>Filters{hasFilters ? " · active" : ""}</summary><div className={styles.formGrid}>
          <label className={styles.field}>Event<select value={view !== "build" ? focusedEventId : constraints.eventIds?.length === 0 ? "__none" : constraints.eventIds?.length === 1 ? constraints.eventIds[0] : ""} onChange={event => changeEventFilter(event.target.value)}><option value="">All selected sports</option>{view === "build" && constraints.eventIds?.length === 0 && <option value="__none">No events selected</option>}{data?.events.map(event => <option key={`${event.sport}:${event.id}`} value={event.id}>{event.sport} · {event.label}</option>)}</select></label>
          <label className={styles.field}>Market<select value={market} onChange={event => { invalidate(); setMarket(event.target.value); setConstraints(previous => ({ ...previous, selectionIds: undefined })); }}><option value="all">All available markets</option>{market === "selected" && <option value="selected">Assistant selection filter</option>}{['moneyline', 'spread', 'total', 'team_total', 'player'].map(value => <option key={value} value={value}>{marketLabel(value)}</option>)}</select></label>
          <label className={`${styles.field} ${styles.full}`}>Find a team, fighter or player<input type="search" placeholder="Search the available evidence" maxLength={200} value={search} onChange={event => { invalidate(); if (market === "selected") setMarket("all"); setSearch(event.target.value); setConstraints(previous => ({ ...previous, selectionIds: undefined })); }} /></label>
        </div>{((view === "build" && constraints.eventIds != null) || market !== "all" || search.trim()) && <button type="button" className={styles.quiet} onClick={clearFilters}>Clear filters</button>}{(market !== "all" || search.trim()) && <p className={styles.muted}>The target search uses these {buildRows.length} matching selections.</p>}{poolTooLarge && <p className={styles.error}>This filter matches more than 1,000 selections. Choose an event or a more specific search before building.</p>}</details>
        {view === "build" && <section role="tabpanel" id="advisor-build" aria-labelledby="advisor-tab-build">
          <div className={styles.panel}><div className={styles.panelHead}><div><h2>Where should we aim?</h2><p>A nearby calculated price is a starting point, never a promise.</p></div><span className={styles.count}>{lockIds.length} kept</span></div>
            <span className={styles.muted}>Target American odds</span>{constraints.preferredAmerican == null && <p className={styles.muted}>Requested range: {americanBound(constraints.minAmerican)} through {americanBound(constraints.maxAmerican)}.</p>}<div className={styles.target}>{TARGETS.map(value => <button type="button" key={value} className={styles.chip} aria-pressed={!customTarget && constraints.preferredAmerican != null && Number(targetDraft) === value} onClick={() => { setCustomTarget(false); target(value); }}>{american(value)}</button>)}<button type="button" className={styles.chip} aria-pressed={customTarget} onClick={() => setCustomTarget(true)}>Custom</button></div>
            <p className={styles.muted} style={{ marginTop: 10 }}>Search band: {americanBound(constraints.minAmerican)} through {americanBound(constraints.maxAmerican)}{constraints.preferredAmerican != null ? " · ±15% in decimal odds" : ""}.</p>{customTarget && <label className={`${styles.field} ${styles.targetInput}`}>Custom target (+100 to +100,000)<input type="number" min="100" max="100000" step="1" value={targetDraft} onChange={event => { setTargetDraft(event.target.value); invalidate(); const value = Number(event.target.value); if (Number.isInteger(value) && value >= 100 && value <= 100000) setConstraints(previous => targetAdvisorConstraints(value, previous)); }} aria-invalid={!validTarget} /></label>}
            {!validTarget && <p className={styles.error}>Enter a target from +100 through +100,000.</p>}
            <div className={styles.formGrid}><label className={styles.field}>Sportsbook<select value={constraints.bookKey ?? ""} onChange={event => updateConstraints({ ...constraints, bookKey: event.target.value || undefined })}><option value="">Any single book</option>{constraints.bookKey && !books.some(([key]) => key === constraints.bookKey) && <option value={constraints.bookKey}>Selected book unavailable</option>}{books.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label><div className={styles.formGrid} style={{ marginTop: 0, gap: 8 }}><label className={styles.field}>Min legs<select value={constraints.minLegs} onChange={event => { const minLegs = Number(event.target.value); updateConstraints({ ...constraints, minLegs, maxLegs: Math.max(minLegs, constraints.maxLegs) }); }}>{[2, 3, 4, 5, 6, 7, 8].map(value => <option key={value}>{value}</option>)}</select></label><label className={styles.field}>Max legs<select value={constraints.maxLegs} onChange={event => { const maxLegs = Number(event.target.value); updateConstraints({ ...constraints, maxLegs, minLegs: Math.min(maxLegs, constraints.minLegs) }); }}>{[2, 3, 4, 5, 6, 7, 8].map(value => <option key={value}>{value}</option>)}</select></label></div></div>
            {(lockIds.length > 0 || excludedIds.length > 0) && <div className={styles.selectionSummary}><p>Kept picks must appear in every returned ticket. Excluded picks stay out.</p><ul className={styles.selectedList}>{lockIds.map(id => <li key={id}><span>Keep · {selectedName(id)}</span><button type="button" className={styles.quiet} aria-label={`Unlock ${selectedName(id)}`} onClick={() => changeSelection(id, "lock")}>Remove</button></li>)}{excludedIds.map(id => <li key={id}><span>Exclude · {selectedName(id)}</span><button type="button" className={styles.quiet} aria-label={`Include ${selectedName(id)}`} onClick={() => changeSelection(id, "exclude")}>Undo</button></li>)}</ul></div>}
            <div className={styles.controlsFooter}><p>Separate events. One book per ticket.<br />No extra legs added just to reach a target.</p>{data && !loading && rows.length === 0 ? <button type="button" className={styles.primary} onClick={() => setView("explore")}>Explore event stats</button> : <button type="button" className={styles.primary} disabled={loading || evaluating || !data || !validTarget || poolTooLarge} onClick={() => void evaluate()}>{evaluating ? "Checking the evidence…" : "Find my combinations"}</button>}</div>
          </div>
          {result && <div className={styles.results} aria-live="polite"><div className={styles.resultsTitle}><h2>{result.tickets.length} {result.tickets.length === 1 ? "combination" : "combinations"} to consider</h2><p>{result.search.complete ? "Search complete" : "Bounded search"}</p></div>{result.tickets.length === 0 && <div className={styles.empty}><h3>{result.status === "unavailable" ? "Current prices are unavailable." : "No supported match at this target."}</h3>{result.status === "unavailable" ? <p>This request needs current recorded sportsbook prices for enough eligible selections at one book. New recorded prices are needed when the existing quotes have expired. Available event statistics and model research remain usable. Refresh data reloads published captures; it does not collect new sportsbook prices.</p> : <p>These settings did not produce an eligible same-book combination. Try another book, a broader event selection or a nearby target. Your kept picks are preserved.</p>}</div>}<div className={styles.tickets}>{result.tickets.map(ticket => <TicketCard key={ticket.id} ticket={ticket} data={data!} target={result.constraints.preferredAmerican} now={now} saving={saving.includes(ticket.id)} saved={saved.some(value => value.ticketId === ticket.id)} onSave={() => void save(ticket)} onShare={() => { try { void share(advisorSnapshot(data!, result, ticket, crypto.randomUUID(), now)); } catch { setNotice("Source details changed. Run the search again before sharing."); } }} onPick={id => { setSelectedSelectionId(id); showConversation(); void evaluate("Why this pick?", id, true); }} />)}</div>{result.unavailable.length > 0 && <details className={styles.disclosure} open={result.tickets.length === 0}><summary>What limited this search · {result.unavailable.length}</summary><ul className={styles.reasons}>{result.unavailable.map((issue, index) => <li key={`${issue.code}:${index}`}>{issue.reason}{issue.count > 1 ? ` (${issue.count})` : ""}</li>)}</ul></details>}<p className={styles.muted} style={{ marginTop: 12 }}>Combined prices multiply recorded singles. Bookmakers may change prices, eligibility or settlement rules; these are not confirmed full-ticket quotes.</p></div>}
          {!result && !loading && data && <div className={styles.results}><p className={styles.muted}>{data.events.length} events · {rows.length} selections in the available evidence. <button type="button" className={styles.quiet} onClick={() => setView("explore")}>Explore and keep your picks →</button></p></div>}
        </section>}
        {view === "explore" && <section role="tabpanel" id="advisor-explore" aria-labelledby="advisor-tab-explore"><div className={styles.panelHead}><div><h2>The available evidence</h2><p>Keep selections for your search, or ask about their strengths and weaknesses.</p></div><span className={styles.count}>{visibleRows.length} selections</span></div>{overviewEvent ? <>{focusedEventId && <button type="button" className={styles.quiet} onClick={() => setFocusedEventId('')}>All events</button>}<EventOverview event={overviewEvent} now={now} /></> : browseEvents.length > 0 ? <details className={styles.eventBrowser} open={!focusedEventId}><summary>Games and events · {browseEvents.length}</summary><div className={styles.eventRows}>{browseEvents.map(event => <button type="button" key={`${event.sport}:${event.id}`} className={styles.eventRow} aria-label={`View stats for ${event.label}`} onClick={() => changeEventFilter(event.id)}><span className={styles.eventSport}>{event.sport}</span><span><strong>{event.label}</strong><small>{stamp(event.startsAt)} · {event.status === 'unknown' ? 'Status unavailable' : event.status}</small></span><span className={styles.eventCount}>{event.facts.length ? 'View stats' : 'View event'}<span aria-hidden="true"> ›</span></span></button>)}</div></details> : null}<div className={styles.dataList}>{visibleRows.slice(0, visibleLimit).map(({ event, selection }) => <SelectionCard key={`${event.sport}:${selection.id}`} event={event} selection={selection} now={now}>{selectionActions(selection)}</SelectionCard>)}</div>{visibleRows.length > visibleLimit && <button type="button" className={styles.button} style={{ marginTop: 14 }} onClick={() => setVisibleLimit(value => value + 40)}>Show next {Math.min(40, visibleRows.length - visibleLimit)} selections</button>}{!visibleRows.length && !loading && <div className={styles.empty}><h3>{overviewEvent ? "No published selections for this view." : "No matching selections."}</h3><p>{overviewEvent ? "The event statistics above remain available. Prices and predictions appear when their sources publish them." : "Choose a game above for its stats, or clear the filters to explore another selection."}</p>{hasFilters && <button type="button" className={styles.quiet} onClick={clearFilters}>Show all available data</button>}</div>}</section>}
        {view === "picks" && <section role="tabpanel" id="advisor-picks" aria-labelledby="advisor-tab-picks"><div className={styles.panelHead}><div><h2>Slide Picks</h2><p>Event research leans with the evidence for and against them. A pass is a useful result.</p></div></div><div className={styles.dataList}>{eventPicks.map(pick => {
          const event = events.find(event => event.id === pick.eventId && event.sport === pick.sport); if (!event) return null;
          const selection = event.selections.find(selection => selection.id === pick.selectionId);
          return <article key={`${pick.sport}:${pick.eventId}`} className={styles.dataCard}><div className={styles.dataHead}><div><span className={styles.eyebrow}>{event.sport} · {pick.status === "lean" ? "Research lean" : "Pass"}</span><h3>{selection?.label ?? event.label}</h3><small>{event.label} · {stamp(event.startsAt)}</small></div></div>{pick.status === "lean" && pick.probability != null && <p className={styles.muted} style={{ marginTop: 10 }}>Selection model: {(pick.probability * 100).toFixed(1)}% conditional on no push or void.</p>}<ul className={styles.reasons}>{(pick.status === "lean" ? pick.reasons.slice(0, 1) : pick.reasons).map((reason, index) => <li key={index}>{reason}</li>)}</ul>{pick.model && <><p className={styles.muted}>{pick.model.validation}</p><details className={styles.disclosure}><summary>What argues against this read</summary>{pick.model.limitations.map((reason, index) => <p key={index}>{reason}</p>)}<p>Model {pick.model.version} · {stamp(pick.model.asOf)}</p></details></>}{pick.reasonFactIds.length > 0 && <details className={styles.disclosure}><summary>Recorded supporting evidence</summary><dl>{event.facts.filter(fact => pick.reasonFactIds.includes(fact.id)).map(fact => <div key={fact.id}><dt>{fact.label}</dt><dd>{fact.value}<br /><small>{fact.source} · {stamp(fact.asOf)}</small></dd></div>)}</dl></details>}{selection && pick.status === "lean" && selectionActions(selection)}</article>;
        })}</div>{!eventPicks.length && !loading && <div className={styles.empty}><h3>No event research available.</h3><p>Choose another event or refresh the source data. We do not substitute a market favorite for a supported model lean.</p></div>}</section>}
        {data && <details className={styles.disclosure}><summary>Source coverage and limitations</summary><p>Evidence loaded {stamp(data.asOf)}. Refresh checks saved and public source data; it does not guarantee a newly posted bookmaker quote.</p><ul className={styles.reasons}>{data.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></details>}
      </div><aside ref={conversation} id="advisor-chat" className={styles.sidebar} aria-label="Research conversation"><div className={styles.panel}><div className={styles.assistantHeader}><span className={styles.assistantMark} aria-hidden="true">↗</span><h2>Talk it through</h2></div><p className={styles.assistantIntro}>Tell me the target, teams or kind of ticket you have in mind. I’ll work from the available evidence.</p>
        <div className={styles.chatHistory} role="log" aria-label="Assistant conversation">{messages.slice(-12).map((message, index) => <div className={styles.chatMessage} data-role={message.role} key={index}><small>{message.role === "user" ? "You" : "Slide"}</small>{message.text}</div>)}</div>
        <form className={styles.chatForm} onSubmit={event => { event.preventDefault(); if (question.trim()) void evaluate(question); }}><label className={styles.field}>What would you like to explore?<textarea ref={questionInput} value={question} onChange={event => setQuestion(event.target.value)} maxLength={2000} placeholder="Around +1000, fewer legs, keep my picks…" /></label><button type="submit" className={styles.primary} disabled={evaluating || loading || !data || !question.trim() || !validTarget || poolTooLarge}>{evaluating ? "Working…" : "Ask Slide ↗"}</button></form>
        {selected && <p className={styles.muted} style={{ marginTop: 12 }}>Discussing: {selected.selection.label}<button type="button" className={styles.quiet} onClick={() => setSelectedSelectionId("")}>Clear</button></p>}
        <div className={styles.promptChips}>{rows.length > 0 && constraints.maxLegs > 2 && <button type="button" disabled={evaluating || loading || !data || !validTarget || poolTooLarge} onClick={() => void evaluate("Use fewer legs")}>Fewer legs</button>}{selected && <button type="button" disabled={evaluating || loading || !data} onClick={() => void evaluate("What argues against this pick?", selectedSelectionId, true)}>What argues against it?</button>}</div>
        {analysis && <div className={styles.analysis}><AnalysisExplanation analysis={analysis} /></div>}
      </div><p className={styles.assistantFootnote}>Targets describe a payout, not a win probability. Individual models and their limits stay visible.</p></aside></div>
    </>}
    {notice && <div className={styles.noticeToast} role="status"><p>{notice}</p><button type="button" aria-label="Dismiss notification" onClick={() => setNotice("")}>×</button></div>}
    {shareText && <div ref={shareFallback} className={styles.panel}><label className={styles.field}>Copy your research ticket<textarea className={styles.shareText} readOnly value={shareText} onFocus={event => event.target.select()} /></label><button type="button" className={styles.quiet} onClick={() => setShareText("")}>Close</button></div>}
    <section className={`${styles.panel} ${styles.saved}`} aria-label="Saved research tickets" id="saved-research"><div className={styles.panelHead}><div><h2>Your saved research</h2><p>{storageMode === "account" ? "Account copies follow you between devices. Saved prices are historical snapshots." : storageMode === "loading" ? "Checking your account…" : hasSessionCopies ? "Some tickets are only in this open page. Share a copy before leaving." : "Device copies stay in this browser. Account sync is unavailable."}</p></div><span className={styles.count}>{saved.length}</span></div>{saved.length === 0 ? <p className={styles.muted}>Save a combination to keep its selections and recorded prices together.</p> : saved.map(ticket => <article className={styles.savedItem} key={ticket.id}><strong>{ticket.legs.length} legs · {ticket.book} · calculated {american(ticket.calculatedAmerican)}</strong><p>{ticket.legs.map(leg => leg.label).join(" + ")}</p><p>{synced.includes(ticket.id) ? "Account copy" : deviceSavedIds.includes(ticket.id) ? "This device only" : "This session only · share before leaving"} · saved {stamp(ticket.createdAt)} · historical quote snapshot</p><div className={styles.actions}><button type="button" className={styles.button} onClick={() => void share(ticket)}>Share research</button><button type="button" className={styles.button} disabled={removing.includes(ticket.id)} onClick={() => void removeSaved(ticket)}>{removing.includes(ticket.id) ? "Removing…" : "Remove"}</button></div></article>)}</section>
  </div>;
}

function SelectionCard({ event, selection, now, children }: { event: AdvisorEvent; selection: AdvisorSelection; now: number; children: React.ReactNode }) {
  const offers = [...selection.quotes].sort((a, b) => Number(advisorQuoteStatus(event, selection, b, now) === "fresh") - Number(advisorQuoteStatus(event, selection, a, now) === "fresh"));
  const current = offers.find(quote => advisorQuoteStatus(event, selection, quote, now) === "fresh");
  const model = selection.model;
  const currentModel = model?.status === "unvalidated" && Date.parse(model.asOf) <= now && (!model.validUntil || Date.parse(model.validUntil) > now);
  return <article className={styles.dataCard}><div className={styles.dataHead}><div><h3>{selection.label}</h3><small>{event.sport} · {event.label}</small><small>{marketLabel(selection.market)} · {stamp(event.startsAt)}</small></div><span className={styles.dataStatus}>{current ? "Current recorded quote" : offers.length ? "Expired / unavailable" : "No verified price"}</span></div><div className={styles.dataMeta}>{current && <span>{current.book} {american(current.american)}</span>}{model?.probability != null && currentModel ? <span>{(model.probability * 100).toFixed(1)}% selection model*</span> : <span>Model unavailable</span>}</div>{model?.probability != null && currentModel && <p className={styles.muted}>*Conditional on no push or void. {model.validation}</p>}{selection.basis === "research-only" && <p className={styles.muted}>Research threshold only; a sportsbook contract is not established.</p>}{children}<details className={styles.disclosure}><summary>Prices, reasons and source details</summary>{offers.length === 0 && <p>No exact recorded sportsbook offer. This selection cannot fill a priced target ticket.</p>}{offers.map(quote => <QuoteLine key={quote.id} event={event} selection={selection} quote={quote} now={now} />)}{[...event.warnings, ...selection.warnings, ...(model?.limitations ?? [])].map((warning, index) => <p key={index}>{warning}</p>)}{model && <p>Model {model.version} · {stamp(model.asOf)} · source {model.sourceId}</p>}<dl>{event.facts.map(fact => <div key={fact.id}><dt>{fact.label}</dt><dd>{fact.value}<br /><small>{fact.source} · {stamp(fact.asOf)}</small></dd></div>)}</dl></details></article>;
}

/** Event facts do not depend on a published betting market or model selection. */
function EventOverview({ event, now }: { event: AdvisorEvent; now: number }) {
  const teamFacts = new Map<string, Partial<Record<'home' | 'away', typeof event.facts[number]>>>();
  const otherFacts = event.facts.filter(fact => {
    const match = fact.id.split(':fact:')[1]?.match(/^(home|away):(.+)$/);
    if (!match) return true;
    const pair = teamFacts.get(match[2]) ?? {};
    pair[match[1] as 'home' | 'away'] = fact; teamFacts.set(match[2], pair); return false;
  });
  const facts = [...otherFacts, ...[...teamFacts.values()].flatMap(pair => [pair.home, pair.away].filter((fact): fact is typeof event.facts[number] => !!fact))];
  const sources = [...new Map(event.facts.map(fact => [`${fact.source}:${fact.asOf}`, { source: fact.source, at: fact.asOf }])).values()];
  const hasModel = event.selections.some(({ model }) => model?.status === "unvalidated" && model.probability != null
    && Number.isFinite(model.probability) && Date.parse(model.asOf) <= now && (!model.validUntil || Date.parse(model.validUntil) > now));
  const hasPrice = event.selections.some(selection => selection.quotes.some(quote => advisorQuoteStatus(event, selection, quote, now) === "fresh"));
  const status = { scheduled: "Scheduled", live: "Live", final: "Final", postponed: "Postponed", unknown: "Status unavailable" }[event.status];
  return <section className={`${styles.panel} ${styles.eventOverview}`} aria-label={`Event overview: ${event.label}`}>
    <div className={styles.panelHead}><div><span className={styles.eyebrow}>{event.sport} · Event overview</span><h3>{event.label}</h3></div><span className={styles.count}>{status}</span></div>
    <div className={styles.eventTimes}><p>Start: {event.startsAt ? <time dateTime={event.startsAt}>{stamp(event.startsAt)}</time> : "Time unavailable"}</p><p>Evidence: {event.evidenceAt ? <time dateTime={event.evidenceAt}>{stamp(event.evidenceAt)}</time> : "Time unavailable"}</p></div>
    {!hasModel && !hasPrice ? <p className={styles.notice}>No current model or priced selections are published for this event. Available event facts are shown below.</p>
      : !hasModel ? <p className={styles.notice}>No current model estimate is published for this event. Recorded event facts and available prices remain separate.</p>
      : !hasPrice ? <p className={styles.notice}>No current priced selections are available for this event. Model research and recorded event facts remain available.</p> : null}
    {event.facts.length > 0 ? <><dl className={styles.eventFacts}>{facts.map(fact => <div key={fact.id} className={fact.value.length > 55 ? styles.factWide : undefined}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}</dl>
      <details className={styles.disclosure}><summary>Statistic sources · {sources.length}</summary>{sources.map(({ source, at }) => <p key={`${source}:${at}`}>Source: {source} · {at ? <time dateTime={at}>{stamp(at)}</time> : 'Source time unavailable'}{sources.length > 1 && <small className={styles.eventFactSource}>{event.facts.filter(fact => fact.source === source && fact.asOf === at).map(fact => fact.label).join(', ')}</small>}</p>)}</details></>
      : <p className={styles.muted}>No additional event statistics were returned by the source.</p>}
    {event.warnings.length > 0 && <details className={styles.disclosure}><summary>Event coverage and limitations</summary>{event.warnings.map((warning, index) => <p key={index}>{warning}</p>)}</details>}
  </section>;
}

function QuoteLine({ event, selection, quote, now }: { event: AdvisorEvent; selection: AdvisorSelection; quote: AdvisorQuote; now: number }) {
  const status = advisorQuoteStatus(event, selection, quote, now);
  return <p className={`${styles.quote} ${status !== "fresh" ? styles.expired : ""}`}>{quote.book} {american(quote.american)} · {age(quote.quotedAt, now)} · {status}<br /><time dateTime={quote.quotedAt}>{quote.quotedAt}</time><br />Source {quote.sourceId}</p>;
}

function TicketCard({ ticket, data, target, now, saving, saved, onSave, onShare, onPick }: { ticket: AdvisorTicket; data: AdvisorData; target?: number; now: number; saving: boolean; saved: boolean; onSave: () => void; onShare: () => void; onPick: (id: string) => void }) {
  const expired = now >= Date.parse(ticket.expiresAt);
  const details = ticket.legs.map(leg => {
    const event = data.events.find(event => event.id === leg.eventId && event.sport === leg.sport);
    const selection = event?.selections.find(selection => selection.id === leg.selectionId);
    const quote = selection?.quotes.find(quote => quote.id === leg.quoteId);
    return { ...leg, event, selection, quote };
  });
  return <article className={styles.ticket} aria-label={`${ticket.legs.length}-leg ${ticket.book} candidate`}><div className={styles.ticketTop}><div><span className={styles.eyebrow}>{ticket.book} · {ticket.legs.length} legs</span><h3>{target ? `Near ${american(target)}` : "A combination to consider"}</h3><p>{expired ? "Quotes expired. Rebuild before saving." : `Oldest quote ${age(ticket.oldestQuotedAt, now)}`}</p></div><div><strong className={styles.odds}>{american(ticket.calculatedAmerican)}</strong><small className={styles.oddsLabel}>Calculated singles product</small></div></div><ul className={styles.legs}>{details.map(leg => <li className={styles.leg} key={leg.selectionId}><div><strong>{leg.selection?.label ?? "Selection unavailable"}</strong><span>{leg.sport} · {leg.event?.label ?? leg.eventId}</span><small>{leg.quote ? `${leg.quote.book} · ${age(leg.quote.quotedAt, now)}` : "Exact source quote unavailable"}</small><button type="button" className={styles.quiet} onClick={() => onPick(leg.selectionId)}>Discuss this pick</button></div><strong className={styles.legPrice}>{leg.quote ? american(leg.quote.american) : "—"}</strong></li>)}</ul><ul className={styles.reasons}>{ticket.rankReason.map((reason, index) => <li key={index}>{reason}</li>)}</ul><details className={styles.disclosure}><summary>Exact quote evidence and limitations</summary><p>Same-book recorded singles multiplied across separate events. This is not a sportsbook-confirmed parlay price. No joint win probability or profitability claim is established.</p>{details.map(leg => leg.event && leg.selection && leg.quote ? <QuoteLine key={leg.quote.id} event={leg.event} selection={leg.selection} quote={leg.quote} now={now} /> : null)}<p>Recheck after {stamp(ticket.expiresAt)} or if an event or market changes.</p></details><div className={styles.actions}>{saved ? <span className={styles.savedStatus}>✓ Saved</span> : <button type="button" className={styles.primary} disabled={expired || saving} onClick={onSave}>{saving ? "Saving…" : "Save research"}</button>}<button type="button" className={styles.button} disabled={expired} onClick={onShare}>Share</button></div></article>;
}
