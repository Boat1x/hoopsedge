import "server-only";
import { gunzipSync } from "node:zlib";

import { redirect } from "next/navigation";
import { cache } from "react";

import { demo } from "./demo";
import { DEMO } from "./env";
import { freshQuote, marketKey } from "./market";
import { predictionRun, quoteSnapshot, recommendationsEnabled } from "./analysis";
import { changedGames, materialVerified } from "./material";
import { supabaseServer } from "./supabase/server";
import type { Bet, Game, Group, LeaderRow, Parlay, Pick, Projection, Slate, Viewer } from "./types";

/** The signed-in user with profile and groups, or null. */
export const getViewer = cache(async (): Promise<Viewer | null> => {
  if (DEMO) return demo.viewer();
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return null;
  const [{ data: profile }, { data: memberships }] = await Promise.all([
    sb.from("profiles").select("user_id, display_name, bankroll, kelly_mult").eq("user_id", user.id).maybeSingle(),
    sb.from("group_members").select("role, groups (id, name, invite_code, owner_id)").eq("user_id", user.id),
  ]);
  const groups: Group[] = [];
  for (const m of memberships ?? []) {
    const g = m.groups as unknown as Omit<Group, "role" | "members"> | null;
    if (g) groups.push({ ...g, role: m.role, members: 0 });
  }
  if (groups.length) {
    const { data: counts } = await sb.from("group_members").select("group_id").in("group_id", groups.map((g) => g.id));
    for (const g of groups) g.members = (counts ?? []).filter((c) => c.group_id === g.id).length;
  }
  return {
    userId: user.id,
    email: user.email ?? null,
    profile: profile
      ? { ...profile, bankroll: Number(profile.bankroll), kelly_mult: Number(profile.kelly_mult) }
      : { user_id: user.id, display_name: user.email?.split("@")[0] ?? "you", bankroll: 1000, kelly_mult: 0.25 },
    groups: groups.sort((a, b) => a.name.localeCompare(b.name)),
  };
});

/** For pages behind sign-in. Pages render <NoGroup /> themselves when the viewer has no group yet. */
export async function requireViewer(): Promise<Viewer> {
  const v = await getViewer();
  if (!v) redirect("/login");
  return v;
}

/** A failed query is an error, never "no rows": empty results would get priced as if the slate had nothing. */
function fail(what: string, error: { message?: string } | null): never {
  throw new Error(`Couldn't load ${what}${error?.message ? `: ${error.message}` : ""}.`);
}

function hydrateSlate(value: unknown): Slate | null {
  if (!value) return null;
  const slate = value as Slate;
  if (slate.meta?.market_details_gzip) {
    slate.meta.market_details = JSON.parse(gunzipSync(Buffer.from(slate.meta.market_details_gzip, "base64"), { maxOutputLength: 64*1024*1024 }).toString("utf8"));
    delete slate.meta.market_details_gzip;
  }
  return slate;
}

export const getLatestSlate = cache(async (): Promise<Slate | null> => {
  if (DEMO) return hydrateSlate(demo.slate());
  const sb = await supabaseServer();
  const { data, error } = await sb.from("slates").select("*").order("slate_date", { ascending: false }).limit(1).maybeSingle();
  if (error) fail("the slate", error);
  return hydrateSlate(data);
});

export const getSlate = cache(async (date: string): Promise<Slate | null> => {
  if (DEMO) return demo.slate().slate_date === date ? hydrateSlate(demo.slate()) : null;
  // The layout, Board and game page must share one request-scoped metadata
  // snapshot. A second independent read could otherwise label new rows with
  // the layout's older model or quote identity.
  const latest = await getLatestSlate();
  if (latest?.slate_date === date) return latest;
  const sb = await supabaseServer();
  const { data, error } = await sb.from("slates").select("*").eq("slate_date", date).maybeSingle();
  if (error) fail("the slate", error);
  return hydrateSlate(data);
});

export const getGames = cache(async (date: string): Promise<Game[]> => {
  if (DEMO) return demo.games();
  const sb = await supabaseServer();
  const slate = await getSlate(date);
  const { data, error } = await sb
    .from("games")
    .select("*")
    .eq("slate_date", date)
    .eq("is_current", true)
    .order("start_utc", { ascending: true })
    .order("game_id", { ascending: true });
  if (error) fail("tonight's games", error);
  await assertSnapshot(date, slate);
  return (data ?? []).map(numericGame);
});

export async function getGame(date: string, gameId: string): Promise<Game | null> {
  return (await getGames(date)).find((g) => g.game_id === gameId) ?? null;
}

export async function getProjections(date: string, gameId: string): Promise<Projection[]> {
  if (DEMO) return demo.projections(gameId);
  const slate = await getSlate(date);
  const sb = await supabaseServer();
  const { data, error } = await sb
    .from("player_projections")
    .select("game_id, athlete_id, player, team, minutes, status_note, proj")
    .eq("slate_date", date)
    .eq("game_id", gameId)
    .eq("is_current", true)
    .order("minutes", { ascending: false });
  if (error) fail("projections", error);
  await assertSnapshot(date, slate);
  return (data ?? []).map((p) => ({ ...p, minutes: p.minutes == null ? null : Number(p.minutes) })) as unknown as Projection[];
}

// A slate prices every DraftKings prop (thousands of rows) and the API returns at
// most 1,000 rows per request, so reads page through and filter in the query.
const PICK_PAGE = 1000;

interface PickQuery {
  games?: string[];
  onlyPicks?: boolean;
  markets?: readonly string[] | null;
  limit?: number;
}

async function queryPicks(date: string, q: PickQuery): Promise<Pick[]> {
  if (DEMO) {
    const slate = hydrateSlate(demo.slate());
    let rows = demo.picks().filter((p) => p.market !== "spread").map((p) => withSnapshot(p, slate));
    if (q.games) rows = rows.filter((p) => q.games!.includes(p.game_id));
    if (q.onlyPicks) rows = rows.filter((p) => p.is_pick);
    if (q.markets) rows = rows.filter((p) => q.markets!.includes(p.market));
    return q.limit ? rows.slice(0, q.limit) : rows;
  }
  const sb = await supabaseServer();
  const out: Pick[] = [];
  const slate = await getSlate(date);
  const cap = q.limit ?? Infinity;
  for (let from = 0; from < cap; from += PICK_PAGE) {
    const to = Math.min(from + PICK_PAGE, cap) - 1;
    // spreads are left out everywhere: the group doesn't bet them
    let req = sb.from("picks").select("*").eq("slate_date", date).eq("is_current", true).neq("market", "spread");
    if (q.games) req = req.in("game_id", q.games);
    if (q.onlyPicks) req = req.eq("is_pick", true);
    if (q.markets) req = req.in("market", [...q.markets]);
    const { data, error } = await req.order("ev", { ascending: false }).order("id", { ascending: true }).range(from, to);
    if (error) fail("tonight's prices", error);
    const rows = (data ?? []) as Pick[];
    out.push(...rows);
    if (rows.length < to - from + 1) break;
  }
  // Direct second read: React's request cache must not hide a publish during pagination.
  const { data: after, error: afterError } = await sb.from("slates").select("meta").eq("slate_date", date).maybeSingle();
  if (afterError) fail("the price run", afterError);
  const afterRun = quoteSnapshot(after as Slate | null);
  if (afterRun !== quoteSnapshot(slate)) throw new Error("Prices changed while loading. Refresh before pricing this ticket.");
  return out.map(numericPick).map((p) => {
    return withSnapshot(p, slate);
  }).filter((p) => !q.onlyPicks || p.is_pick);
}

function withSnapshot(p: Pick, slate: Slate | null): Pick {
    const detail = slate?.meta?.market_details?.[marketKey(p)];
    const run = predictionRun(slate), snapshot = quoteSnapshot(slate);
    if (detail?.prediction_run_id && detail.prediction_run_id !== run || detail?.analysis_snapshot_id && detail.analysis_snapshot_id !== snapshot)
      throw new Error("Market details belong to an incompatible prediction or analysis snapshot.");
    if (detail?.offers.some(o => o.prediction_run_id && o.prediction_run_id !== run))
      throw new Error("Bookmaker offers belong to a different prediction run.");
    const material = slate?.meta?.material_by_game?.[p.game_id];
    const extra = detail ? { ...detail, material, offers: detail.offers.map(o => ({ ...o, material })) } : undefined;
    const quoted_at = extra?.offers.find((o) => o.book === p.book && o.price === p.price)?.quoted_at ?? p.quoted_at ?? null;
    return { ...p, extra, quoted_at, source_run: run, prediction_run_id: run,
      quote_snapshot_id: snapshot, estimate_status: changedGames(slate)[p.game_id] ? "invalidated" : materialVerified(material, Date.now()) ? "compatible" : "unverified",
      is_pick: recommendationsEnabled(slate) && p.is_pick && extra?.recommendation_eligible === true && freshQuote(quoted_at) };
}

export async function assertSnapshot(date: string, expected: Slate | null) {
  if (DEMO) return;
  const sb = await supabaseServer();
  const { data, error } = await sb.from("slates").select("meta").eq("slate_date", date).maybeSingle();
  if (error || quoteSnapshot(data as Slate | null) !== quoteSnapshot(expected) || predictionRun(data as Slate | null) !== predictionRun(expected))
    throw new Error("Analysis changed while loading. Reload the current snapshot.");
}

/** Every priced leg on the slate (paged). Prefer the narrower helpers below. */
export const getPicks = cache(async (date: string): Promise<Pick[]> => queryPicks(date, {}));

/** Priced legs for some games: what the game page and the slip need. */
export async function getPicksForGames(date: string, games: string[]): Promise<Pick[]> {
  return queryPicks(date, { games });
}

/** The legs that clear the EV floor. */
export const getStraightPicks = cache(async (date: string): Promise<Pick[]> => queryPicks(date, { onlyPicks: true }));

/** The best-EV priced legs, optionally for some markets. */
export async function getTopPicks(date: string, markets: readonly string[] | null, limit: number, games?: string[]): Promise<Pick[]> {
  if (games && !games.length) return [];
  return queryPicks(date, { markets, limit, games });
}

export async function getParlays(date: string): Promise<Parlay[]> {
  if (DEMO) return demo.parlays().filter((p) => !p.legs.some((l) => l.market === "spread"));
  const sb = await supabaseServer();
  const { data, error } = await sb
    .from("parlays")
    .select("id, same_game, game_id, legs, p_hit, correlation_lift, fair_american, offered_american, ev, stake_frac")
    .eq("slate_date", date)
    .eq("is_current", true)
    .order("p_hit", { ascending: false });
  if (error) fail("the model's parlays", error);
  const noSpread = (legs: unknown) => !(legs as { market?: string }[] | null)?.some((l) => l.market === "spread");
  return (data ?? []).filter((p) => noSpread(p.legs)).map((p) => ({
    ...p,
    p_hit: Number(p.p_hit),
    correlation_lift: Number(p.correlation_lift),
    ev: p.ev == null ? null : Number(p.ev),
    stake_frac: Number(p.stake_frac),
    legs: p.legs as unknown as Parlay["legs"],
  }));
}

export async function getMyBets(userId: string): Promise<Bet[]> {
  if (DEMO) return demo.bets();
  const sb = await supabaseServer();
  const { data, error } = await sb
    .from("bets")
    .select("*")
    .eq("user_id", userId)
    .order("placed_at", { ascending: false })
    .limit(200);
  if (error) fail("your bets", error);
  return (data ?? []).map((b) => ({
    ...b,
    stake: Number(b.stake),
    payout: b.payout == null ? null : Number(b.payout),
    clv: b.clv == null ? null : Number(b.clv),
    p_fair: b.p_fair == null ? null : Number(b.p_fair),
  }));
}

export async function getLeaderboard(groupId: string): Promise<LeaderRow[]> {
  if (DEMO) return demo.leaderboard();
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("group_leaderboard", { p_group: groupId });
  if (error) return [];
  return (data ?? []).map((r) => ({
    ...r,
    bets: Number(r.bets),
    settled: Number(r.settled),
    staked: Number(r.staked),
    profit: Number(r.profit),
    roi: r.roi == null ? null : Number(r.roi),
    avg_clv: r.avg_clv == null ? null : Number(r.avg_clv),
  }));
}

/** gzip bytes of a game's sim pack, or null if there isn't one (or the viewer can't see it). */
export async function getSimPack(date: string, gameId: string): Promise<Uint8Array | null> {
  if (DEMO) return demo.simPack(gameId);
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("get_sim_pack", { p_date: date, p_game: gameId });
  if (error) fail("the simulations", error);
  if (!data) return null;
  return new Uint8Array(Buffer.from(String(data).replace(/\s+/g, ""), "base64"));
}

// numeric(…) columns arrive as numbers from PostgREST, but be defensive about strings
function numericGame(g: Game): Game {
  const n = (x: unknown) => (x == null ? null : Number(x));
  return {
    ...g,
    proj_home: n(g.proj_home),
    proj_away: n(g.proj_away),
    fair_home_spread: n(g.fair_home_spread),
    proj_total: n(g.proj_total),
    p_home_win: n(g.p_home_win),
    p_ot: n(g.p_ot),
    book_home_spread: n(g.book_home_spread),
    book_total: n(g.book_total),
  };
}

function numericPick(p: Pick): Pick {
  const n = (x: unknown) => (x == null ? null : Number(x));
  return {
    ...p,
    line: n(p.line),
    p_model: Number(p.p_model),
    p_market: n(p.p_market),
    p_fair: Number(p.p_fair),
    ev: Number(p.ev),
    stake_frac: Number(p.stake_frac),
    p_close: n(p.p_close),
  };
}
