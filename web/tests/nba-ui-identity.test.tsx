import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
const fx = vi.hoisted(() => ({ game: vi.fn(), slate: vi.fn(), schedule: vi.fn(), projections: vi.fn(), picks: vi.fn(), card: vi.fn(), workbench: vi.fn(), personal: vi.fn(), markets: vi.fn(), pricePanel: vi.fn() }));
vi.mock('@/lib/dateContext', () => ({ getDateContext: async () => ({ date: '2026-11-15', today: '2026-11-15', explicit: true, serverNow: Date.parse("2026-11-15T15:00:00Z") }) }));
vi.mock('@/lib/data', () => ({ requireViewer: async () => ({ userId: 'owner', profile: {}, groups: ['g'] }), getSlate: fx.slate, getLatestSlate: async () => null, getGame: fx.game, getGames: async () => [await fx.game()], getProjections: fx.projections, getPicksForGames: fx.picks }));
vi.mock('@/lib/scheduleData', () => ({ getSchedule: fx.schedule, getNextGameDay: async () => null }));
vi.mock('@/lib/markets/game-data', () => ({ getGameMarketCaptures: fx.markets }));
vi.mock('@/components/NbaCurrentMarkets', () => ({ default: (props: unknown) => { fx.pricePanel(props); return createElement('div', null, 'Recorded sportsbook prices'); } }));
vi.mock('@/components/SlateDate', () => ({ DateNavigation: () => null }));
vi.mock('@/components/BoardRefresh', () => ({ default: () => null }));
vi.mock('@/components/MaterialStatus', () => ({ MaterialStatus: () => null }));
vi.mock('@/components/GameStatus', () => ({ GameStatus: () => null }));
vi.mock('@/components/Workbench', () => ({ default: (props: unknown) => { fx.workbench(props); return createElement('div', null, 'Model workbench'); } }));
vi.mock('@/components/PersonalPicks', () => ({ default: (props: unknown) => { fx.personal(props); return null; } }));
vi.mock('@/components/NbaSourceStats', () => ({ default: () => createElement('div', null, 'Reported team stats') }));
vi.mock('@/components/AnalysisOverview', () => ({ Availability: () => null, ModelRun: () => null, Scoreboard: () => null, TotalLine: () => null, GameCard: (props: unknown) => { fx.card(props); return createElement('div', null, 'Model forecast'); } }));
import GamePage from '@/app/(app)/game/[id]/page';
import BoardPage from '@/app/(app)/nba/page';
const recorded = { game_id: '10', slate_date: '2026-11-15', home_abbr: 'BOS', away_abbr: 'DAL', home_name: 'Boston', away_name: 'Dallas', start_utc: '2026-11-15T23:00:00Z', p_home_win: .6, home_mu: 110, away_mu: 108, total_mu: 218 };
const scheduled = { ...recorded, status: 'scheduled' };
const gamePage = () => GamePage({ params: Promise.resolve({ id: '10' }), searchParams: Promise.resolve({}) });
beforeEach(() => {
  vi.clearAllMocks(); fx.markets.mockResolvedValue({ captures: [], warnings: [] }); fx.game.mockResolvedValue(recorded); fx.slate.mockResolvedValue({ slate_date: '2026-11-15', run_at: '2026-11-15T12:00:00Z', model_version: 'research', meta: {}, injury_notes: [] });
  fx.schedule.mockResolvedValue({ sport: 'nba', schedule_date: '2026-11-15', status: 'verified', coverage: 'complete', games: [scheduled] });
  fx.projections.mockResolvedValue([]); fx.picks.mockResolvedValue([]);
});
it('withholds rescheduled projections and quote controls while preserving reported stats', async () => {
  fx.schedule.mockResolvedValue({ status: 'verified', coverage: 'complete', games: [{ ...scheduled, start_utc: '2026-11-16T00:00:00Z' }] });
  const html = renderToStaticMarkup(await gamePage());
  expect(html).toContain('Reported team stats'); expect(html).toContain('game details have changed');
  expect(html).not.toContain('Model workbench'); expect(fx.projections).not.toHaveBeenCalled(); expect(fx.picks).not.toHaveBeenCalled();
});
it('does not attach an old forecast to changed home and away teams', async () => {
  fx.schedule.mockResolvedValue({ status: 'verified', coverage: 'complete', games: [{ ...scheduled, home_abbr: 'NYK' }] });
  renderToStaticMarkup(await gamePage()); expect(fx.workbench).not.toHaveBeenCalled();
});
it('keeps a removed game out of current model controls when the verified schedule is complete', async () => {
  fx.schedule.mockResolvedValue({ status: 'verified', coverage: 'complete', games: [] });
  const html = renderToStaticMarkup(await gamePage()); expect(html).toContain('recorded forecast does not match'); expect(fx.workbench).not.toHaveBeenCalled();
});
it('gives useful game research and pick links without a publication', async () => {
  fx.slate.mockResolvedValue(null);
  const html = renderToStaticMarkup(await gamePage()); expect(html).toContain('Reported team stats'); expect(html).toContain('Choose your picks'); expect(html).toContain('/advisor?sport=NBA');
});
it('preserves the compatible game when one player research source fails', async () => {
  fx.projections.mockRejectedValue(Error('projection outage'));
  const html = renderToStaticMarkup(await gamePage()); expect(html).toContain('could not be loaded'); expect(fx.workbench).toHaveBeenCalledWith(expect.objectContaining({ projections: [], picks: [] }));
});
it('uses the same schedule identity guard on research cards as on personal picks', async () => {
  fx.schedule.mockResolvedValue({ sport: 'nba', schedule_date: '2026-11-15', status: 'verified', coverage: 'complete', games: [{ ...scheduled, start_utc: '2026-11-16T00:00:00Z' }] });
  const html = renderToStaticMarkup(await BoardPage({ searchParams: Promise.resolve({ view: 'research' }) }));
  expect(fx.card).not.toHaveBeenCalled(); expect(html).toContain('View stats');
  renderToStaticMarkup(await BoardPage({ searchParams: Promise.resolve({}) }));
  expect(fx.personal.mock.calls[0][0].games[0]).toMatchObject({ homeProbability: null, quote: null });
});
it('keeps compatible research cards available', async () => {
  renderToStaticMarkup(await BoardPage({ searchParams: Promise.resolve({ view: 'research' }) })); expect(fx.card).toHaveBeenCalledOnce();
});

it('shows independently verified NBA prices without claiming a missing forecast', async () => {
  const { buildGameMarketCapture } = await import('@/lib/markets/capture');
  const now=Date.parse('2026-11-15T15:00:00Z'), received='2026-11-15T14:59:59Z';
  const game={...scheduled,home_name:'Boston Celtics',away_name:'Dallas Mavericks'};
  fx.slate.mockResolvedValue(null);fx.schedule.mockResolvedValue({status:'verified',coverage:'complete',games:[game]});
  const report=buildGameMarketCapture('NBA',[{id:'provider',sport_key:'basketball_nba',home_team:game.home_name,away_team:game.away_name,commence_time:game.start_utc,bookmakers:[{key:'draftkings',title:'DraftKings',markets:[{key:'h2h',last_update:received,outcomes:[{name:game.home_name,price:-120},{name:game.away_name,price:110}]}]}]}],received,received,now);
  fx.markets.mockResolvedValue({captures:[{id:'a'.repeat(64),created_at:new Date(now).toISOString(),report}],warnings:[]});
  renderToStaticMarkup(await BoardPage({searchParams:Promise.resolve({})}));
  expect(fx.personal.mock.calls[0][0].games[0]).toMatchObject({homeProbability:null,quote:{book:'DraftKings',home:-120,away:110}});
  renderToStaticMarkup(await gamePage());expect(fx.pricePanel.mock.calls[0][0].markets).toHaveLength(1);expect(fx.workbench).not.toHaveBeenCalled();
});
