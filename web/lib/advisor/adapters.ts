import type { AdvisorEvent, AdvisorFact, AdvisorModel, AdvisorQuote, AdvisorSelection } from "./types";
import type { Game, Pick, Slate } from "../types";
import type { ScheduleDay } from "../schedule";
import type { NhlSlate } from "../nhl/types";
import type { NflSlate } from "../nfl/types";
import type { Candidate } from "../quant/types";
import { buildCapture, type CrossSport, type StoredCapture } from "../quant/capture";
import { predictionRun, quoteSnapshot } from "../analysis";
import { changedGames, materialVerified } from "../material";
import { marketKey } from "../market";
import { nbaAnalysisMatchesSchedule } from "../nbaPersonalPicks";
import { evaluateNhlLine } from "../nhl/model";
import { gameMarketsForEvent, sameGameMarketEvent, type GameMarketEvent, type StoredGameMarketCapture } from "../markets/capture";

export const ADVISOR_VALIDATION = "Research estimate; prospective betting profitability has not been established.";
const stamp = (v: unknown) => typeof v === "string" ? Date.parse(v) : NaN;
const text = (v: unknown): v is string => typeof v === "string" && !!v.trim();
const number = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const probability = (v: unknown): v is number => number(v) && v >= 0 && v <= 1;
const price = (v: unknown): v is number => number(v) && Number.isInteger(v) && Math.abs(v) >= 100 && Math.abs(v) <= 1_000_000;
const norm = (v: string) => v.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, "");
export const advisorDate = (at: string | number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
export function validAdvisorDate(date: string) { return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(`${date}T12:00:00Z`)) && new Date(`${date}T12:00:00Z`).toISOString().slice(0, 10) === date; }
function fact(eventId: string, key: string, label: string, value: string, source: string, asOf: string | null): AdvisorFact { return { id: `${eventId}:fact:${key}`, label, value, source, asOf }; }
function status(value: string, startsAt: string | null, now: number): AdvisorEvent["status"] {
  const v = value.toLowerCase();
  if (["final", "off", "over", "post"].includes(v)) return "final";
  if (["live", "in", "crit"].includes(v)) return "live";
  if (["postponed", "ppd", "cancelled", "canceled", "suspended"].includes(v)) return "postponed";
  return ["scheduled", "pre", "fut"].includes(v) && stamp(startsAt) > now ? "scheduled" : "unknown";
}
function model(p: number | null, push: number | null, sourceId: string, version: string, asOf: string, kind: AdvisorModel["kind"], limitations: string[], state: AdvisorModel["status"] = "unvalidated"): AdvisorModel {
  return { probability: probability(p) ? p : null, pushProbability: probability(push) ? push : null, sourceId, version, asOf, kind,
    status: probability(p) && probability(push) && push < 1 && Number.isFinite(stamp(asOf)) && text(sourceId) && text(version) ? state : "unavailable", validation: ADVISOR_VALIDATION, limitations };
}
export function addResearchLean(event: AdvisorEvent): AdvisorEvent {
  const choices = event.selections.filter(s => s.market === "moneyline" && s.model?.status === "unvalidated" && (s.model.probability ?? 0) > .5).sort((a, b) => b.model!.probability! - a.model!.probability!);
  const winner = choices[0];
  return { ...event, lean: winner && (choices.length === 1 || winner.model!.probability !== choices[1].model!.probability)
    ? { selectionId: winner.id, basis: winner.model!.kind, reasonFactIds: event.facts.filter(f => f.source === winner.model!.sourceId).map(f => f.id) } : null };
}

/** No quotes are accepted without the exact dated publication and paired contract. */
export function nbaAdvisorEvents(slate: Slate | null, games: Game[], picks: Pick[], schedule: ScheduleDay, now: number): AdvisorEvent[] {
  const run = predictionRun(slate), snapshot = quoteSnapshot(slate), invalidated = changedGames(slate);
  const recorded = new Map(games.filter(g => g.slate_date === schedule.schedule_date).map(g => [g.game_id, g]));
  const scheduled = schedule.status === "verified" ? schedule.games : games.filter(g => g.slate_date === schedule.schedule_date).map(g => ({ ...g, start_utc: g.start_utc ?? "", status: "recorded" }));
  return scheduled.map(game => {
    const id = `NBA:${game.game_id}`, g = recorded.get(game.game_id);
    const exact = !!slate && slate.slate_date === schedule.schedule_date && nbaAnalysisMatchesSchedule(game, g);
    const source = run ?? `nba:${schedule.schedule_date}:unpublished`, asOf = run && Number.isFinite(stamp(run)) ? run : slate?.run_at ?? schedule.source_at;
    const event: AdvisorEvent = { id, sport: "NBA", label: `${game.away_name ?? game.away_abbr} at ${game.home_name ?? game.home_abbr}`, startsAt: game.start_utc || null,
      status: status(game.status, game.start_utc, now), evidenceAt: asOf, facts: [], selections: [], lean: null, warnings: [], aliases: [game.home_abbr, game.away_abbr, game.home_name ?? game.home_abbr, game.away_name ?? game.away_abbr] };
    if (!exact) event.warnings.push("No recorded model matches this date, team orientation and scheduled start.");
    if (exact && g && slate) {
      if (number(g.proj_home) && number(g.proj_away)) event.facts.push(fact(id, "score", "Recorded scoring estimate", `${game.away_abbr} ${g.proj_away.toFixed(1)} · ${game.home_abbr} ${g.proj_home.toFixed(1)}`, source, asOf));
      event.facts.push(fact(id, "sample", "Simulation sample", `${slate.n_sims.toLocaleString()} simulations; Monte Carlo precision is not model accuracy`, source, asOf));
      event.facts.push(fact(id, "through", "Recorded data through", slate.data_through ?? "Not recorded", source, asOf));
      const material = slate.meta?.material_by_game?.[game.game_id];
      const limits = ["The raw simulation estimate is used; sportsbook-blended probabilities are not a separate Slide forecast.", ...(materialVerified(material, now) ? [] : ["Current injury and lineup compatibility is not verified. This is recorded research."])];
      if (invalidated[game.game_id]) limits.push(invalidated[game.game_id]);
      const rows = picks.filter(p => p.game_id === game.game_id && p.slate_date === schedule.schedule_date && ["moneyline", "total", "team_total", "player", "spread"].includes(p.market));
      for (const p of rows) {
        const detail = p.extra, key = marketKey(p);
        const compatible = !!run && !!snapshot && p.prediction_run_id === run && p.quote_snapshot_id === snapshot && (!detail?.prediction_run_id || detail.prediction_run_id === run) && (!detail?.analysis_snapshot_id || detail.analysis_snapshot_id === snapshot);
        const m = model(compatible ? p.p_model : null, detail?.p_push ?? null, source, slate.model_version, asOf!, "recorded-model", limits, invalidated[game.game_id] ? "invalidated" : "unvalidated");
        m.runId = run ?? undefined; m.snapshotId = snapshot ?? undefined;
        const selection: AdvisorSelection = { id: `NBA:${key}:${run ?? "missing"}:${snapshot ?? "missing"}`, eventId: id, label: p.label, market: p.market as AdvisorSelection["market"], side: p.selection, line: p.line,
          participantId: p.athlete_id ?? undefined, stat: p.stat ?? undefined, basis: "research-only", model: m, quotes: [], warnings: [] };
        if (compatible && detail) for (const o of detail.offers) {
          if (!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(o.book_key) || !text(o.book) || !price(o.price) || !Number.isFinite(stamp(o.quoted_at)) || !Number.isFinite(stamp(o.fetched_at))
            || stamp(o.quoted_at) > stamp(o.fetched_at) || stamp(o.fetched_at) > now || stamp(o.fetched_at) - stamp(o.quoted_at) >= 1_200_000
            || o.prediction_run_id !== run || !text(o.quote_snapshot_id)) continue;
          const opposite = rows.find(other => other.market === p.market && other.athlete_id === p.athlete_id && other.stat === p.stat && other.selection === ({ home: "away", away: "home", over: "under", under: "over" } as Record<string, string>)[p.selection]
            && other.line === (p.market === "spread" && p.line != null ? -p.line : p.line));
          const pair = opposite?.extra?.offers.find(other => other.book_key === o.book_key && other.prediction_run_id === run && other.quote_snapshot_id === o.quote_snapshot_id && price(other.price)
            && Number.isFinite(stamp(other.quoted_at)) && Number.isFinite(stamp(other.fetched_at)) && stamp(other.quoted_at) <= stamp(other.fetched_at) && stamp(other.fetched_at) <= now
            && stamp(other.fetched_at) - stamp(other.quoted_at) < 1_200_000 && Math.abs(stamp(other.quoted_at) - stamp(o.quoted_at)) <= 60_000);
          if (!pair || !pair.quoted_at) continue;
          selection.quotes.push({ id: `${selection.id}:${o.book_key}:${o.quote_snapshot_id}`, bookKey: o.book_key, book: o.book, american: o.price, quotedAt: o.quoted_at!, capturedAt: o.fetched_at,
            sourceId: o.quote_snapshot_id, source: "recorded-nba", oppositeAmerican: pair.price, oppositeQuotedAt: pair.quoted_at, runId: run, snapshotId: o.quote_snapshot_id });
        }
        if (selection.quotes.length) selection.basis = "observed-market";
        event.selections.push(selection);
      }
      // Games can carry a valid frozen winner forecast even when no book market was captured.
      if (!event.selections.some(s => s.market === "moneyline")) for (const side of ["home", "away"] as const) {
        const m = model(run && probability(g.p_home_win) ? side === "home" ? g.p_home_win : 1 - g.p_home_win : null, 0, source, slate.model_version, asOf!, "recorded-model", limits, invalidated[game.game_id] ? "invalidated" : "unvalidated");
        m.runId = run ?? undefined; m.snapshotId = snapshot ?? undefined;
        event.selections.push({ id: `${id}:moneyline:${side}:${source}`, eventId: id, label: `${side === "home" ? game.home_name ?? game.home_abbr : game.away_name ?? game.away_abbr} to win`, market: "moneyline", side, line: null, basis: "research-only", model: m, quotes: [], warnings: [] });
      }
    }
    for (const side of ["home", "away"] as const) {
      const stats = "home_stats" in game ? game[`${side}_stats`] : undefined;
      if (stats?.record) event.facts.push(fact(id, `${side}:record`, `${game[`${side}_abbr`]} record`, stats.record, schedule.source ?? "Recorded schedule", schedule.source_at));
      for (const s of stats?.stats ?? []) event.facts.push(fact(id, `${side}:${s.label}`, `${game[`${side}_abbr`]} ${s.label}`, s.value, schedule.source ?? "Recorded schedule", schedule.source_at));
    }
    return addResearchLean(event);
  });
}

/** Standalone game quotes are source evidence, never a new forecast. Exact
 * contracts may retain their separately dated frozen model; new lines stay unmodeled. */
function attachGameMarketPrices(event: AdvisorEvent, identity: GameMarketEvent, captures: StoredGameMarketCapture[], now: number, scheduleEvents: GameMarketEvent[]): AdvisorEvent {
  if (!event.startsAt || !sameGameMarketEvent(identity, { home: identity.home, away: identity.away, startsAt: event.startsAt })) return event;
  const offers = gameMarketsForEvent(identity, captures, now, scheduleEvents);
  if (!offers.length) return event;
  const output = { ...event, startsAt: new Date(Math.min(stamp(event.startsAt), ...offers.map(offer => stamp(offer.startsAt)))).toISOString(), selections: event.selections.map(selection => ({ ...selection, quotes: [...selection.quotes], warnings: [...selection.warnings] })), warnings: [...event.warnings] };
  for (const offer of offers) {
    const market = offer.market === "h2h" ? "moneyline" : offer.market === "spreads" ? "spread" : "total";
    const known = output.selections.filter(selection => selection.market === market).flatMap(selection => selection.quotes.filter(quote => quote.bookKey === offer.bookKey).map(quote => ({ selection, quote })));
    // A later publication wins over an older independent capture. Conflicting
    // contracts at one provider time are withheld, never resolved by receipt age.
    if (known.some(({ quote }) => stamp(quote.quotedAt) > stamp(offer.quotedAt))) continue;
    const conflict = known.some(({ selection, quote }) => stamp(quote.quotedAt) === stamp(offer.quotedAt)
      && !offer.sides.some(side => side.selection === selection.side && side.line === selection.line && side.price === quote.american));
    for (const selection of output.selections) if (selection.market === market) {
      selection.quotes = selection.quotes.filter(quote => quote.bookKey !== offer.bookKey);
      if (!selection.quotes.length) selection.basis = "research-only";
    }
    if (conflict) { output.warnings.push(`${offer.book}: conflicting ${market} contracts at the same source time were withheld.`); continue; }
    for (const side of offer.sides) {
      const matches = output.selections.filter(selection => selection.market === market && selection.side === side.selection && selection.line === side.line);
      if (matches.length > 1) { output.warnings.push(`Ambiguous ${market} selection identity; independent quotes were withheld.`); continue; }
      let selection = matches[0];
      if (!selection) {
        const participant = side.selection === "home" ? identity.home : side.selection === "away" ? identity.away : "Game total";
        const label = market === "moneyline" ? `${participant} to win` : market === "spread" ? `${participant} ${side.line! > 0 ? "+" : ""}${side.line}` : `${participant} ${side.selection} ${side.line}`;
        selection = { id: `${event.id}:current:${market}:${side.selection}:${side.line ?? ""}`, eventId: event.id, label, market, side: side.selection, line: side.line,
          model: null, quotes: [], basis: "observed-market", warnings: [] };
        output.selections.push(selection);
      }
      const opposite = offer.sides.find(other => other.selection !== side.selection)!;
      selection.basis = "observed-market";
      selection.quotes.push({ id: `${selection.id}:${offer.captureId}:${offer.bookKey}`, bookKey: offer.bookKey, book: offer.book,
        american: side.price, quotedAt: offer.quotedAt, capturedAt: offer.capturedAt, sourceId: offer.captureId, source: "the-odds-api",
        oppositeAmerican: opposite.price, oppositeQuotedAt: offer.quotedAt });
      if (selection.model) selection.warnings.push("This quote was captured independently of the recorded model. Its price timestamp does not refresh the model or verify current input compatibility.");
    }
  }
  output.warnings.push("Game-market prices are independent recorded sportsbook captures. Frozen model times and source identities remain unchanged.");
  return addResearchLean(output);
}

export function attachNbaGameMarkets(events: AdvisorEvent[], schedule: ScheduleDay, captures: StoredGameMarketCapture[], now: number): AdvisorEvent[] {
  if (schedule.status !== "verified") return events;
  const identities: GameMarketEvent[] = schedule.games.map(game => ({ sport: "NBA", home: game.home_name || game.home_abbr, away: game.away_name || game.away_abbr, startsAt: game.start_utc, status: game.status }));
  return events.map(event => {
    const matches = schedule.games.filter(game => event.sport === "NBA" && event.id === `NBA:${game.game_id}`);
    if (matches.length !== 1) return event;
    const game = matches[0];
    return attachGameMarketPrices(event, { sport: "NBA", home: game.home_name || game.home_abbr, away: game.away_name || game.away_abbr, startsAt: game.start_utc, status: event.status }, captures, now, identities);
  });
}

export function attachNhlGameMarkets(events: AdvisorEvent[], slate: NhlSlate, captures: StoredGameMarketCapture[], now: number): AdvisorEvent[] {
  const identities: GameMarketEvent[] = slate.games.map(({ game }) => ({ sport: "NHL", home: game.home.name, away: game.away.name, startsAt: game.startTimeUTC, status: game.state }));
  return events.map(event => {
    const matches = slate.games.filter(row => event.sport === "NHL" && event.id === `NHL:${row.game.id}`);
    if (matches.length !== 1) return event;
    const { game } = matches[0];
    return attachGameMarketPrices(event, { sport: "NHL", home: game.home.name, away: game.away.name, startsAt: game.startTimeUTC, status: event.status }, captures, now, identities);
  });
}

export function nhlAdvisorEvents(slate: NhlSlate, now: number): AdvisorEvent[] {
  return slate.games.map(({ game, projection: p, unavailableReason, warnings }) => {
    const id = `NHL:${game.id}`, source = `${game.id}:${slate.generatedAt}`;
    const event: AdvisorEvent = { id, sport: "NHL", label: `${game.away.name} at ${game.home.name}`, startsAt: game.startTimeUTC, status: status(game.state, game.startTimeUTC, now), evidenceAt: slate.generatedAt,
      facts: [], selections: [], lean: null, aliases: [game.home.name, game.away.name, game.home.abbrev, game.away.abbrev], warnings: [...warnings, ...(unavailableReason ? [unavailableReason] : [])] };
    if (game.score) event.facts.push(fact(id, "score", "Official score", `${game.away.abbrev} ${game.score.away} · ${game.home.abbrev} ${game.score.home}`, slate.sources[0]?.url ?? "NHL official schedule", slate.sources[0]?.fetchedAt ?? slate.generatedAt));
    if (p) {
      event.facts.push(fact(id, "goals", "Expected regulation goals", `${game.away.abbrev} ${p.awayExpectedGoals.toFixed(2)} · ${game.home.abbrev} ${p.homeExpectedGoals.toFixed(2)}`, source, p.asOf));
      event.facts.push(fact(id, "sample", "Prior team games", `${game.away.abbrev} ${p.sample.awayGames} · ${game.home.abbrev} ${p.sample.homeGames}`, source, p.asOf));
      for (const side of ["home", "away"] as const) if (p.teamInputs?.[side]) {
        const input = p.teamInputs[side];
        event.facts.push(fact(id, `${side}:rates`, `${game[side].abbrev} shrunk rates`, `${input.goalsFor.toFixed(2)} goals for · ${input.goalsAgainst.toFixed(2)} against · ${input.shotsFor.toFixed(1)} shots for`, source, p.asOf));
      }
    }
    for (const side of ["home", "away"] as const) event.selections.push({ id: `nhl:${game.id}:${side}`, eventId: id, label: `${game[side].name} to win`, market: "moneyline", side, line: null, basis: "research-only", quotes: [], warnings: [],
      model: p ? model(p.moneyline[side === "home" ? "homeWin" : "awayWin"], 0, source, p.modelVersion, p.asOf, "research-baseline", [...p.limits, ...p.warnings, "The winner model has not established calibration against future sportsbook markets."]) : null });
    if (p) for (const player of p.players) for (const market of player.markets) {
      const line = Math.floor(market.mean) + .5;
      for (const side of ["over", "under"] as const) {
        const result = evaluateNhlLine(market.pmf, line, side);
        const limits = ["Illustrative threshold near the model mean; no recorded sportsbook line or price.", ...p.limits,
          ...(player.conditionalOnStarting ? ["Conditional on starting; goalie starter is unconfirmed."] : []), ...(player.lowSample ? ["Sparse player sample; prior assumptions have substantial weight."] : [])];
        event.selections.push({ id: `nhl:${game.id}:${player.playerId}:${market.stat}:${side}:${line}`, eventId: id, label: `${player.name} ${side} ${line} ${market.stat.replaceAll("_", " ")}`, market: "player", side, line,
          participantId: player.playerId, stat: market.stat, basis: "research-only", quotes: [], warnings: limits,
          model: model(result.win / (1 - result.push), result.push, source, p.modelVersion, p.asOf, "research-baseline", limits) });
      }
    }
    return addResearchLean(event);
  });
}

export function nflAdvisorEvents(slate: NflSlate, date: string, now: number): AdvisorEvent[] {
  return slate.games.filter(({ game }) => Number.isFinite(stamp(game.startsAt)) && advisorDate(game.startsAt) === date).map(({ game, projection, homeForm, awayForm, reason, markets = [] }) => {
    const id = `NFL:${game.id}`, source = slate.sources[0]?.url ?? "ESPN completed NFL scoreboards";
    const event: AdvisorEvent = { id, sport: "NFL", label: `${game.away.name} at ${game.home.name}`, startsAt: game.startsAt, status: game.status === "unavailable" ? "unknown" : game.status, evidenceAt: slate.generatedAt,
      facts: [], selections: [], lean: null, aliases: [game.home.name, game.away.name, game.home.abbr, game.away.abbr], warnings: ["NFL scoring summaries are descriptive research. A fitted win/cover/total probability model is not available.", ...(reason ? [reason] : [])] };
    for (const side of ["home", "away"] as const) {
      const form = side === "home" ? homeForm : awayForm;
      event.facts.push(fact(id, `${side}:form`, `${game[side].abbr} prior form`, `${form.games} completed games · ${form.scored.toFixed(1)} points scored · ${form.allowed.toFixed(1)} allowed per game`, source, slate.generatedAt));
      if (game[side].record) event.facts.push(fact(id, `${side}:record`, `${game[side].abbr} record`, game[side].record, source, slate.generatedAt));
    }
    if (projection) event.facts.push(fact(id, "scoring", "Descriptive scoring baseline", `${game.away.abbr} ${projection.awayPoints.toFixed(1)} · ${game.home.abbr} ${projection.homePoints.toFixed(1)}; no win probability implied`, source, slate.generatedAt));
    for (const offer of markets) for (const side of offer.sides) {
      // nflMarketsForGame rebuilds captures from retained provider evidence and requires exact kickoff/orientation.
      if (norm(offer.home) !== norm(game.home.name) || norm(offer.away) !== norm(game.away.name) || stamp(offer.startsAt) !== stamp(game.startsAt)
        || !price(side.price) || !Number.isFinite(stamp(offer.quotedAt)) || !Number.isFinite(stamp(offer.capturedAt)) || stamp(offer.capturedAt) > now || stamp(offer.quotedAt) > stamp(offer.capturedAt)
        || !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(offer.bookKey) || !text(offer.book) || !text(offer.captureId)) continue;
      const market = offer.market === "h2h" ? "moneyline" : offer.market === "spreads" ? "spread" : "total";
      const selectionId = `${id}:${market}:${side.selection}:${side.line ?? ""}`;
      let selection = event.selections.find(s => s.id === selectionId);
      if (!selection) { selection = { id: selectionId, eventId: id, label: `${side.selection === "home" || side.selection === "away" ? game[side.selection].name : "Game total"} ${market === "moneyline" ? "to win" : `${side.selection === "over" || side.selection === "under" ? side.selection + " " : ""}${side.line}`}`, market, side: side.selection, line: side.line, basis: "observed-market", model: null, quotes: [], warnings: [] }; event.selections.push(selection); }
      const opposite = offer.sides.find(s => s.selection !== side.selection);
      selection.quotes.push({ id: `${selectionId}:${offer.captureId}:${offer.bookKey}`, bookKey: offer.bookKey, book: offer.book, american: side.price, quotedAt: offer.quotedAt, capturedAt: offer.capturedAt,
        sourceId: offer.captureId, source: "the-odds-api", oppositeAmerican: opposite?.price, oppositeQuotedAt: offer.quotedAt });
    }
    return event;
  });
}

/** Reconstruct quote contracts from retained provider responses; saved offered prices are never trusted. */
export function verifiedCrossCapture(value: unknown, sport: CrossSport, now: number): StoredCapture | null {
  if (!value || typeof value !== "object") return null;
  const row = value as StoredCapture, r = row.report;
  if (!text(row.id) || !/^[a-f0-9]{64}$/.test(row.id) || !r || r.schema !== "slide-market-capture-v1" || r.sport !== sport || r.source !== "the-odds-api" || !/^[a-f0-9]{64}$/.test(r.sourceSha256)
    || !Array.isArray(r.estimates) || r.estimates.length > 1_000 || !Array.isArray(r.offers) || !Array.isArray(r.sourceEvents)
    || !Number.isFinite(stamp(row.created_at)) || !Number.isFinite(stamp(r.computedAt)) || stamp(row.created_at) > now || stamp(r.computedAt) > stamp(row.created_at) || stamp(r.receivedAt) > stamp(row.created_at) || stamp(row.created_at) - stamp(r.computedAt) > 120_000
    || !Number.isFinite(stamp(r.scheduledFor)) || stamp(r.scheduledFor) > stamp(r.receivedAt) + 1_000 || stamp(r.receivedAt) - stamp(r.scheduledFor) > 4 * 3_600_000) return null;
  const estimates = r.estimates.filter(c => c && c.sport === sport && text(c.id) && text(c.eventId) && text(c.participant) && text(c.selection) && text(c.modelVersion) && text(c.predictionId)
    && Number.isFinite(stamp(c.asOf)) && stamp(c.asOf) <= stamp(r.computedAt) + 1_000 && Number.isFinite(stamp(c.startsAt)) && Array.isArray(c.passReasons) && c.passReasons.every(x => typeof x === "string"));
  if (estimates.length !== r.estimates.length || new Set(estimates.map(c => c.id)).size !== estimates.length) return null;
  try {
    // Legacy capture hashes were calculated before JSONB reordered keys. Rebuilding
    // every offer from the original response validates the semantic evidence without
    // falsely rejecting that documented storage round-trip.
    const rebuilt = buildCapture(sport, estimates, r.sourceEvents, r.receivedAt, r.scheduledFor, stamp(r.computedAt));
    return { ...row, report: { ...r, offers: rebuilt.offers.filter(o => stamp(o.quotedAt) <= stamp(row.created_at)) } };
  } catch { return null; }
}

function candidateModel(c: Candidate, sourceId = c.predictionId): AdvisorModel {
  const reasons = c.passReasons.filter(r => r !== "No verified sportsbook price is attached.");
  return { ...model(c.pModel, c.pPush, sourceId, c.modelVersion, c.asOf, c.sport === "NHL" ? "research-baseline" : "recorded-model",
    [ADVISOR_VALIDATION, ...reasons, ...(c.modelStability ? [c.modelStability.meaning] : [])], reasons.length ? "unavailable" : "unvalidated"), runId: c.predictionId };
}
export function ufcAdvisorEvents(candidates: Candidate[], now: number): AdvisorEvent[] {
  const events = new Map<string, AdvisorEvent>();
  for (const c of candidates) {
    const id = `UFC:${c.eventId}`;
    let event = events.get(id);
    if (!event) { event = { id, sport: "UFC", label: c.event, startsAt: c.startsAt, status: stamp(c.startsAt) > now ? "scheduled" : "unknown", evidenceAt: c.asOf, facts: [], selections: [], lean: null, warnings: [], aliases: [] }; events.set(id, event); }
    event.aliases!.push(c.participant);
    const m = candidateModel(c);
    if (c.ufcQuality) event.facts.push(fact(id, `${c.selection}:sample`, `${c.participant} forecast sample`, `${c.ufcQuality.minimumPriorBouts} minimum prior bouts across this matchup · ${c.ufcQuality.unusualInputs === 999 ? 'model diagnostics unavailable' : `${c.ufcQuality.unusualInputs} unusual inputs`}`, m.sourceId, c.asOf));
    if (c.modelContext) try { const context = JSON.parse(c.modelContext); if (Array.isArray(context.facts)) for (const [i, value] of context.facts.entries()) event.facts.push(fact(id, `${c.selection}:evidence:${i}`, "Recorded fighter evidence", typeof value === "string" ? value : JSON.stringify(value), m.sourceId, c.asOf)); if (Array.isArray(context.limitations)) m.limitations.push(...context.limitations.filter((v: unknown) => typeof v === "string")); } catch { /* Optional descriptive packet; never a probability input. */ }
    event.selections.push({ id: c.id, eventId: id, label: c.label, market: "moneyline", side: c.selection, line: null, participantId: c.participantId, basis: "research-only", model: m, quotes: [], warnings: [] });
  }
  return [...events.values()].map(addResearchLean);
}

/** Freeze both outcomes to one capture. Never attach new prices to a different live forecast. */
export function attachCrossCaptures(events: AdvisorEvent[], captures: StoredCapture[], sport: CrossSport, now: number, selectedDate?: string): AdvisorEvent[] {
  const output = new Map(events.map(e => [e.id, { ...e, facts: [...e.facts], selections: [...e.selections], warnings: [...e.warnings] }]));
  const covered = new Set<string>();
  for (const row of [...captures].sort((a, b) => stamp(b.created_at) - stamp(a.created_at))) {
    const report = row.report;
    for (const rawEventId of new Set(report.estimates.map(c => c.eventId))) {
      const id = `${sport}:${rawEventId}`;
      if (covered.has(id)) continue;
      const pair = report.estimates.filter(c => c.eventId === rawEventId && c.market === "moneyline" && c.line === null);
      if (pair.length !== 2 || new Set(pair.map(c => c.selection)).size !== 2 || new Set(pair.map(c => norm(c.participant))).size !== 2) continue;
      if (selectedDate && pair.some(c => !c.startsAt || advisorDate(c.startsAt) !== selectedDate)) continue;
      const offers = report.offers.filter(o => pair.some(c => c.id === o.candidateId));
      if (!offers.length) continue;
      let event = output.get(id);
      if (event && pair.some(c => stamp(c.startsAt) !== stamp(event!.startsAt) || !event!.aliases?.some(alias => norm(alias) === norm(c.participant)))) { event.warnings.push("A saved capture no longer matches this event's start or participants and was withheld."); continue; }
      if (!event) {
        // Retained historical captures are explorable, never a substitute current schedule.
        if (!selectedDate || stamp(pair[0].startsAt) > now) continue;
        event = { id, sport, label: pair.map(c => c.participant).join(" vs "), startsAt: pair[0].startsAt, status: "unknown", evidenceAt: report.computedAt, facts: [], lean: null, selections: [], warnings: ["Retained capture; current event status is unavailable."], aliases: pair.map(c => c.participant) }; output.set(id, event);
      }
      covered.add(id);
      const currentUnsupported = sport === "UFC" && event.selections.some(s => s.market === "moneyline" && s.model && s.model.status !== "unvalidated");
      event.selections = event.selections.filter(s => s.market !== "moneyline");
      // Use the earliest provider/schedule cutoff; a card-level UFC start must not extend a quoted contract.
      event.startsAt = new Date(Math.min(stamp(event.startsAt), ...offers.map(o => stamp(o.cutoffAt) + 120_000))).toISOString();
      for (const c of pair) {
        const m = candidateModel(c, row.id); m.snapshotId = row.id;
        if (currentUnsupported) { m.status = "unavailable"; m.limitations.push("Current fighter inputs do not support a forecast. The historical estimate is retained for audit, not a current research pick."); }
        const selection: AdvisorSelection = { id: `${c.id}:capture:${row.id}`, eventId: id, label: c.label, market: "moneyline", side: c.selection, line: null, participantId: c.participantId,
          basis: "observed-market", model: m, quotes: [], warnings: [] };
        for (const o of offers.filter(o => o.candidateId === c.id)) if (price(o.price) && price(o.oppositePrice) && text(o.book) && /^[a-z0-9][a-z0-9_-]{0,79}$/.test(o.bookKey)) selection.quotes.push({
          id: `${selection.id}:${o.bookKey}`, bookKey: o.bookKey, book: o.book, american: o.price, quotedAt: o.quotedAt, capturedAt: row.created_at, sourceId: row.id, source: "the-odds-api",
          oppositeAmerican: o.oppositePrice, oppositeQuotedAt: o.quotedAt, runId: c.predictionId, snapshotId: row.id });
        event.selections.push(selection);
        event.facts.push(fact(id, `capture:${c.selection}`, `${c.participant} captured forecast`, probability(c.pModel) ? `${(100 * c.pModel).toFixed(1)}% conditional on no push/void; ${c.modelVersion}` : "Probability unavailable", row.id, c.asOf));
      }
      event.warnings.push("Winner estimate and quotes retain their captured forecast identity; newer unpriced estimates are not substituted.");
    }
  }
  return [...output.values()].map(addResearchLean);
}
