import "server-only";

import { freshQuote, pickAtOffer } from "../market";
import { hasStarted, isPriceable } from "../board";
import { getGames, getPicksForGames, getSimPack, getTopPicks } from "../data";
import { american, tipTime } from "../format";
import { conflicts, legLabel, sameLeg, statName, type Leg, type Market } from "../legs";
import { americanToDecimal, decimalToAmerican, parseOdds } from "../odds";
import { decodePack, type SimPack } from "../simpack";
import { legFromPick, matchPick, priceSlip, ticketEV, type SlipLeg, type Teams } from "../slip";
import { packFitsRun } from "../slipData";
import type { Game, Pick } from "../types";
import { belongsToTeam, playerTeam, resolveTeam, sameTeam, teamName } from "../teams";
import { validTicketQuote, type TicketQuote } from "../ticketQuote";
import { payoutTarget, type PayoutTarget } from "./intent";

// Everything the assistant says about a price comes out of these functions:
// the slate's priced legs (book price, model, market, blended chance, EV) and
// the games' simulations for anything joint. Nothing here estimates by hand.

export interface ToolEnv {
  date: string;
  weights: Record<string, number>;
  minEdge: number;
  slip: SlipLeg[];
  /** when the slate's book prices were captured (ISO), if known */
  pricesAt?: string | null;
  /** Frozen prediction identity carried by every simulation pack. */
  packRun?: string | null;
  modelVersion?: string | null;
  materialByGame?: Record<string, import("../material").MaterialCheck>;
  /** One coherent publication for all market metadata used by this request. */
  quoteSnapshotId?: string | null;
  invalidated?: Record<string, string>;
  /** Trusted provider responses only. Never populated from chat or HTTP request bodies. */
  ticketQuotes?: readonly TicketQuote[];
  signal?: AbortSignal;
  activeCandidate?: SlipLeg[];
  referencedPlayer?: string;
  selectedGameId?: string;
}

export class ToolState {
  packs = new Map<string, SimPack>();
  picks = new Map<string, Pick[]>();
  games: Game[] | null = null;
  constructor(readonly env: ToolEnv) {}

  async allGames(): Promise<Game[]> {
    this.env.signal?.throwIfAborted();
    if (!this.games) this.games = await getGames(this.env.date);
    return this.games;
  }

  /** The game can't be priced: it tips within two minutes or has tipped (its book prices
   * are in-game and the simulation is pregame), it has no tip time, or it isn't on tonight's slate. */
  async started(gameId: string): Promise<boolean> {
    const g = (await this.allGames()).find((x) => x.game_id === gameId);
    return g ? !isPriceable(g, this.now) : true;
  }

  /** read at every check: a chat can run for two minutes, and a game can tip during it */
  get now(): number {
    return Date.now();
  }

  async teams(gameId: string): Promise<Teams> {
    const g = (await this.allGames()).find((x) => x.game_id === gameId);
    return { home: g?.home_abbr ?? "Home", away: g?.away_abbr ?? "Away" };
  }

  async loadPicks(gameIds: string[]): Promise<void> {
    const missing = [...new Set(gameIds)].filter((g) => !this.picks.has(g));
    if (!missing.length) return;
    const rows = await getPicksForGames(this.env.date, missing);
    if (this.env.packRun && rows.some((r) => r.source_run !== this.env.packRun)
      || this.env.quoteSnapshotId && rows.some((r) => r.quote_snapshot_id !== this.env.quoteSnapshotId)) {
      throw new Error("New prices were published during this chat. Refresh before pricing the ticket.");
    }
    for (const g of missing) this.picks.set(g, []);
    for (const r of rows) this.picks.get(r.game_id)?.push(r);
  }

  missing = new Set<string>();
  /** games whose simulations are from a different run than the slate's prices (a run mid-publish) */
  stale = new Set<string>();

  /** Load the games' simulations; with `lenient`, a game without usable ones is noted instead of failing. */
  async loadPacks(gameIds: string[], lenient = false): Promise<void> {
    for (const g of new Set(gameIds)) {
      if (this.env.invalidated?.[g]) {
        this.missing.add(g);
        continue;
      }
      if (this.packs.has(g) || this.missing.has(g)) continue;
      const bytes = await getSimPack(this.env.date, g);
      if (!bytes) {
        this.missing.add(g);
        continue;
      }
      const pack = await decodePack(bytes);
      const game = (await this.allGames()).find((x) => x.game_id === g);
      if (pack.gameId !== g || !game || !sameTeam(pack.home, game.home_abbr) || !sameTeam(pack.away, game.away_abbr)) {
        this.missing.add(g);
        continue;
      }
      // simulations from another run would price the wrong rosters against these prices
      if (!packFitsRun(pack.run, this.env.packRun)) {
        this.missing.add(g);
        this.stale.add(g);
        continue;
      }
      this.packs.set(g, pack);
    }
    const lost = gameIds.filter((g) => this.missing.has(g));
    if (lost.length && !lenient) {
      const t = await this.teams(lost[0]);
      throw new Error(
        this.stale.has(lost[0])
          ? `${t.away} at ${t.home}'s simulations are from a different run than tonight's prices (a new run is being published), so it can't be priced right now. Try again in a minute.`
          : `${t.away} at ${t.home} has no simulations on this slate, so it can't be priced.`,
      );
    }
  }
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const fairAmerican = (decimal: number | null) => decimal != null && Number.isFinite(decimal) && decimal > 1
  ? Math.round(decimalToAmerican(decimal)) : null;

function gameLabel(g: Game): string {
  return `${g.away_abbr} at ${g.home_abbr}`;
}

// ------------------------------------------------------------------ list_games

export async function listGames(st: ToolState) {
  const games = await st.allGames();
  return {
    slate_date: st.env.date,
    note: "Pricing closes two minutes before tip: games that have started or tip within two minutes can't be priced.",
    games: games.map((g) => ({
      game_id: g.game_id,
      matchup: gameLabel(g),
      tip_et: tipTime(g.start_utc),
      started: hasStarted(g, st.now),
      can_be_priced: isPriceable(g, st.now),
      model: {
        home_win_chance: g.p_home_win == null ? null : r3(g.p_home_win),
        total_projection: g.proj_total,
        score: `${g.away_abbr} ${g.proj_away} - ${g.home_abbr} ${g.proj_home}`,
      },
      book: {
        name: g.book,
        total: g.book_total,
        home_moneyline: g.book_home_ml,
        away_moneyline: g.book_away_ml,
      },
    })),
  };
}

// ------------------------------------------------------------------ find_lines

export interface FindLinesInput {
  game_id?: string;
  team?: string;
  scope?: "team_players" | "game";
  player?: string;
  market?: Market;
  stat?: string;
  min_ev?: number;
  limit?: number;
}

function pickRow(p: Pick, teams: Teams, st: ToolState) {
  const pack = st.packs.get(p.game_id);
  const v = priceSlip([pickToSlip(p, teams)], st.packs, st.picks, st.env.weights);
  return {
    pick_id: p.id,
    game_id: p.game_id,
    game: `${teams.away} at ${teams.home}`,
    bet: legLabel(p as unknown as Leg, teams),
    market: p.market,
    player_team: playerTeam(pack, p.athlete_id),
    stat: p.stat,
    line: p.line,
    book: p.book,
    book_price: p.price,
    quoted_at: p.quoted_at,
    source: p.extra?.source ?? "legacy",
    uncertainty: p.extra?.uncertainty ?? "Live calibration unvalidated",
    sportsbook_comparison: p.extra?.offers ?? [],
    model_chance: v.pModel,
    market_chance_no_vig: p.p_market == null ? null : r3(p.p_market),
    blended_chance: v.pHit,
    fair_price: fairAmerican(v.fairDecimal),
    ev_at_book_price: v.quoteEligible[0] ? ticketEV(v, p.price, 1) : null,
    clears_the_floor: false, // Global recommendations remain disabled.
  };
}

export async function findLines(st: ToolState, q: FindLinesInput) {
  const games = await st.allGames();
  let ids = games.map((g) => g.game_id);
  if (q.game_id) ids = ids.filter((g) => g === q.game_id);
  if (q.team) {
    const t = resolveTeam(q.team);
    if (!t) throw new Error("Unknown or ambiguous team. Use a full team name or NBA abbreviation.");
    ids = ids.filter((id) => {
      const g = games.find((x) => x.game_id === id)!;
      return sameTeam(g.home_abbr, t) || sameTeam(g.away_abbr, t);
    });
  }
  let rows: Pick[];
  if (!q.player && !q.game_id && !q.team) {
    rows = await getTopPicks(st.env.date, q.market ? [q.market] : null, 400);
  } else {
    await st.loadPicks(ids);
    rows = ids.flatMap((g) => st.picks.get(g) ?? []);
  }
  rows = rows.filter((p) => p.market !== "spread");
  if (q.team) {
    await st.loadPacks(ids, true);
    if (q.scope !== "game") rows = rows.filter((p) => belongsToTeam(p as Leg, st.packs.get(p.game_id), resolveTeam(q.team!)!));
  }
  if (q.market) rows = rows.filter((p) => p.market === q.market);
  if (q.stat) rows = rows.filter((p) => p.stat === q.stat);
  if (q.player) {
    const n = q.player.trim().toLowerCase();
    rows = rows.filter((p) => (p.player ?? "").toLowerCase().includes(n));
  }
  if (q.min_ev != null) rows = rows.filter((p) => p.ev >= q.min_ev!);
  const before = rows.length;
  const openIds = new Set(games.filter((g) => isPriceable(g, st.now)).map((g) => g.game_id));
  rows = rows.filter((p) => openIds.has(p.game_id) && (!(p.extra || p.source_run) || freshQuote(p.quoted_at, st.now)));
  const droppedStarted = before - rows.length;
  rows = rows.sort((a, b) => b.ev - a.ev).slice(0, Math.min(q.limit ?? 25, 60));
  const selectedIds = [...new Set(rows.map((p) => p.game_id))];
  await st.loadPacks(selectedIds, true);
  await st.loadPicks(selectedIds);
  rows = rows.filter((p) => st.packs.has(p.game_id) && p.is_current !== false
    && isPriceable(games.find((g) => g.game_id === p.game_id)!, st.now));
  const out = [];
  for (const p of rows) out.push(pickRow(p, await st.teams(p.game_id), st));
  return {
    count: out.length,
    note:
      (out.length === 0
        ? "Nothing on tonight's slate matches. Player props only exist where the book posted them."
        : "Chances are for that exact line and side. ev_at_book_price uses the blended chance.") +
      (droppedStarted ? ` ${droppedStarted} matching lines are from games that have started or tip within two minutes, and can't be priced.` : ""),
    lines: out,
  };
}

// ------------------------------------------------------------------ price_parlay

export interface LegInput {
  pick_id?: number;
  game_id?: string;
  market?: Market;
  selection?: string;
  line?: number | null;
  stat?: string | null;
  athlete_id?: string | null;
  player?: string | null;
  price?: number | null;
}

async function resolveLegs(st: ToolState, legs: LegInput[]): Promise<SlipLeg[]> {
  if (legs.some((l) => l.market === "spread")) throw new Error("The app doesn't price point spreads.");
  const byId = legs.filter((l) => l.pick_id != null).map((l) => l.pick_id!);
  if (byId.length) {
    // pick ids can come from any game: load the games they belong to
    const games = await st.allGames();
    await st.loadPicks(games.map((g) => g.game_id));
  }
  const out: SlipLeg[] = [];
  for (const l of legs) {
    if (l.pick_id != null) {
      const p = [...st.picks.values()].flat().find((x) => x.id === l.pick_id);
      if (!p || p.market === "spread") throw new Error(`pick_id ${l.pick_id} isn't on tonight's slate.`);
      out.push({
        game_id: p.game_id,
        market: p.market as Market,
        selection: p.selection,
        line: p.line,
        stat: p.stat,
        athlete_id: p.athlete_id,
        player: p.player,
        price: l.price ?? p.price,
        priceText: american(l.price ?? p.price),
        pickId: p.id,
        teams: await st.teams(p.game_id),
        // a price the user got elsewhere isn't this book's
        book: l.price == null || l.price === p.price ? p.book : null,
      });
      continue;
    }
    if (!l.game_id || !l.market || !l.selection) throw new Error("Each leg needs a pick_id, or game_id + market + selection.");
    if (l.market !== "moneyline" && (l.line == null || !Number.isFinite(l.line))) {
      throw new Error(`A ${l.market === "player" ? "player prop" : l.market.replace("_", " ")} leg needs its line.`);
    }
    await st.loadPicks([l.game_id]);
    const leg: Leg = {
      game_id: l.game_id,
      market: l.market,
      selection: l.selection,
      line: l.line ?? null,
      stat: l.stat ?? null,
      athlete_id: l.athlete_id ?? null,
      player: l.player ?? null,
    };
    const p = matchPick(st.picks.get(l.game_id), leg);
    const price = l.price ?? p?.price ?? null;
    out.push({
      ...leg,
      price,
      priceText: price == null ? "" : american(price),
      pickId: p?.id ?? null,
      teams: await st.teams(l.game_id),
      book: p && (l.price == null || l.price === p.price) ? p.book : null,
    });
  }
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      if (conflicts(out[i], out[j])) throw new Error(`"${legLabel(out[i], out[i].teams!)}" and "${legLabel(out[j], out[j].teams!)}" can't be in one parlay.`);
    }
  }
  return out;
}

export async function priceLegs(st: ToolState, legs: SlipLeg[], bookPrice?: number | null) {
  for (const l of legs) {
    if (await st.started(l.game_id)) {
      const t = await st.teams(l.game_id);
      throw new Error(`${t.away} at ${t.home} has started or tips off within two minutes. Pricing closes two minutes before tip, so this ticket can't be priced.`);
    }
  }
  await st.loadPacks(legs.map((l) => l.game_id));
  await st.loadPicks(legs.map((l) => l.game_id));
  for (const l of legs) if (await st.started(l.game_id)) throw new Error("A game reached the two-minute pregame cutoff while loading this ticket.");
  const v = priceSlip(legs, st.packs, st.picks, st.env.weights, st.now);
  const quote = st.env.ticketQuotes?.find((q) => validTicketQuote(q, legs, st.env.packRun, st.now));
  const single = legs.length === 1;
  const current = single ? matchPick(st.picks.get(legs[0].game_id), legs[0]) : null;
  const ticket = single && v.quoteEligible[0] && current && current.book === legs[0].book && current.price === parseOdds(legs[0].priceText)
    ? current.price : quote?.american ?? null;
  // Typed prices are user claims. They never unlock executable EV or a recommendation.
  const ev = ticket == null ? null : single
    ? ticketEV(v, ticket, 1)
    : americanToDecimal(ticket) * v.pHit + v.pAnyPush - 1;
  const fair = fairAmerican(quote && !single && v.pHit > 0 ? (1 - v.pAnyPush) / v.pHit : v.fairDecimal);
  return {
    legs: legs.map((l, i) => ({
      bet: `${l.teams?.away} at ${l.teams?.home}: ${legLabel(l, l.teams ?? { home: "Home", away: "Away" })}`,
      player_team: playerTeam(st.packs.get(l.game_id), l.athlete_id),
      book: l.book ?? null,
      book_price: l.priceText || null,
      blended_chance: v.legFair[i], model_chance: v.legModel[i], void_or_push_chance: v.legPush[i],
    })),
    game_ids: [...new Set(legs.map((l) => l.game_id))],
    settlement_known: v.settlementKnown || !!quote, cross_game_dependence_bounds: v.dependenceBounds,
    hit_chance: v.pHit, model_alone_chance: v.pModel, fair_price: fair,
    book_parlay_price: quote?.american ?? null, quote_id: quote?.id ?? null,
    quote_book: quote?.book ?? null,
    quote_expires_at: quote?.expiresAt ?? null, price_used_for_ev: ticket,
    user_reported_price: bookPrice ?? null, ev_per_dollar: ev,
    recommended: false, needs_quote: !single && !quote,
    verdict: ev == null ? single ? "No fresh exact-market sportsbook quote. Model analysis is available, but single-bet EV is withheld; no parlay quote is needed." : "No verified full-ticket sportsbook quote. No executable EV or stake recommendation."
      : ev >= st.env.minEdge ? "The calculated return clears the edge floor at the verified price." : "The calculated return does not clear the edge floor.",
    note: "Estimated probabilities use joint simulated outcomes within each game. Across-game estimates assume conditional independence. Live calibration is unvalidated; no recommended stake. Fair odds account for refunds under known settlement rules and are withheld when subset payouts are unknown. A sportsbook quote is still required to establish the available payout.",
  };
}

export async function priceParlayTool(st: ToolState, input: { legs: LegInput[]; book_price?: number | null }) {
  if (!Array.isArray(input.legs) || input.legs.length < 1 || input.legs.length > 10) {
    throw new Error("A parlay needs 1 to 10 legs.");
  }
  const legs = await resolveLegs(st, input.legs);
  return { ...(await priceLegs(st, legs, input.book_price)), slip_legs: legs };
}

// ------------------------------------------------------------------ build_parlays

export interface BuildInput {
  preferred_legs?: SlipLeg[];
  book?: string;
  excluded_stats?: string[];
  excluded_players?: string[];
  analysis_mode?: "explore" | "hypothetical" | "verified";
  legs_min?: number;
  legs_max?: number;
  games?: string[];
  team?: string;
  opponent?: string;
  scope?: "team_players" | "game";
  markets?: Market[];
  stats?: string[];
  same_game?: "any" | "only" | "never";
  odds_min?: number;
  odds_max?: number;
  target?: PayoutTarget;
  count?: number;
}
export interface BuiltParlay {
  rank: number;
  legs: string[];
  book: string;
  hit_chance: number;
  fair_price: number | null;
  book_price: number;
  clears_floor_at_or_better: number | null;
  ev_per_dollar: number;
  recommended: boolean;
  quote_id: string;
  quote_expires_at: string;
  slip_legs: SlipLeg[];
}
export interface SameGameCandidate {
  rank: number;
  legs: string[];
  book: string;
  hit_chance: number;
  model_alone_chance: number;
  fair_price: number | null;
  clears_floor_at_or_better: number | null;
  correlation_lift: number | null;
  needs_quote: true;
  same_game: boolean;
  payout_match: "unverified";
  slip_legs: SlipLeg[];
}
function pickToSlip(p: Pick, teams: Teams): SlipLeg {
  return legFromPick(p, teams);
}

/** Search all eligible current markets and all available full-ticket quotes.
 * Candidate exploration is bounded and cannot establish a sportsbook payout. */
export async function buildParlays(st: ToolState, q: BuildInput) {
  const modelOnly = q.analysis_mode === "explore" || q.analysis_mode === "hypothetical";
  if (modelOnly) q = { ...q, target: undefined, odds_min: undefined, odds_max: undefined };
  // Never trust a browser/LLM-supplied derived decimal price or profit.
  if (q.target) q = { ...q, target: payoutTarget(q.target.stake,
    q.target.interpretation === "profit" ? q.target.profit : q.target.total_return, q.target.interpretation) };
  const kMin = q.legs_min ?? 2, kMax = q.legs_max ?? q.legs_min ?? 3, want = q.count ?? 5;
  if (![kMin, kMax, want].every(Number.isInteger) || kMin < 2 || kMax > 6 || kMax < kMin || want < 1 || want > 10) {
    throw new Error("Choose two to six legs and up to ten results.");
  }
  for (const a of [q.odds_min, q.odds_max]) if (a != null && !Number.isFinite(americanToDecimal(a))) throw new Error("Use valid American odds for the payout range.");
  const minDec = q.target?.decimal ?? (q.odds_min == null ? 1 : americanToDecimal(q.odds_min));
  const maxDec = q.target?.decimal ?? (q.odds_max == null ? Infinity : americanToDecimal(q.odds_max));
  if (minDec > maxDec) throw new Error("The minimum price must not exceed the maximum price.");
  const team = q.team ? resolveTeam(q.team) : null;
  const opponent = q.opponent ? resolveTeam(q.opponent) : null;
  if (q.team && !team) throw new Error("Unknown or ambiguous team. Use a full team name or NBA abbreviation.");
  if (q.opponent && !opponent) throw new Error("Unknown opponent.");
  const games = (await st.allGames()).filter((g) => isPriceable(g, st.now)
    && (!q.games?.length || q.games.includes(g.game_id))
    && (!team || sameTeam(g.home_abbr, team) || sameTeam(g.away_abbr, team))
    && (!opponent || sameTeam(g.home_abbr, opponent) || sameTeam(g.away_abbr, opponent)));
  const ids = games.map((g) => g.game_id);
  await st.loadPicks(ids);
  await st.loadPacks(ids, true);
  const teamsOf = new Map(games.map((g) => [g.game_id, { home: g.home_abbr, away: g.away_abbr }]));
  // Expand every current book offer for the exact market; never mix books in a ticket.
  const pool = ids.flatMap((id) => st.picks.get(id) ?? []).flatMap((p) => p.extra?.offers?.length
    ? p.extra.offers.map((o) => pickAtOffer(p, o)) : [p]).filter((p) => p.market !== "spread"
    && p.is_current !== false && !!p.book && Number.isFinite(americanToDecimal(p.price))
    && !st.missing.has(p.game_id) && p.estimate_status !== "invalidated"
    && (!q.markets?.length || q.markets.includes(p.market as Market))
    && (!q.stats?.length || p.market === "player" && q.stats.includes(p.stat ?? ""))
    && (!q.book || (p.book_key ?? p.book ?? '').toLowerCase().replace(/[^a-z0-9]/g, '') === q.book.toLowerCase().replace(/[^a-z0-9]/g, ''))
    && !q.excluded_stats?.includes(p.stat ?? '')
    && !q.excluded_players?.includes(p.athlete_id ?? '')
    && (p.market !== "player" || playerTeam(st.packs.get(p.game_id), p.athlete_id) != null)
    && (!team || q.scope === "game" || belongsToTeam(p as Leg, st.packs.get(p.game_id), team)))
    .sort((a,b)=>Number(q.preferred_legs?.some(l=>sameLeg(l,b as Leg))??false)-Number(q.preferred_legs?.some(l=>sameLeg(l,a as Leg))??false));
  const toSlip = (ps: Pick[]) => ps.map((p) => pickToSlip(p, teamsOf.get(p.game_id)!));
  const labels = (ls: SlipLeg[]) => ls.map((l) => {
    const pt = playerTeam(st.packs.get(l.game_id), l.athlete_id);
    return `${legLabel(l, l.teams!)}${pt ? ` (${pt})` : ""} — ${l.teams!.away} at ${l.teams!.home}`;
  });
  const fits = (ps: Pick[], p: Pick) => (!ps.length || p.book === ps[0].book)
    && (q.same_game !== "only" || !ps.length || ps[0].game_id === p.game_id)
    && (q.same_game !== "never" || ps.every((x) => x.game_id !== p.game_id))
    && ps.every((x) => !conflicts(x as Leg, p as Leg));
  const takeAt = (_p: number) => null; // No threshold recommendation without validated live calibration.
  const quoted: BuiltParlay[] = [];
  // Match full quotes against the ENTIRE market pool, without EV/probability pruning.
  for (const quote of modelOnly ? [] : st.env.ticketQuotes ?? []) {
    const ps: Pick[] = [];
    for (const l of quote.legs) {
      const p = pool.find((p) => p.book === quote.book && matchPick([p], l));
      if (!p || !fits(ps, p) || !freshQuote(p.quoted_at, st.now)) break;
      ps.push(p);
    }
    const ls = toSlip(ps);
    if (ps.length !== quote.legs.length || ps.length < kMin || ps.length > kMax || !validTicketQuote(quote, ls, st.env.packRun, st.now)) continue;
    const d = americanToDecimal(quote.american);
    if (d + 1e-9 < minDec || d - 1e-9 > maxDec) continue;
    const v = priceSlip(ls, st.packs, st.picks, st.env.weights);
    const ev = d * v.pHit + v.pAnyPush - 1;
    quoted.push({ rank: quoted.length + 1, legs: labels(ls), book: quote.book, hit_chance: v.pHit,
      fair_price: fairAmerican(v.pHit > 0 ? (1 - v.pAnyPush) / v.pHit : null), book_price: quote.american, clears_floor_at_or_better: takeAt(v.pHit),
        ev_per_dollar: ev, recommended: false, quote_id: quote.id,
      quote_expires_at: quote.expiresAt, slip_legs: ls });
  }
  const candidates: SameGameCandidate[] = [];
  const maxVisits = 20_000, maxCandidates = 160;
  let visits = 0, truncated = false;
  const explore = (ps: Pick[], start: number) => {
    if (visits >= maxVisits || candidates.length >= maxCandidates) { truncated = true; return; }
    if (ps.length >= kMin) {
      const ls = toSlip(ps), v = priceSlip(ls, st.packs, st.picks, st.env.weights, { modelOnly, now: st.now });
      const lift = v.games.find((g) => g.idx.length > 1)?.v.lift;
      candidates.push({ rank: candidates.length + 1, legs: labels(ls), book: ps[0].book!,
        hit_chance: modelOnly ? v.pModel : v.pHit, model_alone_chance: v.pModel, fair_price: fairAmerican(modelOnly ? (v.pModel > 0 ? 1 / v.pModel : null) : v.fairDecimal), clears_floor_at_or_better: takeAt(v.pHit),
        correlation_lift: lift != null && Number.isFinite(lift) ? lift : null,
        needs_quote: true, same_game: v.sameGameGroups > 0, payout_match: "unverified", slip_legs: ls });
    }
    if (ps.length === kMax) return;
    for (let i = start; i < pool.length; i++) {
      if (++visits > maxVisits || candidates.length >= maxCandidates) { truncated = true; break; }
      if (fits(ps, pool[i])) explore([...ps, pool[i]], i + 1);
    }
  };
  explore([], 0);
  const fresh = quoted.filter((p) => p.slip_legs.every((l) => isPriceable(games.find((g) => g.game_id === l.game_id)!, st.now))
    && st.env.ticketQuotes?.some((q) => q.id === p.quote_id && validTicketQuote(q, p.slip_legs, st.env.packRun, st.now)));
  const retained=(p:SameGameCandidate)=>p.slip_legs.filter(l=>q.preferred_legs?.some(old=>sameLeg(old,l))).length;
  const shown = candidates.filter((p) => p.slip_legs.every((l) => isPriceable(games.find((g) => g.game_id === l.game_id)!, st.now)))
    .sort((a, b) => retained(b)-retained(a)||b.model_alone_chance-a.model_alone_chance).slice(0, want);
  const top = fresh.filter((p) => p.recommended).sort((a, b) => b.ev_per_dollar - a.ev_per_dollar).slice(0, want);
  return {
    count: top.length, status: fresh.length ? "quoted_tickets" : "no_verified_ticket",
    team: team ? teamName(team) : null, scope: q.scope ?? "team_players", target: q.target ?? null,
    eligible_markets: pool.length, candidate_search_complete: !truncated,
    combinations_searched: candidates.length,
    note: (modelOnly ? "Candidate exploration uses model probabilities without requiring a full-ticket quote. " : fresh.length ? "Matching full-ticket quotes were verified. " : "No valid sportsbook-quoted ticket could be verified for these constraints. ")
      + (pool.length < kMin ? "Not enough compatible market legs with verified simulations. " : "")
      + (team && q.scope !== "game" ? `${teamName(team)} players only, verified by athlete ID in this run's simulation. ` : "")
      + "Live calibration remains unvalidated; no recommended stake. "
      + "Candidate fair odds and estimated probabilities are model calculations, not bookmaker payout quotes. Stale individual quotes are excluded from calculations; candidate exploration can still use the model. "
      + (truncated ? "Candidate exploration is bounded; this is not proof that no sportsbook offers such a ticket." : "A full current sportsbook quote is required before executable EV or a stake recommendation."),
    parlays: top, near_misses: fresh.filter((p) => !p.recommended).slice(0, want),
    candidates: shown, same_game_to_check: shown.filter((p) => p.same_game),
  };
}

// ------------------------------------------------------------------ the user's slip

export async function mySlip(st: ToolState) {
  // spreads aren't offered anywhere in the app; a request carrying one is not priced as one
  if (st.env.slip.some((l) => l.market === "spread")) throw new Error("An unsupported leg invalidates the whole ticket.");
  const slip = st.env.slip;
  const dropped = st.env.slip.length - slip.length;
  if (!slip.length) {
    return { legs: [], note: dropped ? "The slip has only point spreads, which the app doesn't price." : "The slip is empty." };
  }
  // The browser's legs are claims: a leg keeps a book only if tonight's slate has
  // that exact price at that book, so no multiplied price rests on a stale or edited one.
  await st.loadPicks(slip.map((l) => l.game_id));
  const legs = slip.map((l) => {
    const p = matchPick(st.picks.get(l.game_id), l);
    const ok = !!p && !!l.book && p.book === l.book && parseOdds(l.priceText) === p.price;
    return { ...l, book: ok ? l.book : null, pickId: p?.id ?? null };
  });
  const out = await priceLegs(st, legs);
  return dropped ? { ...out, left_out: "Point-spread legs were left out: the app doesn't price spreads." } : out;
}

export function statLabel(s: string): string {
  return statName(s);
}
