import { americanToDecimal, decimalToAmerican } from "../odds";
import type { AdvisorConstraints, AdvisorEvent, AdvisorEventPick, AdvisorModel, AdvisorQuote, AdvisorSearch, AdvisorSelection, AdvisorSport, AdvisorTicket } from "./types";

export const ADVISOR_QUOTE_AGE_MS = 20 * 60_000;
export const ADVISOR_MAX_SEARCH_NODES = 100_000;
const sports: AdvisorSport[] = ["NBA", "NHL", "NFL", "UFC"];
const stamp = (value: string | null | undefined) => Date.parse(value ?? "");
const eventKey = (event: AdvisorEvent) => `${event.sport}:${event.id}`;
const validPrice = (value: number) => Number.isInteger(value) && Math.abs(value) >= 100 && Math.abs(value) <= 1_000_000;
const nonempty = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
function validContract(selection: AdvisorSelection): boolean {
  if (!nonempty(selection.side)) return false;
  if (selection.market === "moneyline") return selection.line === null;
  if (!Number.isFinite(selection.line) || Math.abs(selection.line!) > 1_000_000) return false;
  if (selection.market === "spread") return ["home", "away"].includes(selection.side);
  if (selection.market === "total") return ["over", "under"].includes(selection.side);
  if (selection.market === "team_total") return ["home_over", "home_under", "away_over", "away_under"].includes(selection.side);
  return selection.market === "player" && ["over", "under"].includes(selection.side) && nonempty(selection.participantId) && nonempty(selection.stat);
}

export function defaultAdvisorConstraints(selected: AdvisorSport[] = [...sports]): AdvisorConstraints {
  return { sports: [...selected], minAmerican: 400, maxAmerican: 14_000, minLegs: 2, maxLegs: 8, count: 6 };
}

export function advisorEventOpen(event: AdvisorEvent, now: number): boolean {
  return event.status === "scheduled" && Number.isFinite(stamp(event.startsAt)) && stamp(event.startsAt) > now + 120_000;
}

/** Eligibility is computed from original source times, never a UI freshness flag. */
export function advisorQuoteStatus(event: AdvisorEvent, selection: AdvisorSelection, quote: AdvisorQuote, now = Date.now()): "fresh" | "stale" | "closed" | "invalid" {
  if (!advisorEventOpen(event, now)) return "closed";
  if (selection.eventId !== event.id || selection.basis !== "observed-market" || !nonempty(selection.id) || !validContract(selection)
    || !nonempty(quote.id) || !nonempty(quote.sourceId) || !nonempty(quote.book)
    || !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(quote.bookKey) || !validPrice(quote.american)
    || !["the-odds-api", "recorded-nba"].includes(quote.source)) return "invalid";
  const at = stamp(quote.quotedAt), captured = stamp(quote.capturedAt);
  if (![at, captured, now].every(Number.isFinite) || at > now || captured > now || captured < at) return "invalid";
  return now - at >= ADVISOR_QUOTE_AGE_MS ? "stale" : "fresh";
}

function usableModel(model: AdvisorModel | null, now: number): model is AdvisorModel & { probability: number; pushProbability: number } {
  return !!model && model.status === "unvalidated" && ["recorded-model", "research-baseline"].includes(model.kind)
    && nonempty(model.sourceId) && nonempty(model.version) && nonempty(model.validation)
    && Number.isFinite(stamp(model.asOf)) && stamp(model.asOf) <= now
    && (model.validUntil == null || Number.isFinite(stamp(model.validUntil)) && stamp(model.validUntil) > now)
    && typeof model.probability === "number" && Number.isFinite(model.probability) && model.probability >= 0 && model.probability <= 1
    && typeof model.pushProbability === "number" && Number.isFinite(model.pushProbability) && model.pushProbability >= 0 && model.pushProbability < 1;
}

/** Research winner leans are independent of prices and requested payout. */
export function rankEventPicks(events: AdvisorEvent[], now = Date.now()): AdvisorEventPick[] {
  return [...events].sort((a, b) => compare(eventKey(a), eventKey(b))).map(event => {
    const pass = (reason: string): AdvisorEventPick => ({ eventId: event.id, sport: event.sport, selectionId: null,
      status: "pass", basis: null, probability: null, pushProbability: null, probabilityMeaning: null, model: null, reasonFactIds: [], reasons: [reason] });
    if (!advisorEventOpen(event, now)) return pass("Pregame research selections are closed or the start time is unknown.");
    const choices = event.selections.filter(selection => selection.eventId === event.id && selection.market === "moneyline" && validContract(selection) && usableModel(selection.model, now))
      .sort((a, b) => b.model!.probability! - a.model!.probability! || compare(a.id, b.id));
    if (!choices.length) return pass(event.lean?.basis === "market-favorite"
      ? "A market favorite is available, but no supported Slide model pick is available."
      : "No current supported winner model is available; this event remains open for research and personal picks.");
    if (choices.length !== 2) return pass("A complete supported two-way winner estimate is unavailable.");
    if (new Set(choices.map(choice => choice.id)).size !== 2 || new Set(choices.map(choice => choice.side)).size !== 2)
      return pass("The winner estimates do not identify two distinct outcomes.");
    const selection = choices[0], model = selection.model!;
    if (model.probability! <= .5 || choices[1]?.model?.probability === model.probability) return pass("The available model does not support a distinct winner lean.");
    // A pair from incompatible frozen runs is not one coherent event forecast.
    if (choices.some(choice => choice.model!.version !== model.version || choice.model!.kind !== model.kind
      || choice.model!.sourceId !== model.sourceId || stamp(choice.model!.asOf) !== stamp(model.asOf)
      || choice.model!.runId !== model.runId || choice.model!.snapshotId !== model.snapshotId)) return pass("The available winner estimates do not share one frozen model identity.");
    if (choices.length > 2 || choices.length === 2 && (Math.abs(choices[0].model!.probability! + choices[1].model!.probability! - 1) > .0001
      || Math.abs(choices[0].model!.pushProbability! - choices[1].model!.pushProbability!) > .0001)) return pass("The winner estimates do not form a coherent two-way model.");
    const factIds = new Set(event.facts.map(fact => fact.id));
    return { eventId: event.id, sport: event.sport, selectionId: selection.id, status: "lean", basis: model.kind,
      probability: model.probability, pushProbability: model.pushProbability, probabilityMeaning: "conditional-on-no-push", model,
      reasonFactIds: event.lean?.selectionId === selection.id ? event.lean.reasonFactIds.filter(id => factIds.has(id)) : [],
      reasons: [`The ${model.kind === "research-baseline" ? "research baseline" : "recorded model"} favors ${selection.label}.`, model.validation, ...model.limitations] };
  });
}

function constraintError(q: AdvisorConstraints): string | null {
  if (!Array.isArray(q.sports) || !q.sports.length || q.sports.some(sport => !sports.includes(sport))) return "Choose at least one supported sport.";
  if (![q.minAmerican, q.maxAmerican].every(value => Number.isFinite(value) && value >= 100 && value <= 100_000)
    || q.minAmerican > q.maxAmerican || q.preferredAmerican != null && (!Number.isFinite(q.preferredAmerican) || q.preferredAmerican < 100 || q.preferredAmerican > 100_000))
    return "Use an explicit American-odds range from +100 through +100000, with the minimum no higher than the maximum.";
  if (![q.minLegs, q.maxLegs, q.count].every(Number.isInteger) || q.minLegs < 2 || q.maxLegs > 8 || q.minLegs > q.maxLegs || q.count < 1 || q.count > 6)
    return "Choose two to eight legs and one to six results.";
  if (q.stake != null && (!Number.isFinite(q.stake) || q.stake <= 0 || q.stake > 1_000_000)) return "Enter a positive stake no larger than 1000000 for payout arithmetic.";
  for (const field of [q.eventIds, q.selectionIds, q.excludedSelectionIds, q.lockedSelectionIds]) {
    if (field != null && (!Array.isArray(field) || field.length > 1_000 || field.some(id => !nonempty(id) || id.length > 500))) return "Selection and event filters must contain valid identifiers.";
  }
  if (q.bookKey != null && !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(q.bookKey)) return "Choose a known canonical bookmaker.";
  return null;
}

type PricedLeg = { event: AdvisorEvent; selection: AdvisorSelection; quote: AdvisorQuote; decimal: number };
type RankedTicket = { ticket: AdvisorTicket; distance: number; agreement: number; freshness: number; key: string };
const rank = (a: RankedTicket, b: RankedTicket) => a.distance - b.distance || b.agreement - a.agreement
  || a.ticket.legs.length - b.ticket.legs.length || b.freshness - a.freshness || compare(a.key, b.key);

/** Search recorded, exact single markets. Price products are not sportsbook
 * ticket quotes, and probabilities never enter the payout arithmetic. */
export function searchAdvisor(events: AdvisorEvent[], constraints: AdvisorConstraints, now = Date.now()): AdvisorSearch {
  const result: AdvisorSearch = { asOf: new Date(now).toISOString(), constraints, status: "unavailable", tickets: [], unavailable: [],
    search: { visited: 0, complete: true }, explanationFacts: [] };
  const issue = (code: string, reason: string, count = 1) => {
    const old = result.unavailable.find(row => row.code === code); if (old) old.count += count; else result.unavailable.push({ code, reason, count });
  };
  const invalid = constraintError(constraints);
  if (invalid) { result.status = "invalid"; issue("invalid_constraints", invalid); return result; }
  const locks = new Set(constraints.lockedSelectionIds ?? []), excluded = new Set(constraints.excludedSelectionIds ?? []);
  if (locks.size > constraints.maxLegs || [...locks].some(id => excluded.has(id))) {
    result.status = "invalid"; issue("conflicting_locks", "Locked selections conflict with exclusions or exceed the maximum leg count."); return result;
  }
  const eventCounts = new Map<string, number>(), selectionCounts = new Map<string, number>();
  for (const event of events) {
    eventCounts.set(eventKey(event), (eventCounts.get(eventKey(event)) ?? 0) + 1);
    for (const selection of event.selections) selectionCounts.set(selection.id, (selectionCounts.get(selection.id) ?? 0) + 1);
  }
  const included = events.filter(event => constraints.sports.includes(event.sport)
    && (!constraints.eventIds || constraints.eventIds.includes(event.id) || constraints.eventIds.includes(eventKey(event))));
  const lockedEvents = new Set<string>();
  for (const id of locks) {
    const event = included.find(event => event.selections.some(selection => selection.id === id));
    if (!event || selectionCounts.get(id) !== 1 || eventCounts.get(eventKey(event)) !== 1) {
      result.status = "invalid"; issue("missing_lock", "A locked selection is missing, ambiguous, or excluded by the event/sport filters. Update the lock explicitly."); return result;
    }
    if (lockedEvents.has(eventKey(event))) { result.status = "invalid"; issue("same_event_locks", "Two locked selections belong to the same event. This builder supports one leg per event."); return result; }
    lockedEvents.add(eventKey(event));
  }
  const byBook = new Map<string, PricedLeg[]>();
  for (const event of [...included].sort((a, b) => compare(eventKey(a), eventKey(b)))) {
    if (eventCounts.get(eventKey(event)) !== 1) { issue("ambiguous_event", "Duplicate event identities were excluded."); continue; }
    for (const selection of [...event.selections].sort((a, b) => compare(a.id, b.id))) {
      if (excluded.has(selection.id) || constraints.selectionIds && !constraints.selectionIds.includes(selection.id) && !locks.has(selection.id)) continue;
      if (selectionCounts.get(selection.id) !== 1 || selection.eventId !== event.id) { issue("ambiguous_selection", "Duplicate or mismatched selections were excluded."); continue; }
      if (!selection.quotes.length) issue("unpriced", "Some selections have research evidence but no recorded sportsbook price.");
      const books = new Map<string, AdvisorQuote[]>();
      for (const quote of selection.quotes) {
        if (constraints.bookKey && quote.bookKey !== constraints.bookKey) continue;
        const state = advisorQuoteStatus(event, selection, quote, now);
        if (state !== "fresh") { issue(state, state === "stale" ? "Old quotes remain visible for research but cannot price a new target ticket."
          : state === "closed" ? "Started, near-start, postponed, or unknown-time events cannot enter a new target ticket." : "Invalid quote provenance or unsupported market evidence was excluded."); continue; }
        books.set(quote.bookKey, [...(books.get(quote.bookKey) ?? []), quote]);
      }
      for (const [book, offers] of books) {
        offers.sort((a, b) => stamp(b.quotedAt) - stamp(a.quotedAt) || stamp(b.capturedAt) - stamp(a.capturedAt) || compare(a.id, b.id));
        const latest = offers[0];
        if (offers.some(quote => quote.quotedAt === latest.quotedAt && quote.american !== latest.american)) { issue("ambiguous_quote", "Conflicting prices with the same book and quote time were excluded."); continue; }
        byBook.set(book, [...(byBook.get(book) ?? []), { event, selection, quote: latest, decimal: americanToDecimal(latest.american) }]);
      }
    }
  }
  const leans = new Set(rankEventPicks(included, now).filter(pick => pick.status === "lean").map(pick => pick.selectionId));
  const minimum = americanToDecimal(constraints.minAmerican), maximum = americanToDecimal(constraints.maxAmerican);
  const preferred = constraints.preferredAmerican == null ? null : americanToDecimal(constraints.preferredAmerican);
  const best: RankedTicket[] = []; let compatibleBooks = 0;
  for (const [bookKey, pool] of [...byBook].sort(([a], [b]) => compare(a, b))) {
    const fixed = pool.filter(leg => locks.has(leg.selection.id));
    if (fixed.length !== locks.size) continue;
    const distinctEvents = new Set(pool.map(leg => eventKey(leg.event)));
    if (distinctEvents.size < constraints.minLegs) continue;
    compatibleBooks++;
    const available = pool.filter(leg => !lockedEvents.has(eventKey(leg.event)))
      .sort((a, b) => compare(eventKey(a.event), eventKey(b.event)) || compare(a.selection.id, b.selection.id));
    const save = (legs: PricedLeg[], decimal: number) => {
      if (decimal < minimum - 1e-10 || decimal > maximum + 1e-10) return;
      const ordered = [...legs].sort((a, b) => compare(eventKey(a.event), eventKey(b.event)) || compare(a.selection.id, b.selection.id));
      const key = JSON.stringify([bookKey, ordered.map(leg => [eventKey(leg.event), leg.selection.id, leg.quote.id])]);
      const oldest = Math.min(...legs.map(leg => stamp(leg.quote.quotedAt)));
      const expires = Math.min(...legs.flatMap(leg => [stamp(leg.quote.quotedAt) + ADVISOR_QUOTE_AGE_MS, stamp(leg.event.startsAt) - 120_000]));
      const agreement = legs.filter(leg => leans.has(leg.selection.id)).length / legs.length;
      const rankReason = [preferred == null ? "Within your requested calculated-odds range." : "Ranked by distance to your preferred calculated odds.",
        "Tie-breaks use supported research-lean agreement, fewer legs, and quote freshness.",
        "Calculated from recorded singles at one book; no full-ticket price or joint win probability is verified."];
      const ticket: AdvisorTicket = { id: key, bookKey, book: ordered[0].quote.book, legs: ordered.map(leg => ({ eventId: leg.event.id,
        sport: leg.event.sport, selectionId: leg.selection.id, quoteId: leg.quote.id })), calculatedDecimal: decimal,
        calculatedAmerican: decimalToAmerican(decimal), oldestQuotedAt: new Date(oldest).toISOString(), expiresAt: new Date(expires).toISOString(),
        pricingBasis: "same-book-single-price-product", fullTicketQuote: null, targetMatch: true, rankReason };
      if (constraints.stake != null) { ticket.allWinReturn = constraints.stake * decimal; ticket.allWinProfit = constraints.stake * (decimal - 1); }
      best.push({ ticket, distance: preferred == null ? 0 : Math.abs(Math.log(decimal / preferred)), agreement, freshness: oldest, key });
      best.sort(rank); if (best.length > constraints.count) best.pop();
    };
    const visit = (offset: number, chosen: PricedLeg[], decimal: number, used: Set<string>) => {
      if (chosen.length >= constraints.minLegs) save(chosen, decimal);
      if (chosen.length === constraints.maxLegs || decimal > maximum + 1e-10) return;
      for (let i = offset; i < available.length; i++) {
        if (result.search.visited >= ADVISOR_MAX_SEARCH_NODES) { result.search.complete = false; return; }
        result.search.visited++;
        const leg = available[i], event = eventKey(leg.event);
        if (used.has(event) || decimal * leg.decimal > maximum + 1e-10) continue;
        visit(i + 1, [...chosen, leg], decimal * leg.decimal, new Set([...used, event]));
        if (!result.search.complete) return;
      }
    };
    visit(0, fixed, fixed.reduce((product, leg) => product * leg.decimal, 1), new Set(lockedEvents));
    if (!result.search.complete) break;
  }
  result.tickets = best.map(row => row.ticket);
  if (!compatibleBooks) issue(locks.size ? "unpriced_lock" : "insufficient_same_book", locks.size
    ? "No one book has fresh prices for every locked selection and enough distinct events. Locks were preserved; no ticket was substituted."
    : "There are not enough eligible distinct-event selections at one book for this request.");
  if (!result.search.complete) issue("search_limited", "The search reached its 100000-node limit. Results are the best found within the bounded search, not proof of a global optimum.");
  if (compatibleBooks && !result.tickets.length) issue("no_target_match", result.search.complete
    ? "No calculated ticket matched the exact requested bounds. The target and locks were not relaxed."
    : "No matching ticket was found before the search limit; other combinations may exist.");
  result.status = result.tickets.length ? "ready" : compatibleBooks ? "no-match" : "unavailable";
  result.explanationFacts = [
    { id: "advisor:range", label: "Requested calculated odds", value: `+${constraints.minAmerican} to +${constraints.maxAmerican}`, source: "User constraints", asOf: result.asOf },
    { id: "advisor:search", label: "Search coverage", value: `${result.search.visited} nodes; ${result.search.complete ? "complete" : "bounded search incomplete"}; ${result.tickets.length} returned tickets`, source: "Deterministic Slide calculation", asOf: result.asOf },
    { id: "advisor:pricing", label: "Price evidence", value: "Same-book recorded single-price products only. No confirmed full-ticket quote, calibrated joint probability, EV, or staking recommendation.", source: "Slide pricing contract", asOf: result.asOf },
  ];
  return result;
}
