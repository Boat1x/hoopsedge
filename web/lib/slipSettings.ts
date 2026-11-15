import "server-only";
import { getGames, getSlate } from "./data";
import { changedGames } from "./material";
import { predictionRun, quoteSnapshot } from "./analysis";
import type { Viewer } from "./types";
import type { SlipSettings } from "@/components/SlipProvider";

/** Keep the workspace mounted during a model outage, with every pricing gate closed. */
export function getUnavailableSlipSettings(date: string, viewer: Viewer): SlipSettings {
  return { date, bookLinks: {}, weights: {}, minEdge: 1,
    bankroll: viewer.profile.bankroll, kellyMult: 0,
    groups: viewer.groups.map(group => ({ id: group.id, name: group.name })),
    pricesAt: null, quoteSnapshotId: null, invalidated: {}, packRun: null, starts: {},
    modelVersion: null, dataThrough: null, serverNow: Date.now() };
}

export async function getSlipSettings(date: string, viewer: Viewer): Promise<SlipSettings> {
  const slate = await getSlate(date), games = slate ? await getGames(date) : [];
  return { date, bookLinks: slate?.meta?.book_links ?? {}, weights: slate?.blend_weights ?? {}, minEdge: slate?.min_edge ?? 0,
    bankroll: viewer.profile.bankroll, kellyMult: viewer.profile.kelly_mult,
    groups: viewer.groups.map(g => ({ id: g.id, name: g.name })), pricesAt: slate?.meta?.quote_fetched_at ?? slate?.meta?.prices_at ?? slate?.run_at ?? null,
    quoteSnapshotId: slate ? quoteSnapshot(slate) : null, packRun: slate ? predictionRun(slate) : null,
    invalidated: slate ? changedGames(slate) : {}, starts: Object.fromEntries(games.map(g => [g.game_id, g.start_utc])),
    modelVersion: slate?.model_version ?? null, dataThrough: slate?.data_through ?? null, serverNow: Date.now() };
}
