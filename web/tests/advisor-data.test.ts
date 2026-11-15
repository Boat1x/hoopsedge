import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ slate: vi.fn(), games: vi.fn(), picks: vi.fn(), assert: vi.fn(), schedule: vi.fn(), nhl: vi.fn(), nfl: vi.fn(), ufc: vi.fn(), db: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ DEMO: false }));
vi.mock("@/lib/data", () => ({ getSlate: mock.slate, getGames: mock.games, getPicks: mock.picks, assertSnapshot: mock.assert }));
vi.mock("@/lib/scheduleData", () => ({ getSchedule: mock.schedule }));
vi.mock("@/lib/nhl/data", () => ({ getNhlSlateForDate: mock.nhl }));
vi.mock("@/lib/nfl/data", () => ({ getNflSlate: mock.nfl }));
vi.mock("@/lib/ufc/analysis-data", () => ({ upcomingUfcResearch: mock.ufc }));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: mock.db }));
import { getAdvisorData } from "@/lib/advisor/data";
import { buildGameMarketCapture } from "@/lib/markets/capture";
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-15T15:00:00Z")); vi.clearAllMocks();
  mock.slate.mockResolvedValue(null); mock.games.mockResolvedValue([]); mock.picks.mockResolvedValue([]); mock.assert.mockResolvedValue(undefined);
  mock.schedule.mockImplementation(async date => ({ sport: "nba", schedule_date: date, status: "verified", coverage: "complete", games: [], source: null, source_at: null }));
  mock.nhl.mockImplementation(async date => ({ date, games: [], warnings: [], sources: [], generatedAt: "2026-11-15T15:00:00Z", modelVersion: "v2" }));
  mock.nfl.mockImplementation(async date => ({ date, games: [], warnings: [], sources: [], generatedAt: "2026-11-15T15:00:00Z" }));
  mock.ufc.mockResolvedValue([]);
  const query: Record<string, unknown> = {}; for (const name of ["select", "eq", "gte", "lte", "order", "limit"]) query[name] = vi.fn(() => query);
  query.abortSignal = vi.fn(async () => ({ data: [], error: null })); mock.db.mockResolvedValue({ from: () => query });
});
afterEach(() => vi.useRealTimers());
describe("advisor source coordination", () => {
  it("loads each requested date explicitly rather than using latest NBA publication", async () => {
    const data = await getAdvisorData({ sports: ["NBA", "NHL", "NFL", "UFC"], date: "2026-11-20" });
    expect(data.demo).toBe(false);
    for (const fn of [mock.slate, mock.games, mock.picks, mock.schedule, mock.nfl]) expect(fn).toHaveBeenCalledWith("2026-11-20");
    expect(mock.nhl).toHaveBeenCalledWith("2026-11-20", 8_000);
    expect(mock.ufc).toHaveBeenCalledWith(false, "2026-11-20");
    expect(data.warnings.some(w => w.includes("next announced"))).toBe(false);
  });
  it("explains next-card UFC scope on the current date", async () => {
    const data = await getAdvisorData({ sports: ["UFC"], date: "2026-11-15" });
    expect(mock.ufc).toHaveBeenCalledWith(false, undefined);
    expect(data.warnings).toContain("UFC: next announced card; not a today-only slate.");
  });
  it("isolates a provider failure without suppressing other sports or leaking errors", async () => {
    mock.nhl.mockRejectedValue(new Error("private provider failure"));
    const data = await getAdvisorData({ sports: ["NHL", "NFL", "NBA"] });
    expect(mock.nfl).toHaveBeenCalled(); expect(mock.schedule).toHaveBeenCalled();
    expect(data.warnings).toContain("NHL: source data is temporarily unavailable. Other sports remain available.");
    expect(JSON.stringify(data)).not.toContain("private provider failure");
  });
  it("retains a genuine schedule when publication fails", async () => {
    mock.picks.mockRejectedValue(new Error("publication changed"));
    mock.schedule.mockResolvedValue({ sport: "nba", schedule_date: "2026-11-15", status: "verified", games: [{ game_id: "g1", home_abbr: "BOS", away_abbr: "NYK", home_name: "Boston", away_name: "New York", start_utc: "2026-11-16T00:00:00Z", status: "scheduled" }] });
    const data = await getAdvisorData({ sports: ["NBA"] });
    expect(data.events).toHaveLength(1); expect(data.events[0].selections).toEqual([]);
    expect(data.warnings.some(w => w.includes("coherent snapshot"))).toBe(true);
  });
  it("attaches standalone current NBA odds even when model publication fails", async () => {
    const at=Date.now(), received=new Date(at-1000).toISOString();
    mock.picks.mockRejectedValue(new Error("publication unavailable"));
    mock.schedule.mockResolvedValue({ sport: "nba", schedule_date: "2026-11-15", status: "verified", games: [{ game_id: "g1", home_abbr: "BOS", away_abbr: "NYK", home_name: "Boston Celtics", away_name: "New York Knicks", start_utc: "2026-11-16T00:00:00Z", status: "scheduled" }] });
    const report=buildGameMarketCapture("NBA",[{id:"provider",sport_key:"basketball_nba",home_team:"Boston Celtics",away_team:"New York Knicks",commence_time:"2026-11-16T00:00:00Z",bookmakers:[{key:"draftkings",title:"DraftKings",markets:[{key:"h2h",last_update:received,outcomes:[{name:"Boston Celtics",price:-120},{name:"New York Knicks",price:110}]}]}]}],received,received,at);
    const query: Record<string, unknown> = {}; for (const name of ["select", "eq", "gte", "lte", "order", "limit"]) query[name] = vi.fn(() => query);
    query.abortSignal=vi.fn(async()=>({data:[{id:"a".repeat(64),created_at:new Date(at).toISOString(),report}],error:null}));mock.db.mockResolvedValue({from:()=>query});
    const data=await getAdvisorData({sports:["NBA"]});
    expect(data.events[0].selections).toHaveLength(2);expect(data.events[0].selections.every(s=>s.model===null&&s.quotes.length===1)).toBe(true);
    expect(query.eq).toHaveBeenCalledWith("report->>schema","slide-game-market-capture-v1");
  });
  it("rejects invalid dates or sports before fetching", async () => {
    await expect(getAdvisorData({ sports: ["NBA"], date: "2026-02-29" })).rejects.toThrow("valid date");
    await expect(getAdvisorData({ sports: ["MLB"] as never })).rejects.toThrow("Unsupported");
    expect(mock.db).not.toHaveBeenCalled(); expect(mock.schedule).not.toHaveBeenCalled();
  });
});
