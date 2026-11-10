import { verifiedMaterial } from "./fixtures/material";
import { gzipSync } from "node:zlib";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Pick } from "@/lib/types";
import type { TicketQuote } from "@/lib/ticketQuote";

const fx = vi.hoisted(() => ({ picks: [] as Pick[], pack: new Uint8Array(), games: [] as unknown[], create: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create: fx.create }; } }));
vi.mock("@/lib/data", () => ({
  getGames: async () => fx.games,
  getPicksForGames: async (_date: string, ids: string[]) => fx.picks.filter((p) => ids.includes(p.game_id)),
  getTopPicks: async () => fx.picks,
  getSimPack: async () => fx.pack,
  getProjections: async () => [],
}));
import { runChat } from "@/lib/assistant/agent";
import { buildParlays, findLines, priceParlayTool, ToolState } from "@/lib/assistant/tools";
import { parseParlayIntent, payoutTarget } from "@/lib/assistant/intent";
import { resolveTeam } from "@/lib/teams";
import { validTicketQuote } from "@/lib/ticketQuote";
import { parsePack } from "@/lib/simpack";
import { legFromPick } from "@/lib/slip";

const RUN = "2026-11-02T22:00:00Z";
const env = () => ({ date: "2026-11-02", weights: {}, minEdge: 0.02, slip: [], packRun: RUN });
const q = { team: "Knicks", legs_min: 4, legs_max: 4, same_game: "only" as const };
function pack(run = RUN, home = "NYK", gameId = "g1", withVoids = false) {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: String(i), name: `${i < 4 ? "Knicks" : "Opponent"} Player ${i}`, team: i < 4 ? 0 : 1 }));
  const manifest = Buffer.from(JSON.stringify({ v: 2, game_id: gameId, n: 100, home, away: "CLE", players, stats: ["pts"], run }));
  const len = Buffer.alloc(4); len.writeUInt32LE(manifest.length);
  const scores = Buffer.alloc(400); for (let i = 0; i < 200; i++) scores.writeInt16LE(110, i * 2);
  const played = Buffer.alloc(8 * 13, 255);
  if (withVoids) for (let i = 10; i < 20; i++) played[Math.floor(i / 8)] &= ~(1 << (7 - i % 8));
  // Each leg wins in the same first ten draws: joint .1, not .1^4.
  const stats = Buffer.from(Array.from({ length: 800 }, (_, i) => i % 100 < 10 ? 30 : 10));
  return Buffer.concat([len, manifest, scores, Buffer.alloc(100), played, stats]);
}
function quote(overrides: Partial<TicketQuote> = {}): TicketQuote {
  return { source: "sportsbook", id: "verified-fixture-quote", book: "Fixture Book", legs: fx.picks.slice(0, 4) as TicketQuote["legs"],
    american: 9900, quotedAt: new Date(Date.now() - 1000).toISOString(), expiresAt: new Date(Date.now() + 60_000).toISOString(),
    run: RUN, settlement: "all_legs_must_play_refund", ...overrides };
}
beforeEach(() => {
  fx.create.mockReset();
  fx.pack = new Uint8Array(gzipSync(pack()));
  fx.games = [{ game_id: "g1", home_abbr: "NY", away_abbr: "CLE", start_utc: "2099-11-03T00:00:00Z" }];
  fx.picks = Array.from({ length: 8 }, (_, i) => ({ id: i + 1, game_id: "g1", slate_date: "2026-11-02", is_current: true,
    extra: { offers: [], material: verifiedMaterial(), source:"fixture", p_push:0, recommendation_eligible:false, uncertainty:"fixture", model_sampling_interval:[.09,.11] }, closing_price:null,is_pick:false,label:"fixture",p_close:null,result:null,settled_at:null,stake_frac:0, source_run: RUN, quoted_at: new Date(Date.now() - 1000).toISOString(), market: "player", athlete_id: String(i), player: `${i < 4 ? "Knicks" : "Opponent"} Player ${i}`, stat: "pts",
    selection: "over", line: 20.5, price: 200, book: "Fixture Book", p_model: 0.1, p_fair: 0.1, p_market: 0.1, ev: -0.7, fair_price: 900 } as Pick));
});

describe('conversation workflows and provider boundaries',()=>{
  it.each([
    ['2026-11-02T21:00:00Z', 'at or after scheduled game start'],
    ['2026-11-02T23:00:00Z', 'precedes scheduled game start'],
  ])('records model timing separately from current game closure for %s', async(start, expected)=>{
    fx.games=[{game_id:'g1',home_abbr:'NY',away_abbr:'CLE',start_utc:start}];
    const out=await runChat(env(),[{role:'user',content:'Show the saved slate'}]);
    expect(out.artifacts[0].assumptions.join(' ')).toContain(expected);
    expect(out.artifacts[0].assumptions.join(' ')).toContain('point estimates, not a projected score range');
  });
  it('explains the actual closed-game exclusion instead of suggesting easier filters',async()=>{
    fx.games=[{game_id:'g1',home_abbr:'NY',away_abbr:'CLE',start_utc:'2020-01-01T00:00:00Z'}];
    const out=await runChat(env(),[{role:'user',content:'Build a three-leg Knicks-player parlay'}]);
    expect(out.proposals).toEqual([]);expect(out.reply).toContain('two-minute pre-tip cutoff');
    expect(out.reply).not.toContain('Try fewer legs');expect(out.reply).toContain('Recorded game and player analysis remains available');
  });
  it('explains known material changes without claiming that absent quotes are the cause',async()=>{
    const out=await runChat({...env(),invalidated:{g1:'Fixture roster change'}},[{role:'user',content:'Build a three-leg Knicks-player parlay'}]);
    expect(out.proposals).toEqual([]);expect(out.reply).toContain('Fixture roster change');
    expect(out.reply).not.toContain('Try fewer legs');
  });
  it('renders pinned model provenance independently of application code and preserves exact-line simulation checks',async()=>{
    const oldEnv={...env(),modelVersion:'689a4ce49f8e88930c2c90695bf96ba8f5b150de',materialByGame:{g1:verifiedMaterial()}};
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA','e354219848fba944fba506af1fa643dd9845712a');
    try {
      const out=await runChat(oldEnv,[{role:'user',content:'Show the saved slate'}]);
      expect(out.artifacts[0].modelVersion).toBe(oldEnv.modelVersion);
      expect(out.artifacts[0].modelRun).toBe(RUN);
      expect(out.artifacts[0].inputVerification?.[0]).toContain('Inputs verified unchanged');
      const legs=fx.picks.slice(0,2).map(p=>legFromPick(p,{home:'NYK',away:'CLE'}));
      expect((await runChat({...oldEnv,slip:legs},[{role:'user',content:'Analyze my slip'}])).artifacts[0].legs).toHaveLength(2);
      fx.pack=new Uint8Array(gzipSync(pack('incompatible-run')));
      await expect(runChat({...oldEnv,slip:legs},[{role:'user',content:'Analyze my slip'}])).rejects.toThrow(/different run/);
    } finally {vi.unstubAllEnvs();}
  });
  it('does not let an old tonight constraint block a later educational question',async()=>{
    const out=await runChat(env(),[{role:'user',content:'Tonight on 2099-11-03'},{role:'user',content:'Explain expected value'}]);
    expect(out.reply).toContain('Educational explanation');expect(fx.create).not.toHaveBeenCalled();
  });
  it('revises leg count and persists exclusions before searching',async()=>{
    const history: {role:'user'|'assistant';content:string}[]=[];
    for(const text of ['Build a four-leg Knicks-player parlay','Make it three legs','No assists']) {
      history.push({role:'user',content:text});
      const out=await runChat(env(),history);expect(out.proposals[0].legs).toHaveLength(text.includes('four')?4:3);
      expect(out.proposals[0].legs.every(l=>Number(l.athlete_id)<4&&l.stat!=='ast')).toBe(true);
      history.push({role:'assistant',content:out.reply});
    }
    history.push({role:'user',content:'Use DraftKings instead'});
    const out=await runChat(env(),history);expect(out.proposals).toEqual([]);expect(out.reply).toContain('draftkings');
  });
  it('does not rename a quote when switching books and retains payout interpretation',async()=>{
    const history=[{role:'user' as const,content:'Build a four-leg Knicks parlay that pays $5 to $500'}, {role:'user' as const,content:'$5 to win $500 profit'}];
    const out=await runChat(env(),history);expect(out.reply).toContain('+10000');expect(out.reply).toContain('$505');
    expect(out.artifacts[0].facts.some(f=>f.value.includes('Fixture Book'))).toBe(true);
  });
  it('uses the newly supplied slip and calculates every leave-one-out variant',async()=>{
    const legs=fx.picks.slice(0,3).map(p=>legFromPick(p,{home:'NYK',away:'CLE'}));
    const first=await runChat({...env(),slip:legs},[{role:'user',content:'Analyze my slip'}]);expect(first.artifacts[0].legs).toHaveLength(3);
    const second=await runChat({...env(),slip:legs.slice(0,2)},[{role:'user',content:'Which leg hurts the hit chance most?'}]);
    expect(second.artifacts[0].legs).toHaveLength(2);expect(second.artifacts[1].facts).toHaveLength(2);
    expect(second.artifacts[1].facts.every(f=>f.value.includes('without this leg 10.00%'))).toBe(true);
  });
  it('does not call an old slate tonight or substitute another date',async()=>{
    const now=vi.spyOn(Date,'now').mockReturnValue(Date.parse('2026-11-03T15:00:00Z'));
    try {const out=await runChat(env(),[{role:'user',content:'Break down tonight’s Knicks game'}]);expect(out.reply).toContain('2026-11-03');expect(out.reply).toContain('2026-11-02');expect(out.artifacts).toEqual([]);}
    finally{now.mockRestore();}
  });
  it('rejects whole-ticket calculations for one invalid player or conflicting leg',async()=>{
    const legs=fx.picks.slice(0,2).map(p=>legFromPick(p,{home:'NYK',away:'CLE'}));
    await expect(runChat({...env(),slip:[legs[0],{...legs[1],athlete_id:'not-in-pack'}]},[{role:'user',content:'Analyze my slip'}])).rejects.toThrow(/cannot be verified/);
    await expect(runChat({...env(),slip:[legs[0],legs[0]]},[{role:'user',content:'Analyze my slip'}])).rejects.toThrow(/Conflicting/);
  });
  it('preserves successful tool cards through a second failing tool',async()=>{
    vi.stubEnv('ANTHROPIC_API_KEY','fixture');
    fx.create.mockResolvedValueOnce({stop_reason:'tool_use',content:[{type:'tool_use',id:'a',name:'game_analysis',input:{team:'Knicks'}},{type:'tool_use',id:'b',name:'player_analysis',input:{athlete_id:'made-up'}}]})
      .mockResolvedValueOnce({stop_reason:'end_turn',content:[{type:'text',text:'Here is your analysis.'}]});
    try {const out=await runChat(env(),[{role:'user',content:'Help me inspect basketball'}]);expect(out.artifacts[0].kind).toBe('game');expect(out.artifacts).toHaveLength(1);expect(fx.create.mock.calls[1][0].messages.at(-1).content[1].is_error).toBe(true);}
    finally{vi.unstubAllEnvs();}
  });
  it('caches duplicate tool calls and bounds a repeating provider',async()=>{
    vi.stubEnv('ANTHROPIC_API_KEY','fixture');
    fx.create.mockResolvedValue({stop_reason:'tool_use',content:[{type:'tool_use',id:'a',name:'game_analysis',input:{team:'Knicks'}}]});
    try {const out=await runChat(env(),[{role:'user',content:'Help me inspect basketball'}]);expect(out.artifacts).toHaveLength(1);expect(fx.create).toHaveBeenCalledTimes(5);}
    finally{vi.unstubAllEnvs();}
  });
  it('retains completed cards when the next provider round times out',async()=>{
    vi.stubEnv('ANTHROPIC_API_KEY','fixture');
    fx.create.mockResolvedValueOnce({stop_reason:'tool_use',content:[{type:'tool_use',id:'a',name:'game_analysis',input:{team:'Knicks'}}]}).mockRejectedValueOnce(new Error('Provider timeout'));
    try {const out=await runChat(env(),[{role:'user',content:'Help me inspect basketball'}]);expect(out.artifacts[0].kind).toBe('game');expect(out.reply).toContain('completed calculations are retained');}
    finally{vi.unstubAllEnvs();}
  });
  it('preserves offered price provenance for an explicit add command',async()=>{
    const offered=legFromPick(fx.picks[0],{home:'NYK',away:'CLE'});
    const out=await runChat({...env(),activeCandidate:[offered]},[{role:'user',content:'Add this to my slip'}]);
    expect(out.slipAction?.mode).toBe('add');expect(out.artifacts[0].legs).toEqual([offered]);
  });
  it('keeps candidate comparisons separate from another existing slip and supplies model fair odds',async()=>{
    const active=fx.picks.slice(0,3).map(p=>legFromPick(p,{home:'NYK',away:'CLE'}));
    const e={...env(),slip:active.slice(0,1),activeCandidate:active};
    const out=await runChat(e,[{role:'user',content:'Build a three-leg Knicks parlay'},{role:'user',content:'Which leg hurts the hit chance most?'}]);
    expect(out.artifacts[0].legs).toHaveLength(3);
    const fair=await runChat(e,[{role:'user',content:'What price would make this worth considering?'}]);
    expect(fair.artifacts[0].facts.some(f=>f.label==='All-win fair odds')).toBe(true);
    const current=await runChat(e,[{role:'user',content:'Analyze my slip'},{role:'user',content:'Which leg adds risk?'}]);
    expect(current.artifacts[0].legs).toHaveLength(1);
  });
  it('propagates provider timeout, and cancellation prevents provider calls',async()=>{
    vi.stubEnv('ANTHROPIC_API_KEY','fixture');fx.create.mockRejectedValue(new Error('Provider timeout'));
    try {await expect(runChat(env(),[{role:'user',content:'Help me inspect basketball'}])).rejects.toThrow('timeout');fx.create.mockClear();
      const c=new AbortController();c.abort();await expect(runChat({...env(),signal:c.signal},[{role:'user',content:'Help me inspect basketball'}])).rejects.toThrow();expect(fx.create).not.toHaveBeenCalled();}
    finally{vi.unstubAllEnvs();}
  });
});

describe("request interpretation", () => {
  it.each(["Knicks", "NYK", "NY", "New York Knicks", "new york"])("resolves %s without guessing rosters", (s) => expect(resolveTeam(s)).toBe("NYK"));
  it("rejects ambiguous city and partial substring matches", () => {
    expect(resolveTeam("Los Angeles")).toBeNull(); expect(resolveTeam("Yorker")).toBeNull();
  });
  it("parses the exact reported request as total return", () => {
    const p = parseParlayIntent("Make me a 4 leg Knicks parlay that pays $5 to $500.");
    expect(p).toMatchObject({ legs: 4, team: "NYK", scope: "team_players", target: { stake: 5, total_return: 500, profit: 495, decimal: 100, american: 9900 } });
  });
  it("distinguishes win/profit from total payout", () => {
    expect(parseParlayIntent("Make me a 4-leg Knicks parlay, $5 to win $500").target).toMatchObject({ total_return: 505, profit: 500, decimal: 101, american: 10000 });
    expect(() => payoutTarget(0, 500, "profit")).toThrow();
  });
  it("rejects payout targets whose derived odds overflow", () => {
    expect(() => payoutTarget(Number.MIN_VALUE, 500, "total_return")).toThrow(/numeric range/);
    expect(() => payoutTarget(1, 1e308, "total_return")).toThrow(/numeric range/);
  });
  it("retains explicit odds ranges and does not interpret no as New Orleans", () => {
    expect(parseParlayIntent("Build me a 3-leg parlay under +400").odds_max).toBe(400);
    expect(parseParlayIntent("4 leg Knicks parlay +800 to +1200")).toMatchObject({ odds_min: 800, odds_max: 1200 });
    expect(parseParlayIntent("4 leg Knicks parlay, no opposing players")).toMatchObject({ team: "NYK", scope: "team_players" });
  });
  it("distinguishes game participants and own-team player props", () => {
    expect(parseParlayIntent("4 leg Knicks game parlay").scope).toBe("game");
    expect(parseParlayIntent("4 Knicks player props")).toMatchObject({ team: "NYK", scope: "team_players", legs: 4 });
  });
});

describe("team membership, market search and simulation provenance", () => {
  it("rejects a different quote snapshot even when the prediction run is unchanged", async () => {
    const st = new ToolState({ ...env(), quoteSnapshotId: "expected-snapshot" });
    fx.picks = fx.picks.map(p => ({ ...p, quote_snapshot_id: "later-snapshot" }));
    await expect(st.loadPicks(["g1"])).rejects.toThrow(/New prices/);
    expect(st.picks.size).toBe(0);
  });
  it("withholds individual EV when a quote expires during simulation loading", async () => {
    const st = new ToolState(env());
    const load = st.loadPacks.bind(st), now = Date.now();
    const clock = vi.spyOn(Date, "now");
    st.loadPacks = async (...args) => { await load(...args); clock.mockReturnValue(now + 21 * 60_000); };
    try {
      const result = await findLines(st, { game_id: "g1" });
      expect(result.lines).toHaveLength(8);
      expect(result.lines.every((p) => p.ev_at_book_price == null && !p.clears_the_floor)).toBe(true);
      expect(result.lines.every((p) => p.model_chance > 0)).toBe(true);
    } finally { clock.mockRestore(); }
  });
  it("find_lines defaults to the team's own players; game scope explicitly permits opponents", async () => {
    const own = await findLines(new ToolState(env()), { team: "Knicks" });
    expect(own.lines).toHaveLength(4); expect(own.lines.every((p) => p.player_team === "NYK")).toBe(true);
    expect((await findLines(new ToolState(env()), { team: "NY", scope: "game" })).lines).toHaveLength(8);
  });
  it("includes low-probability negative-EV current markets and uses joint draws", async () => {
    const out = await buildParlays(new ToolState(env()), q);
    expect(out.eligible_markets).toBe(4); expect(out.candidates).toHaveLength(1);
    expect(out.candidates[0].hit_chance).toBeCloseTo(0.1);
    expect(out.candidates[0].model_alone_chance).toBeCloseTo(0.1);
    expect(out.candidates[0].slip_legs.every((l) => Number(l.athlete_id) < 4)).toBe(true);
  });
  it("allows opponent markets only when the game was requested", async () => {
    const out = await buildParlays(new ToolState(env()), { ...q, scope: "game", count: 10 });
    expect(out.eligible_markets).toBe(8);
    expect(out.candidates.some((p) => p.slip_legs.some((l) => Number(l.athlete_id) >= 4))).toBe(true);
  });
  it("does not substitute opponents when only three verified Knicks legs exist", async () => {
    fx.picks = fx.picks.filter((p) => p.athlete_id !== "3");
    const out = await buildParlays(new ToolState(env()), q);
    expect(out.candidates).toHaveLength(0); expect(out.eligible_markets).toBe(3);
  });
  it.each(["stale", "wrong-team", "wrong-game"])("rejects %s simulations", async (kind) => {
    fx.pack = new Uint8Array(gzipSync(pack(kind === "stale" ? "old" : RUN, kind === "wrong-team" ? "BOS" : "NYK", kind === "wrong-game" ? "g2" : "g1")));
    expect((await buildParlays(new ToolState(env()), q)).candidates).toHaveLength(0);
  });
  it("rejects truncated simulation data", () => expect(() => parsePack(pack().subarray(0, -1))).toThrow(/length/));
  it("excludes spreads even if a data source returns them", async () => {
    fx.picks.push({ ...fx.picks[0], id: 90, market: "spread", selection: "home", line: -2.5 });
    expect((await findLines(new ToolState(env()), { team: "Knicks", scope: "game" })).lines.some((l) => l.market === "spread")).toBe(false);
  });
});

describe("full ticket quote gate", () => {
  it("accounts for refunds in fair odds and withholds unknown subset payouts", async () => {
    fx.pack = new Uint8Array(gzipSync(pack(RUN, "NYK", "g1", true)));
    const single = await priceParlayTool(new ToolState(env()), { legs: [{ pick_id: 1 }] });
    expect(single.fair_price).toBe(800);
    expect(single.ev_per_dollar).toBeCloseTo(-0.6);
    const unquoted = await priceParlayTool(new ToolState(env()), { legs: [{ pick_id: 1 }, { pick_id: 2 }] });
    expect(unquoted.fair_price).toBeNull();
    expect(unquoted.ev_per_dollar).toBeNull();
    const quoted = await buildParlays(new ToolState({ ...env(), ticketQuotes: [quote()] }), q);
    expect(quoted.near_misses[0].fair_price).toBe(800);
    expect(quoted.near_misses[0].ev_per_dollar).toBeCloseTo(9.1);
  });

  it("does not use fair odds or products to claim a payout match", async () => {
    const out = await buildParlays(new ToolState(env()), { ...q, target: payoutTarget(5, 500, "total_return") });
    expect(out.status).toBe("no_verified_ticket"); expect(out.parlays).toEqual([]);
    expect(out.candidates[0].payout_match).toBe("unverified"); expect(out.candidates[0]).not.toHaveProperty("ev_per_dollar");
  });
  it("matches full quote odds, not model fair odds, against the payout target", async () => {
    const out = await buildParlays(new ToolState({ ...env(), ticketQuotes: [quote()] }), { ...q, target: payoutTarget(5, 500, "total_return") });
    expect(out.parlays).toHaveLength(0); // Current model calibration does not authorize recommendations.
    expect(out.near_misses).toHaveLength(1); expect(out.near_misses[0].book_price).toBe(9900);
    expect(out.near_misses[0].fair_price).toBe(900); expect(out.near_misses[0].ev_per_dollar).toBeCloseTo(9);
    const no = await buildParlays(new ToolState({ ...env(), ticketQuotes: [quote({ american: 900 })] }), { ...q, target: payoutTarget(5, 500, "total_return") });
    expect(no.parlays).toHaveLength(0);
  });
  it.each(["expired", "future", "old", "wrong-line", "wrong-run", "duplicate", "unknown-settlement"])("rejects a %s quote", (kind) => {
    const x = quote();
    if (kind === "expired") x.expiresAt = new Date(Date.now() - 1).toISOString();
    if (kind === "future") x.quotedAt = new Date(Date.now() + 1_000).toISOString();
    if (kind === "old") x.quotedAt = new Date(Date.now() - 600_000).toISOString();
    if (kind === "wrong-line") x.legs = x.legs.map((l, i) => i ? l : { ...l, line: 21.5 });
    if (kind === "wrong-run") x.run = "old";
    if (kind === "duplicate") x.legs = x.legs.map(() => x.legs[0]);
    if (kind === "unknown-settlement") x.settlement = "reprice" as TicketQuote["settlement"];
    expect(validTicketQuote(x, fx.picks.slice(0, 4) as TicketQuote["legs"], RUN, Date.now())).toBe(false);
  });
  it("recalculates tampered client payout arithmetic", async () => {
    const out = await buildParlays(new ToolState(env()), { ...q, target: { ...payoutTarget(5, 500, "total_return"), decimal: 2, american: 100, profit: 9000 } });
    expect(out.target).toMatchObject({ decimal: 100, american: 9900, profit: 495 });
  });
  it("matches the explicitly named opponent, not another game", async () => {
    const out = await buildParlays(new ToolState(env()), { ...q, scope: "game", opponent: "Lakers" });
    expect(out.candidates).toEqual([]); expect(out.eligible_markets).toBe(0);
  });
  it("typed full-ticket prices never unlock executable EV", async () => {
    const out = await priceParlayTool(new ToolState(env()), { legs: fx.picks.slice(0, 4).map((p) => ({ pick_id: p.id })), book_price: 9900 });
    expect(out.ev_per_dollar).toBeNull(); expect(out.recommended).toBe(false); expect(out.needs_quote).toBe(true);
  });
});

describe("chat regression", () => {
  it("prices the current slip after an unrelated performance question without LLM tool selection", async () => {
    const slip = fx.picks.slice(0, 2).map((p) => legFromPick(p, { home: "NYK", away: "CLE" }));
    const out = await runChat({ ...env(), slip }, [
      { role: "user", content: "How has the model actually done?" },
      { role: "assistant", content: "The historical backtests are retrospective." },
      { role: "user", content: "Analyze my current slip. What is its joint probability and verified executable price?" },
    ]);
    expect(out.tools).toEqual(["my_slip"]);
    expect(out.artifacts[0].legs?.map(l=>l.player)).toEqual(['Knicks Player 0','Knicks Player 1']);
    expect(out.artifacts[0].facts).toContainEqual({label:'Raw model all-win chance',value:'10.00%'});
    expect(out.artifacts[0].assumptions.join(' ')).toContain('No verified full-ticket sportsbook price');
    expect(out.reply).not.toContain("backtests");
    expect(fx.create).not.toHaveBeenCalled();
  });
  it.each([
    ["Make me a 4 leg Knicks parlay that pays $5 to $500.", "100.0 decimal (+9900)"],
    ["Make me a 4 leg Knicks game parlay that pays $5 to $500.", "both teams"],
    ["Make me a 4 leg Knicks parlay, $5 to win $500", "101.0 decimal (+10000)"],
    ["4 Knicks player props", "New York Knicks players only"],
  ])("answers %s with calculated facts", async (content, expected) => {
    const out = await runChat(env(), [{ role: "user", content }]);
    expect(out.reply).toContain(expected);
    if (!content.includes("Knicks game")) expect(out.reply).not.toContain("Opponent");
    expect(out.artifacts[0].assumptions.join(' ')).toContain('Actual sportsbook payout is unverified');
    expect(out.proposals.length).toBeGreaterThan(0);
    expect(out.proposals[0].legs).toHaveLength(4);
    expect(out.proposals[0].legs.every(l=>l.researchOnly&&l.book===null&&l.price===null)).toBe(true);
    expect(out.unverified).toEqual([]); expect(fx.create).not.toHaveBeenCalled();
  });
  it("suppresses unsupported numerical model answers even when the user supplies the same number", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "fixture");
    fx.create.mockResolvedValue({ stop_reason: "end_turn", content: [{ type: "text", text: "The book pays +9900 and has a 90% chance." }] });
    try {
      const out = await runChat(env(), [{ role: "user", content: "Is +9900 good?" }]);
      expect(out.reply).not.toContain("9900"); expect(out.reply).not.toContain("90%"); expect(out.proposals).toEqual([]);
    } finally { vi.unstubAllEnvs(); }
  });
});
