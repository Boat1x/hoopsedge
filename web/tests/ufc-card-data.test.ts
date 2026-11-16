import { afterEach, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { getUfcResearchCard } from '@/lib/ufc/card-data';
afterEach(() => vi.unstubAllGlobals());
it('keeps a card in progress visible instead of skipping to a future card', async () => {
  const competitors = [{order:1,athlete:{fullName:'Fighter One'}},{order:2,athlete:{fullName:'Fighter Two'}}];
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({events:[
    {id:'123',name:'UFC Fight Night',date:'2026-11-16T18:00:00Z',status:{type:{state:'in',completed:false}},competitions:[{id:'456',competitors,status:{type:{state:'in',completed:false}}}]},
    {id:'789',name:'UFC Next Week',date:'2026-11-23T18:00:00Z',competitions:[{id:'999',competitors}]},
  ]})));
  const result = await getUfcResearchCard('2026-11-16', Date.parse('2026-11-16T19:00:00Z'));
  expect(result).toHaveLength(1);
  expect(result[0]).toMatchObject({id:'UFC:123:456',status:'live'});
});
