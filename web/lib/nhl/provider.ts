import { buildPredictiveNhlProjection, NHL_PREDICTIVE_VERSION } from "./model";
import { parseBoxscore, parseRoster, parseSchedule, parseTeamSchedule, type NhlHistoricalGameRef } from "./normalize";
import type { NhlGameAnalysis, NhlHistoryGame, NhlRosterPlayer, NhlSlate, NhlSource } from "./types";
import { archiveCoversDate, type NhlHistoryArchive } from "./archive";

export const NHL_API_ORIGIN = "https://api-web.nhle.com";
const HISTORY_GAMES = 8;
const MIN_HISTORY_GAMES = 3;
const MAX_REQUESTS = 239; // reserve one of the 240 dispatches for schedule timeout recovery
const MAX_CONCURRENT_REQUESTS = 6;

export interface NhlFeedResponse {
  data: unknown;
  source: NhlSource;
}
export type NhlFeedReader = (path: string, kind: "current" | "final") => Promise<NhlFeedResponse>;

/** A provider denial stops queued requests for the whole collection. */
export class NhlFeedPausedError extends Error {
  constructor() { super("The NHL provider has paused requests. Try again after the cooldown."); }
}

export function easternDate(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function nhlSeason(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T12:00:00Z`))) throw new Error("Invalid NHL date.");
  const year = Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < 9 ? 1 : 0);
  return `${year}${year + 1}`;
}

/** One request queue covers schedules, rosters and boxscores; nested jobs cannot multiply concurrency. */
function limitedReader(read: NhlFeedReader, deadline: number) {
  let active = 0;
  let dispatched = 0;
  let paused = false;
  const queue: Array<() => void> = [];
  const memo = new Map<string, Promise<NhlFeedResponse>>();
  const run = async (path: string, kind: "current" | "final") => {
    if (active >= MAX_CONCURRENT_REQUESTS) await new Promise<void>((resolve) => queue.push(resolve));
    else active++;
    try {
      if (paused) throw new NhlFeedPausedError();
      if (Date.now() >= deadline || dispatched >= MAX_REQUESTS) throw new Error("NHL data request limit reached.");
      dispatched++;
      return await read(path, kind);
    } catch (error) {
      if (error instanceof NhlFeedPausedError) paused = true;
      throw error;
    } finally {
      const next = queue.shift();
      if (next) next();
      else active--;
    }
  };
  return (path: string, kind: "current" | "final") => {
    let pending = memo.get(path);
    if (!pending) { pending = run(path, kind); memo.set(path, pending); }
    return pending;
  };
}

/** Today's roster is not historical lineup evidence; this loader deliberately has no backdate mode. */
export async function loadNhlSlate({ date, asOf, read, archive, scheduleOnly = false, deadline = Date.now() + 45_000 }: {
  date: string; asOf: string; read: NhlFeedReader; archive?: NhlHistoryArchive; scheduleOnly?: boolean; deadline?: number;
}): Promise<NhlSlate> {
  const now = new Date(asOf);
  const wallClock = Date.now();
  if (!Number.isFinite(now.getTime()) || date !== easternDate(now) || date !== easternDate(new Date(wallClock))
    || now.getTime() > wallClock + 1_000 || wallClock - now.getTime() > 60_000) {
    throw new Error("NHL live analysis requires the current Eastern date and a current server timestamp; historical reconstruction is unsupported.");
  }
  const sources = new Map<string, NhlSource>();
  const feed = limitedReader(async (path, kind) => {
    const response = await read(path, kind);
    if (response.source.url !== `${NHL_API_ORIGIN}${path}` || !/^[a-f0-9]{64}$/.test(response.source.sha256)) throw new Error("Invalid NHL source identity.");
    const received = Date.parse(response.source.fetchedAt);
    // A cached response retains its original receipt. It must not be relabeled fresh.
    if (!Number.isFinite(received) || received > Date.now() + 30_000) throw new Error("Invalid NHL source timestamp.");
    // Completed games are reusable historical evidence. Background weekly
    // revalidation can update corrections without forcing a cold-slate burst.
    const maxAge = kind === "final" ? 90 * 86_400_000 : 600_000;
    if (Date.now() - received >= maxAge) throw new Error("NHL source cache expired.");
    sources.set(path, response.source);
    return response;
  }, deadline);
  const slate: NhlSlate = {
    sport: "NHL", date, generatedAt: asOf, source: "nhl", status: "unavailable", games: [], sources: [], warnings: [], modelVersion: NHL_PREDICTIVE_VERSION,
  };
  let games;
  try {
    games = parseSchedule((await feed(`/v1/schedule/${date}`, "current")).data, date);
  } catch (error) {
    console.warn('nhl.schedule_unavailable', {reason: error instanceof NhlFeedPausedError ? 'provider-paused'
      : error instanceof Error && error.name === 'TimeoutError' ? 'upstream-timeout'
      : error instanceof Error && error.message === 'NHL source cache expired.' ? 'expired-receipt' : 'source-or-schema-unavailable'});
    slate.warnings.push("The NHL schedule could not be verified. Reload to try again; no substitute games or predictions have been generated.");
    slate.sources = [...sources.values()];
    return slate;
  }
  if (!games.length) return { ...slate, status: "empty", sources: [...sources.values()] };

  const openGames = games.filter((g) => ["FUT", "PRE"].includes(g.state) && Date.parse(g.startTimeUTC) > now.getTime() + 120_000 && g.gameType === 2);
  // Games, scores and personal selections must not wait behind dozens of
  // historical boxscores. The authenticated analysis endpoint fills these in.
  if (scheduleOnly) return { ...slate, status: "ready", sources: [...sources.values()], analysisPending: openGames.length > 0,
    games: games.map(game => ({ game, projection: null, warnings: [], unavailableReason: openGames.some(g => g.id === game.id)
      ? "Matchup and player analysis is loading. You can make your own selections now."
      : "Pregame analysis is closed. Live and final scores are shown when provided." })) };
  const teams = [...new Map(openGames.flatMap((g) => [g.home, g.away]).map((t) => [t.id, t])).values()];
  const teamHistory = new Map<string, NhlHistoryGame[]>();
  const teamRosters = new Map<string, NhlRosterPlayer[]>();
  const teamWarnings = new Map<string, string[]>();
  const teamRefs = new Map<string, NhlHistoricalGameRef[]>();
  const season = nhlSeason(date);
  const archived = new Map((archive?.schemaVersion === "nhl-history-v1" && archive.season === season ? archive.games : [])
    .filter(row => row.history.gameDate < date && /^[a-f0-9]{64}$/.test(row.source.sha256)
      && row.source.url === `${NHL_API_ORIGIN}/v1/gamecenter/${row.history.id}/boxscore`
      && Number.isFinite(Date.parse(row.source.fetchedAt)) && Date.parse(row.source.fetchedAt) <= wallClock)
    .map(row => [row.history.id, row]));
  const completeArchive = archive?.season === season && archiveCoversDate(archive, date, wallClock);

  await Promise.all(teams.map(async (team) => {
    const warnings: string[] = [];
    teamWarnings.set(team.id, warnings);
    const [scheduleResult, rosterResult] = await Promise.allSettled([
      completeArchive ? Promise.resolve(null) : feed(`/v1/club-schedule-season/${team.abbrev}/${season}`, "current"),
      feed(`/v1/roster/${team.abbrev}/${season}`, "current"),
    ]);
    if (rosterResult.status === "fulfilled") {
      try { teamRosters.set(team.id, parseRoster(rosterResult.value.data, team.id)); }
      catch { warnings.push(`${team.abbrev}: roster data could not be verified; player estimates are unavailable.`); }
    } else warnings.push(`${team.abbrev}: roster data is unavailable; player estimates are unavailable.`);
    if (scheduleResult.status !== "fulfilled") {
      warnings.push(`${team.abbrev}: completed-game history is unavailable.`);
      return;
    }
    let previous;
    try { previous = (completeArchive ? [...archived.values()].map(row => row.history).filter(g => [g.homeTeamId, g.awayTeamId].includes(team.id))
      : parseTeamSchedule(scheduleResult.value!.data, team.id, date)).sort((a, b) => b.startTimeUTC.localeCompare(a.startTimeUTC)).slice(0, HISTORY_GAMES); }
    catch { warnings.push(`${team.abbrev}: completed-game history could not be verified.`); return; }
    teamRefs.set(team.id, previous);
    teamHistory.set(team.id, []);
  }));

  // Fetch the newest observation for every team before moving to the next.
  // A slow cold slate must not spend its deadline on eight games for only the
  // first few teams and leave the rest with no usable sample.
  for (let index = 0; index < HISTORY_GAMES; index++) {
    await Promise.all(teams.map(async team => {
      const g = teamRefs.get(team.id)?.[index];
      if (!g) return;
      try {
      const saved = archived.get(g.id);
      const history = saved ? saved.history : parseBoxscore((await feed(`/v1/gamecenter/${g.id}/boxscore`, "final")).data);
      if (saved) sources.set(`/v1/gamecenter/${g.id}/boxscore`, saved.source);
      if (history.id !== g.id || history.gameDate !== g.gameDate || history.startTimeUTC !== g.startTimeUTC || ![history.homeTeamId, history.awayTeamId].includes(team.id)) {
        throw new Error("NHL boxscore does not match its scheduled game.");
      }
        teamHistory.get(team.id)!.push(history);
      } catch { /* A failed observation is excluded; disclose the total below. */ }
    }));
  }
  for (const team of teams) {
    const count = teamRefs.get(team.id)?.length ?? 0;
    const missing = count - (teamHistory.get(team.id)?.length ?? 0);
    if (missing) teamWarnings.get(team.id)!.push(`${team.abbrev}: ${missing} of ${count} recent boxscores could not be verified and were excluded.`);
  }

  // The projection is created after the last source receipt, never backdated to
  // the beginning of a potentially slow data collection request.
  const predictionTime = new Date();
  slate.generatedAt = predictionTime.toISOString();
  if (easternDate(predictionTime) !== date) return { ...slate, sources: [...sources.values()], warnings: ["The Eastern date changed during loading. Reload today's NHL board."] };
  slate.games = games.map((game): NhlGameAnalysis => {
    const warnings = [...(teamWarnings.get(game.home.id) ?? []), ...(teamWarnings.get(game.away.id) ?? [])];
    const base = { game, projection: null, warnings };
    if (!["FUT", "PRE"].includes(game.state) || Date.parse(game.startTimeUTC) <= predictionTime.getTime() + 120_000) {
      return { ...base, unavailableReason: "Pregame analysis is closed. These estimates are not a live-game model." };
    }
    if (game.gameType !== 2) return { ...base, unavailableReason: "This baseline currently covers regular-season games. Playoff projections are not commissioned." };
    const homeHistory = teamHistory.get(game.home.id) ?? [];
    const awayHistory = teamHistory.get(game.away.id) ?? [];
    if (homeHistory.length < MIN_HISTORY_GAMES || awayHistory.length < MIN_HISTORY_GAMES) {
      return { ...base, unavailableReason: `At least ${MIN_HISTORY_GAMES} verified earlier games are needed for each team (${game.away.abbrev}: ${awayHistory.length}, ${game.home.abbrev}: ${homeHistory.length}).` };
    }
    try {
      const history = [...new Map([...homeHistory, ...awayHistory].map((g) => [g.id, g])).values()];
      const roster = [...(teamRosters.get(game.home.id) ?? []), ...(teamRosters.get(game.away.id) ?? [])];
      const projection = buildPredictiveNhlProjection({ game, history, roster, asOf: slate.generatedAt, options: { maxTeamGames: HISTORY_GAMES, maxPlayerGames: HISTORY_GAMES } });
      if (projection.sample.homeGames < MIN_HISTORY_GAMES || projection.sample.awayGames < MIN_HISTORY_GAMES) return { ...base, unavailableReason: "Too few boxscores passed the model's point-in-time checks." };
      return { game, projection, warnings };
    } catch {
      return { ...base, unavailableReason: "The available inputs did not pass model validation. No estimate was published for this matchup." };
    }
  });
  const eligible = slate.games.filter(({ game }) => openGames.some((g) => g.id === game.id));
  const projected = eligible.filter((g) => g.projection).length;
  slate.status = eligible.length === 0 ? "ready" : projected === 0 ? "unavailable" : projected < eligible.length || slate.games.some((g) => g.warnings.length) ? "partial" : "ready";
  slate.sources = [...sources.values()].sort((a, b) => a.url.localeCompare(b.url));
  slate.warnings.push("Research baseline: estimates have not been calibrated or validated against NHL betting markets. Current rosters do not confirm tonight's lineups or starting goalies.");
  return slate;
}
