import "server-only";

import { getGames, getPicksForGames, getSimPack, getTopPicks } from "../data";
import { american, tipTime } from "../format";
import { conflicts, legLabel, statName, type Leg, type Market } from "../legs";
import { americanToDecimal, decimalToAmerican, expectedValue, fairAmerican, parseOdds } from "../odds";
import { decodePack, type SimPack } from "../simpack";
import { matchPick, priceSlip, type SlipLeg, type Teams } from "../slip";
import type { Game, Pick } from "../types";

// Everything the assistant says about a price comes out of these functions:
// the slate's priced legs (book price, model, market, blended chance, EV) and
// the games' simulations for anything joint. Nothing here estimates by hand.

export interface ToolEnv {
  date: string;
  weights: Record<string, number>;
  minEdge: number;
  slip: SlipLeg[];
}

export class ToolState {
  packs = new Map<string, SimPack>();
  picks = new Map<string, Pick[]>();
  games: Game[] | null = null;
  constructor(readonly env: ToolEnv) {}

  async allGames(): Promise<Game[]> {
    if (!this.games) this.games = await getGames(this.env.date);
    return this.games;
  }

  async teams(gameId: string): Promise<Teams> {
    const g = (await this.allGames()).find((x) => x.game_id === gameId);
    return { home: g?.home_abbr ?? "Home", away: g?.away_abbr ?? "Away" };
  }

  async loadPicks(gameIds: string[]): Promise<void> {
    const missing = [...new Set(gameIds)].filter((g) => !this.picks.has(g));
    if (!missing.length) return;
    const rows = await getPicksForGames(this.env.date, missing);
    for (const g of missing) this.picks.set(g, []);
    for (const r of rows) this.picks.get(r.game_id)?.push(r);
  }

  missing = new Set<string>();

  /** Load the games' simulations; with `lenient`, a game without one is noted instead of failing. */
  async loadPacks(gameIds: string[], lenient = false): Promise<void> {
    for (const g of new Set(gameIds)) {
      if (this.packs.has(g) || this.missing.has(g)) continue;
      const bytes = await getSimPack(this.env.date, g);
      if (!bytes) {
        this.missing.add(g);
        continue;
      }
      this.packs.set(g, await decodePack(bytes));
    }
    const lost = gameIds.filter((g) => this.missing.has(g));
    if (lost.length && !lenient) {
      const t = await this.teams(lost[0]);
      throw new Error(`${t.away} at ${t.home} has no simulations on this slate, so it can't be priced.`);
    }
  }
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;

function gameLabel(g: Game): string {
  return `${g.away_abbr} at ${g.home_abbr}`;
}

// ------------------------------------------------------------------ list_games

export async function listGames(st: ToolState) {
  const games = await st.allGames();
  return {
    slate_date: st.env.date,
    games: games.map((g) => ({
      game_id: g.game_id,
      matchup: gameLabel(g),
      tip_et: tipTime(g.start_utc),
      model: {
        home_win_chance: g.p_home_win == null ? null : r3(g.p_home_win),
        home_spread_fair: g.fair_home_spread,
        total_projection: g.proj_total,
        score: `${g.away_abbr} ${g.proj_away} - ${g.home_abbr} ${g.proj_home}`,
      },
      book: {
        name: g.book,
        home_spread: g.book_home_spread,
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
  player?: string;
  market?: Market;
  stat?: string;
  min_ev?: number;
  limit?: number;
}

function pickRow(p: Pick, teams: Teams) {
  return {
    pick_id: p.id,
    game_id: p.game_id,
    game: `${teams.away} at ${teams.home}`,
    bet: legLabel(p as unknown as Leg, teams),
    market: p.market,
    stat: p.stat,
    line: p.line,
    book: p.book,
    book_price: p.price,
    model_chance: r3(p.p_model),
    market_chance_no_vig: p.p_market == null ? null : r3(p.p_market),
    blended_chance: r3(p.p_fair),
    fair_price: p.fair_price,
    ev_at_book_price: r3(p.ev),
    clears_the_floor: p.is_pick,
  };
}

export async function findLines(st: ToolState, q: FindLinesInput) {
  const games = await st.allGames();
  let ids = games.map((g) => g.game_id);
  if (q.game_id) ids = ids.filter((g) => g === q.game_id);
  if (q.team) {
    const t = q.team.trim().toUpperCase();
    ids = ids.filter((id) => {
      const g = games.find((x) => x.game_id === id)!;
      return [g.home_abbr, g.away_abbr, g.home_name ?? "", g.away_name ?? ""].some((v) => v.toUpperCase().includes(t));
    });
  }
  let rows: Pick[];
  if (!q.player && !q.game_id && !q.team) {
    rows = await getTopPicks(st.env.date, q.market ? [q.market] : null, 400);
  } else {
    await st.loadPicks(ids);
    rows = ids.flatMap((g) => st.picks.get(g) ?? []);
  }
  if (q.market) rows = rows.filter((p) => p.market === q.market);
  if (q.stat) rows = rows.filter((p) => p.stat === q.stat);
  if (q.player) {
    const n = q.player.trim().toLowerCase();
    rows = rows.filter((p) => (p.player ?? "").toLowerCase().includes(n));
  }
  if (q.min_ev != null) rows = rows.filter((p) => p.ev >= q.min_ev!);
  rows = rows.sort((a, b) => b.ev - a.ev).slice(0, Math.min(q.limit ?? 25, 60));
  const out = [];
  for (const p of rows) out.push(pickRow(p, await st.teams(p.game_id)));
  return {
    count: out.length,
    note:
      out.length === 0
        ? "Nothing on tonight's slate matches. Player props only exist where the book posted them."
        : "Chances are for that exact line and side. ev_at_book_price uses the blended chance.",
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
      if (!p) throw new Error(`pick_id ${l.pick_id} isn't on tonight's slate.`);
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
      });
      continue;
    }
    if (!l.game_id || !l.market || !l.selection) throw new Error("Each leg needs a pick_id, or game_id + market + selection.");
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
    out.push({ ...leg, price, priceText: price == null ? "" : american(price), pickId: p?.id ?? null, teams: await st.teams(l.game_id) });
  }
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      if (conflicts(out[i], out[j])) throw new Error(`"${legLabel(out[i], out[i].teams!)}" and "${legLabel(out[j], out[j].teams!)}" can't be in one parlay.`);
    }
  }
  return out;
}

export async function priceLegs(st: ToolState, legs: SlipLeg[], bookPrice?: number | null) {
  await st.loadPacks(legs.map((l) => l.game_id));
  await st.loadPicks(legs.map((l) => l.game_id));
  const v = priceSlip(legs, st.packs, st.picks, st.env.weights);
  const fair = fairAmerican(v.pHit, v.pPush);
  const ticket = bookPrice ?? (legs.length === 1 ? parseOdds(legs[0].priceText) : v.bookParlay);
  const ev = ticket != null ? expectedValue(v.pHit, americanToDecimal(ticket), v.pPush) : null;
  return {
    legs: legs.map((l, i) => ({
      bet: `${l.teams!.away} at ${l.teams!.home}: ${legLabel(l, l.teams!)}`,
      book_price: l.priceText || null,
      blended_chance: r3(v.legFair[i]),
      model_chance: r3(v.legModel[i]),
      void_or_push_chance: r3(v.legPush[i]),
    })),
    same_game_groups: v.games
      .filter((g) => g.idx.length > 1)
      .map((g) => ({
        game_id: g.game_id,
        legs_together: g.idx.length,
        correlation_lift: r3(g.v.lift),
        meaning:
          g.v.lift > 1.03 ? "these legs tend to land together" : g.v.lift < 0.97 ? "these legs work against each other" : "about independent",
      })),
    hit_chance: r3(v.pHit),
    model_alone_chance: r3(v.pModel),
    fair_price: Math.round(fair),
    book_parlay_price: v.bookParlay,
    price_used_for_ev: ticket,
    ev_per_dollar: ev == null ? null : r3(ev),
    verdict:
      ev == null
        ? `No book price to judge it against. Worth taking at ${american(fair)} or better.`
        : ev >= st.env.minEdge
          ? `Worth it at ${american(ticket)}: expected return ${(ev * 100).toFixed(1)}%.`
          : ev > 0
            ? `Thin: ${(ev * 100).toFixed(1)}% expected return at ${american(ticket)}, under the ${(st.env.minEdge * 100).toFixed(0)}% floor.`
            : `Not worth it at ${american(ticket)}: needs ${american(fair)} or better.`,
    note:
      v.sameGameGroups > 0
        ? "Same-game legs are priced together from the simulated games. Books price same-game parlays their own way, so compare the fair price with the price the book shows."
        : "Different games are independent, so their chances multiply; books pay the product of the leg prices.",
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
  legs_min?: number;
  legs_max?: number;
  games?: string[];
  markets?: Market[];
  stats?: string[];
  same_game?: "any" | "only" | "never";
  odds_min?: number;
  odds_max?: number;
  count?: number;
}

interface Cand {
  legs: Pick[];
  pHit: number;
  dec: number;
  ev: number;
  sameGame: boolean;
}

function pickToSlip(p: Pick, teams: Teams): SlipLeg {
  return {
    game_id: p.game_id,
    market: p.market as Market,
    selection: p.selection,
    line: p.line,
    stat: p.stat,
    athlete_id: p.athlete_id,
    player: p.player,
    price: p.price,
    priceText: american(p.price),
    pickId: p.id,
    teams,
  };
}

/**
 * Search the slate for the parlays with the best expected return at the book's
 * prices. Candidates are the legs closest to (or above) fair; combinations are
 * grown a leg at a time (beam search), each priced with the same-game
 * simulations where legs share a game. Same-game parlays assume the book pays
 * the product of the legs, which books often don't: the fair price is the test.
 */
export async function buildParlays(st: ToolState, q: BuildInput) {
  const kMin = Math.max(2, Math.min(q.legs_min ?? 2, 6));
  const kMax = Math.max(kMin, Math.min(q.legs_max ?? 3, 6));
  const want = Math.max(1, Math.min(q.count ?? 5, 10));
  const games = await st.allGames();
  let pool = await getTopPicks(st.env.date, q.markets?.length ? q.markets : null, 300);
  if (q.games?.length) pool = pool.filter((p) => q.games!.includes(p.game_id));
  if (q.stats?.length) pool = pool.filter((p) => p.market !== "player" || q.stats!.includes(p.stat ?? ""));
  pool = pool.filter((p) => p.ev > -0.03 && p.p_fair > 0.2).slice(0, 40);
  if (pool.length < kMin) {
    return { count: 0, note: "Not enough priced legs match those filters to build a parlay.", parlays: [] };
  }
  await st.loadPacks([...new Set(pool.map((p) => p.game_id))], true);
  pool = pool.filter((p) => !st.missing.has(p.game_id));
  if (pool.length < kMin) {
    return { count: 0, note: "Not enough simulated games with priced legs to build a parlay.", parlays: [] };
  }
  await st.loadPicks([...new Set(pool.map((p) => p.game_id))]);
  const teamsOf = new Map(games.map((g) => [g.game_id, { home: g.home_abbr, away: g.away_abbr }]));
  const toSlip = (ps: Pick[]) => ps.map((p) => pickToSlip(p, teamsOf.get(p.game_id) ?? { home: "Home", away: "Away" }));

  const evalCombo = (ps: Pick[]): Cand => {
    const v = priceSlip(toSlip(ps), st.packs, st.picks, st.env.weights);
    // Books price same-game parlays with their own correlation model, so assume
    // the book knows the correlation as well as the simulation does: divide the
    // multiplied price by the simulated lift. Correlation alone is then never an
    // edge; only legs that are good bets on their own make a good parlay.
    const lift = v.games.reduce((a, g) => a * (g.idx.length > 1 && Number.isFinite(g.v.lift) && g.v.lift > 0 ? g.v.lift : 1), 1);
    const dec = ps.reduce((a, p) => a * americanToDecimal(p.price), 1) / lift;
    return { legs: ps, pHit: v.pHit, dec, ev: v.pHit * dec - 1, sameGame: v.sameGameGroups > 0 };
  };
  const ok = (c: Cand) => {
    if (q.same_game === "only" && !c.sameGame) return false;
    if (q.same_game === "never" && c.sameGame) return false;
    const a = decimalToAmerican(c.dec);
    if (q.odds_min != null && a < q.odds_min) return false;
    if (q.odds_max != null && a > q.odds_max) return false;
    return true;
  };
  const key = (ps: Pick[]) => ps.map((p) => p.id).sort((a, b) => a - b).join(",");

  let beam: Cand[] = pool.map((p) => evalCombo([p]));
  const results = new Map<string, Cand>();
  for (let k = 2; k <= kMax; k++) {
    const next = new Map<string, Cand>();
    for (const c of beam.sort((a, b) => b.ev - a.ev).slice(0, 30)) {
      for (const p of pool) {
        if (c.legs.some((x) => x.id === p.id || conflicts(x as unknown as Leg, p as unknown as Leg))) continue;
        if (q.same_game === "never" && c.legs.some((x) => x.game_id === p.game_id)) continue;
        const ps = [...c.legs, p];
        const kk = key(ps);
        if (next.has(kk)) continue;
        next.set(kk, evalCombo(ps));
      }
    }
    beam = [...next.values()];
    if (k >= kMin) for (const c of beam) if (ok(c)) results.set(key(c.legs), c);
  }
  const top = [...results.values()].sort((a, b) => b.ev - a.ev).slice(0, want);
  return {
    count: top.length,
    note:
      "Ranked by expected return at the book's prices. Across games the book pays the leg prices multiplied. For same-game parlays the book sets its own price; the estimate assumes it prices the correlation the way the simulation does, so take one only if your book shows the fair price or better.",
    parlays: top.map((c, i) => {
      const slip = toSlip(c.legs);
      return {
        rank: i + 1,
        legs: slip.map((l) => `${l.teams!.away} at ${l.teams!.home}: ${legLabel(l, l.teams!)} (${l.priceText})`),
        same_game: c.sameGame,
        hit_chance: r3(c.pHit),
        fair_price: Math.round(fairAmerican(c.pHit)),
        book_price_estimate: Math.round(decimalToAmerican(c.dec)),
        ev_per_dollar: r3(c.ev),
        slip_legs: slip,
      };
    }),
  };
}

// ------------------------------------------------------------------ the user's slip

export async function mySlip(st: ToolState) {
  if (!st.env.slip.length) return { legs: [], note: "The slip is empty." };
  return priceLegs(st, st.env.slip);
}

export function statLabel(s: string): string {
  return statName(s);
}
