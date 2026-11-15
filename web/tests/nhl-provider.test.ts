import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { easternDate, loadNhlSlate, NHL_API_ORIGIN, NhlFeedPausedError, type NhlFeedReader } from "@/lib/nhl/provider";

const DATE = "2026-11-03";
const NOW = "2026-11-03T16:00:00.000Z";
const HASH = "1".repeat(64);
const team = (id: number, abbrev: string, place: string, common: string) => ({
  id, abbrev, placeName: { default: place }, commonName: { default: common },
});

// Handcrafted league-shaped responses exercise the entire adapter -> history ->
// model path. They are synthetic fixtures, never recorded/live NHL data.
function scheduled(overrides: Record<string, unknown> = {}) {
  return { id: 2026020104, gameDate: DATE, startTimeUTC: "2026-11-04T00:00:00Z", gameState: "FUT", gameType: 2,
    homeTeam: team(3, "NYR", "New York", "Rangers"), awayTeam: team(1, "NJD", "New Jersey", "Devils"), ...overrides };
}
function historical(id: number, gameDate: string) {
  return { ...scheduled({ id, gameDate, startTimeUTC: `${gameDate}T23:00:00Z`, gameState: "OFF" }),
    homeTeam: { ...team(3, "NYR", "New York", "Rangers"), score: 3, sog: 28 },
    awayTeam: { ...team(1, "NJD", "New Jersey", "Devils"), score: 2, sog: 25 },
    gameOutcome: { lastPeriodType: "REG" }, periodDescriptor: { number: 3, periodType: "REG" },
    playerByGameStats: {
      homeTeam: { forwards: [{ playerId: 101, name: { default: "Sample Home Forward" }, position: "C", goals: 3, assists: 0, sog: 5, toi: "20:00" }], defense: [],
        goalies: [{ playerId: 102, name: { default: "Sample Home Goalie" }, saveShotsAgainst: "23/25", toi: "60:00", starter: true }] },
      awayTeam: { forwards: [{ playerId: 201, name: { default: "Sample Away Forward" }, position: "C", goals: 2, assists: 0, sog: 4, toi: "20:00" }], defense: [],
        goalies: [{ playerId: 202, name: { default: "Sample Away Goalie" }, saveShotsAgainst: "25/28", toi: "60:00", starter: true }] },
    },
  };
}
function roster(forwardId: number, goalieId: number) {
  return { forwards: [{ id: forwardId, firstName: { default: "Sample" }, lastName: { default: "Forward" }, positionCode: "C" }],
    defensemen: [], goalies: [{ id: goalieId, firstName: { default: "Sample" }, lastName: { default: "Goalie" }, positionCode: "G" }] };
}
function fixture() {
  const histories = [historical(2026020101, "2026-10-30"), historical(2026020102, "2026-11-01"), historical(2026020103, "2026-11-02")];
  const payloads = new Map<string, unknown>([
    [`/v1/schedule/${DATE}`, { gameWeek: [{ date: DATE, games: [scheduled()] }] }],
    ["/v1/club-schedule-season/NYR/20262027", { games: histories }],
    ["/v1/club-schedule-season/NJD/20262027", { games: histories }],
    ["/v1/roster/NYR/20262027", roster(101, 102)],
    ["/v1/roster/NJD/20262027", roster(201, 202)],
    ...histories.map(game => [`/v1/gamecenter/${game.id}/boxscore`, game] as [string, unknown]),
  ]);
  const failures = new Set<string>();
  const read = vi.fn<NhlFeedReader>(async path => {
    if (failures.has(path) || !payloads.has(path)) throw new Error("Synthetic provider unavailable");
    return { data: structuredClone(payloads.get(path)), source: { url: `${NHL_API_ORIGIN}${path}`, fetchedAt: NOW, sha256: HASH } };
  });
  return { payloads, failures, read, histories };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(NOW)); });
afterEach(() => { vi.useRealTimers(); });

describe("NHL provider integration", () => {
  it("returns a verified schedule immediately without waiting for history or rosters", async () => {
    const f = fixture();
    const slate = await loadNhlSlate({ date: DATE, asOf: NOW, read: f.read, scheduleOnly: true });
    expect(slate.status).toBe("ready");
    expect(slate.analysisPending).toBe(true);
    expect(slate.games).toHaveLength(1);
    expect(slate.games[0].projection).toBeNull();
    expect(f.read).toHaveBeenCalledTimes(1);
    expect(f.read).toHaveBeenCalledWith(`/v1/schedule/${DATE}`, "current");
  });
  it("collects recent history fairly across teams before loading older observations", async () => {
    const f = fixture();
    const first = Array.from({ length: 8 }, (_, i) => historical(2026020200 + i, `2026-10-${20 + i}`));
    const second = Array.from({ length: 8 }, (_, i) => historical(2026020300 + i, `2026-10-${20 + i}`));
    f.payloads.set("/v1/club-schedule-season/NYR/20262027", { games: first });
    f.payloads.set("/v1/club-schedule-season/NJD/20262027", { games: second });
    for (const game of [...first, ...second]) f.payloads.set(`/v1/gamecenter/${game.id}/boxscore`, game);
    await loadNhlSlate({ date: DATE, asOf: NOW, read: f.read });
    const paths = f.read.mock.calls.map(([path]) => path).filter(path => path.includes("boxscore"));
    expect(paths.slice(0, 2)).toEqual(["/v1/gamecenter/2026020207/boxscore", "/v1/gamecenter/2026020307/boxscore"]);
    expect(paths.slice(2, 4)).toEqual(["/v1/gamecenter/2026020206/boxscore", "/v1/gamecenter/2026020306/boxscore"]);
  });
  it("serves archived completed games without fetching history while refreshing schedule and roster", async () => {
    const f = fixture();
    const { parseBoxscore } = await import('@/lib/nhl/normalize');
    const archive = { schemaVersion: 'nhl-history-v1' as const, generatedAt: NOW, throughDate: '2026-11-02', season: '20262027',
      games: f.histories.map(raw => ({ history: parseBoxscore(raw), source: { url: `${NHL_API_ORIGIN}/v1/gamecenter/${raw.id}/boxscore`, fetchedAt: '2026-11-02T15:00:00Z', sha256: HASH } })) };
    const slate = await loadNhlSlate({ date: DATE, asOf: NOW, read: f.read, archive });
    expect(slate.status).toBe('ready'); expect(f.read).toHaveBeenCalledTimes(3);
    expect(f.read.mock.calls.every(([p]) => !p.includes('boxscore') && !p.includes('club-schedule'))).toBe(true);
    expect(slate.sources.some(s => s.fetchedAt === '2026-11-02T15:00:00Z')).toBe(true);
    expect(slate.games[0].projection!.sample).toMatchObject({ homeGames: 3, awayGames: 3 });
    f.read.mockClear();
    const refreshed = await loadNhlSlate({ date: DATE, asOf: NOW, read: f.read, archive: { ...archive, throughDate: '2026-11-01' } });
    expect(refreshed.status).toBe('ready'); expect(f.read).toHaveBeenCalledTimes(5);
    expect(f.read.mock.calls.every(([p]) => !p.includes('boxscore'))).toBe(true);
  });
  it("stops queued collection after a provider rate-limit or access pause", async () => {
    const f = fixture();
    let requests = 0;
    const read: NhlFeedReader = async (path, kind) => {
      requests++;
      if (path.includes("/schedule/")) return f.read(path, kind);
      throw new NhlFeedPausedError();
    };
    const slate = await loadNhlSlate({ date: DATE, asOf: NOW, read });
    expect(slate.status).toBe("unavailable");
    expect(requests).toBeLessThanOrEqual(7); // schedule plus at most six already-dispatched requests
    expect(slate.games[0].projection).toBeNull();
  });
  it("produces baseline game and player estimates only from verified earlier responses", async () => {
    const f = fixture();
    const slate = await loadNhlSlate({ date: DATE, asOf: NOW, read: f.read });
    expect(slate.status).toBe("ready");
    expect(slate.source).toBe("nhl");
    expect(slate.games).toHaveLength(1);
    const projection = slate.games[0].projection!;
    expect(projection).not.toBeNull();
    expect(projection.sample).toMatchObject({ homeGames: 3, awayGames: 3 });
    expect(projection.players).toHaveLength(4);
    expect(projection.players.every(player => player.starterStatus === "unconfirmed")).toBe(true);
    expect(projection.moneyline.homeWin + projection.moneyline.awayWin).toBeCloseTo(1, 12);
    expect(slate.sources.every(source => source.fetchedAt === NOW && source.sha256 === HASH)).toBe(true);
    expect(slate.warnings.join(" ")).toMatch(/not been calibrated/);
  });

  it("deduplicates shared historical boxscore requests across opposing teams", async () => {
    const f = fixture();
    await loadNhlSlate({ date: DATE, asOf: NOW, read: f.read });
    const paths = f.read.mock.calls.map(([path]) => path);
    for (const game of f.histories) expect(paths.filter(path => path === `/v1/gamecenter/${game.id}/boxscore`)).toHaveLength(1);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("distinguishes a schedule outage from a verified off-day", async () => {
    const f = fixture(); f.failures.add(`/v1/schedule/${DATE}`);
    const unavailable = await loadNhlSlate({ date: DATE, asOf: NOW, read: f.read });
    expect(unavailable.status).toBe("unavailable");
    expect(unavailable.games).toEqual([]);
    expect(unavailable.warnings.join(" ")).toMatch(/schedule could not be verified/);
    expect(f.read).toHaveBeenCalledTimes(1);
    f.failures.clear(); f.read.mockClear();
    f.payloads.set(`/v1/schedule/${DATE}`, { gameWeek: [{ date: DATE, games: [] }] });
    const empty = await loadNhlSlate({ date: DATE, asOf: NOW, read: f.read });
    expect(empty.status).toBe("empty");
    expect(empty.sources).toHaveLength(1);
    expect(f.read).toHaveBeenCalledTimes(1);
  });

  it("retains team analysis when one roster fails without fabricating that team's props", async () => {
    const f = fixture(); f.failures.add("/v1/roster/NJD/20262027");
    const slate = await loadNhlSlate({ date: DATE, asOf: NOW, read: f.read });
    expect(slate.status).toBe("partial");
    expect(slate.games[0].projection).not.toBeNull();
    expect(slate.games[0].projection!.players.map(player => player.teamId)).toEqual(["3", "3"]);
    expect(slate.games[0].warnings.join(" ")).toMatch(/NJD: roster data is unavailable/);
  });

  it("publishes no matchup estimate when either team's completed history is unavailable", async () => {
    const f = fixture(); f.failures.add("/v1/club-schedule-season/NJD/20262027");
    const slate = await loadNhlSlate({ date: DATE, asOf: NOW, read: f.read });
    expect(slate.status).toBe("unavailable");
    expect(slate.games[0].projection).toBeNull();
    expect(slate.games[0].unavailableReason).toMatch(/At least 3/);
    expect(slate.games[0].warnings.join(" ")).toMatch(/completed-game history is unavailable/);
  });

  it.each([
    scheduled({ gameState: "LIVE" }),
    scheduled({ startTimeUTC: "2026-11-03T15:00:00Z" }),
    scheduled({ startTimeUTC: "2026-11-03T16:02:00Z" }),
    scheduled({ gameScheduleState: "PPD" }),
    scheduled({ gameType: 3 }),
  ])("does not fetch history or rosters for a closed or unsupported game (%j)", async game => {
    const f = fixture(); f.payloads.set(`/v1/schedule/${DATE}`, { gameWeek: [{ date: DATE, games: [game] }] });
    const slate = await loadNhlSlate({ date: DATE, asOf: NOW, read: f.read });
    expect(f.read).toHaveBeenCalledTimes(1);
    expect(slate.games[0].projection).toBeNull();
    expect(slate.games[0].unavailableReason).toBeTruthy();
  });

  it("rejects a boxscore returned under another game's identity", async () => {
    const f = fixture();
    const latest = f.histories[2];
    f.payloads.set(`/v1/gamecenter/${latest.id}/boxscore`, { ...latest, id: 2026020999 });
    const slate = await loadNhlSlate({ date: DATE, asOf: NOW, read: f.read });
    expect(slate.games[0].projection).toBeNull();
    expect(slate.games[0].warnings.join(" ")).toMatch(/1 of 3 recent boxscores could not be verified/);
    expect(slate.games[0].unavailableReason).toMatch(/NJD: 2, NYR: 2/);
  });

  it("rejects a requested day that differs from its Eastern analysis date before any source access", async () => {
    const f = fixture();
    await expect(loadNhlSlate({ date: "2026-11-02", asOf: NOW, read: f.read })).rejects.toThrow(/current Eastern date/);
    expect(f.read).not.toHaveBeenCalled();
    expect(easternDate(new Date("2026-11-04T01:00:00Z"))).toBe("2026-11-03");
  });

  it("refuses a backdated asOf even when it matches the requested historical date", async () => {
    const f = fixture();
    await expect(loadNhlSlate({ date: "2026-11-02", asOf: "2026-11-02T16:00:00Z", read: f.read })).rejects.toThrow(/current Eastern date|current time|asOf/);
    expect(f.read).not.toHaveBeenCalled();
  });

  it.each(["2026-11-03T15:58:59Z", "2026-11-03T16:00:02Z"])("rejects stale/future server timestamp %s before data access", async asOf => {
    const f = fixture();
    await expect(loadNhlSlate({ date: DATE, asOf, read: f.read })).rejects.toThrow(/current Eastern date/);
    expect(f.read).not.toHaveBeenCalled();
  });

  it("rechecks the pregame cutoff after the source requests finish", async () => {
    const f = fixture();
    f.payloads.set(`/v1/schedule/${DATE}`, { gameWeek: [{ date: DATE, games: [scheduled({ startTimeUTC: "2026-11-03T16:02:10Z" })] }] });
    let advanced = false;
    const delayedRead: NhlFeedReader = async (path, kind) => {
      const response = await f.read(path, kind);
      if (!advanced && path.includes("/roster/")) {
        advanced = true;
        vi.setSystemTime(new Date("2026-11-03T16:00:15Z"));
      }
      return response;
    };
    const slate = await loadNhlSlate({ date: DATE, asOf: NOW, read: delayedRead });
    expect(slate.games[0].projection).toBeNull();
    expect(slate.games[0].unavailableReason).toMatch(/Pregame analysis is closed/);
    expect(slate.generatedAt).toBe("2026-11-03T16:00:15.000Z");
  });

  it("timestamps a completed prediction after collection without resetting cached receipts", async () => {
    const f = fixture();
    let advanced = false;
    const delayedRead: NhlFeedReader = async (path, kind) => {
      const response = await f.read(path, kind);
      if (!advanced && path.includes("/roster/")) {
        advanced = true;
        vi.setSystemTime(new Date("2026-11-03T16:00:15Z"));
      }
      return response;
    };
    const slate = await loadNhlSlate({ date: DATE, asOf: NOW, read: delayedRead });
    expect(slate.games[0].projection!.asOf).toBe("2026-11-03T16:00:15.000Z");
    expect(slate.generatedAt).toBe(slate.games[0].projection!.asOf);
    expect(slate.sources.every(source => source.fetchedAt === NOW)).toBe(true);
  });

  it("does not reset old source receipts or accept a different source identity", async () => {
    const f = fixture();
    const oldRead: NhlFeedReader = async (path, kind) => ({ ...await f.read(path, kind),
      source: { url: `${NHL_API_ORIGIN}${path}`, fetchedAt: "2026-11-03T15:49:59Z", sha256: HASH } });
    expect((await loadNhlSlate({ date: DATE, asOf: NOW, read: oldRead })).status).toBe("unavailable");
    const wrongRead: NhlFeedReader = async (path, kind) => ({ ...await f.read(path, kind),
      source: { url: "https://example.test/another-feed", fetchedAt: NOW, sha256: HASH } });
    expect((await loadNhlSlate({ date: DATE, asOf: NOW, read: wrongRead })).status).toBe("unavailable");
  });
});
