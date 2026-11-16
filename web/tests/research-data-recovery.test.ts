import { beforeEach, expect, it, vi } from 'vitest';
import type { AdvisorEvent } from '@/lib/advisor/types';
vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({ advisor:vi.fn(), nfl:vi.fn(), card:vi.fn(), nflAdapter:vi.fn() }));
vi.mock('@/lib/nhl/data', () => ({getNhlSchedule:vi.fn(),getNhlSlateForDate:vi.fn()}));
vi.mock('@/lib/markets/game-data', () => ({getGameMarketCaptures:vi.fn()}));
vi.mock('@/lib/env', () => ({ DEMO:false }));
vi.mock('@/lib/advisor/data', () => ({ getAdvisorData:mocks.advisor }));
vi.mock('@/lib/nfl/data', () => ({ getNflSlate:mocks.nfl }));
vi.mock('@/lib/ufc/card-data', () => ({ getUfcResearchCard:mocks.card }));
vi.mock('@/lib/advisor/adapters', () => ({ advisorDate:(v:string)=>v.slice(0,10), nflAdvisorEvents:mocks.nflAdapter }));
import { getResearchData } from '@/lib/researchData';
const fight: AdvisorEvent = {id:'UFC:123:456',sport:'UFC',label:'Fighter One vs Fighter Two',startsAt:'2026-11-22T01:00:00Z',status:'scheduled',facts:[],selections:[],evidenceAt:null,lean:null,warnings:[]};
beforeEach(()=>vi.clearAllMocks());
it('keeps a current UFC card visible when model history fails', async()=>{
  mocks.card.mockResolvedValue([fight]);mocks.advisor.mockRejectedValue(Error('artifact stale'));
  const result=await getResearchData('UFC','2026-11-16');
  expect(result.events).toEqual([fight]);expect(result.warnings.join()).toMatch(/temporarily unavailable/);
});
it('never fills an empty current UFC card with historical captures', async()=>{
  mocks.card.mockResolvedValue([]);mocks.advisor.mockResolvedValue({asOf:'2026-11-16',events:[{...fight,id:'old'}],warnings:[]});
  expect((await getResearchData('UFC','2026-11-16')).events).toEqual([]);
});
it('does not attach old model evidence to a rescheduled UFC fight', async()=>{
  mocks.card.mockResolvedValue([fight]);
  mocks.advisor.mockResolvedValue({asOf:'2026-11-16',events:[{...fight,startsAt:'2026-11-15T01:00:00Z',lean:'Old model lean'}],warnings:[]});
  const result=await getResearchData('UFC','2026-11-16');
  expect(result.events[0].lean).toBeNull();
});
it('shows all NFL week dates rather than looking empty on an off-day',async()=>{
  mocks.nfl.mockResolvedValue({generatedAt:'2026-11-16T14:00:00Z',games:[{game:{startsAt:'2026-11-15T18:00:00Z'}},{game:{startsAt:'2026-11-16T20:00:00Z'}}],warnings:[]});
  mocks.nflAdapter.mockImplementation((_slate,day)=>[{id:day}]);
  const result=await getResearchData('NFL','2026-11-17');
  expect(result.events.map(e=>e.id)).toEqual(['2026-11-15','2026-11-16']);
});
