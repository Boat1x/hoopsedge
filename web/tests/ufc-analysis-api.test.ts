import {beforeEach,describe,it,expect,vi} from 'vitest';
const mocks=vi.hoisted(()=>({viewer:vi.fn(),forecast:vi.fn(),explain:vi.fn()}));
vi.mock('server-only',()=>({}));
vi.mock('@/lib/env',()=>({DEMO:false}));
vi.mock('@/lib/data',()=>({getViewer:mocks.viewer}));
vi.mock('@/lib/ufc/analysis-data',()=>({analyzeUfcFight:mocks.forecast}));
vi.mock('@/lib/ufc/explanation',()=>({explainUfcEvidence:mocks.explain}));
vi.mock('@/lib/ufc/market-evidence',()=>({ufcMarketEvidence:async()=>[]}));
import {POST} from '@/app/api/ufc/analysis/route';
import {sameOrigin} from '@/lib/assistant/http';
const request=(body:unknown,origin='http://localhost')=>new Request('http://localhost/api/ufc/analysis',{method:'POST',headers:{origin},body:JSON.stringify(body)});
const valid={eventId:'600061400',fightId:'401913646',question:'Explain both sides'};
beforeEach(()=>{vi.clearAllMocks();mocks.viewer.mockResolvedValue({userId:'qa',groups:[{}]});mocks.forecast.mockResolvedValue({probability:.5,evidence:{sport:'UFC',facts:[]}});mocks.explain.mockResolvedValue({status:'unavailable'})});
describe('UFC evidence endpoint',()=>{
 it('requires same-origin membership before accessing feeds or the LLM',async()=>{
  expect((await POST(request(valid,'https://evil.example'))).status).toBe(403);mocks.viewer.mockResolvedValue(null);expect((await POST(request(valid))).status).toBe(401);expect(mocks.forecast).not.toHaveBeenCalled();
 });
 it.each([{...valid,eventId:'https://evil.example'},{...valid,fightId:'../secrets'},{...valid,question:'a'.repeat(2001)},{...valid,padding:'x'.repeat(9000)}])('bounds request inputs',async body=>{expect((await POST(request(body))).status).toBe(400);expect(mocks.forecast).not.toHaveBeenCalled()});
 it('uses server calculations regardless of posted probabilities and preserves evidence on LLM failure',async()=>{
  const r=await POST(request({...valid,probability:1,modelVersion:'invented',evidence:[{p:1}]}));expect(r.status).toBe(200);expect(mocks.forecast).toHaveBeenCalledWith(valid.eventId,valid.fightId,false);expect((await r.json()).forecast.probability).toBe(.5);expect(r.headers.get('cache-control')).toBe('private, no-store');
 });
 it('recognizes the actual browser authority behind a local proxy',()=>{
  expect(sameOrigin(new Request('http://localhost:3045/api/ufc/analysis',{headers:{host:'127.0.0.1:3045',origin:'http://127.0.0.1:3045'}}))).toBe(true);
  expect(sameOrigin(new Request('https://slide.example/api',{headers:{host:'slide.example',origin:'https://evil.example','x-forwarded-host':'evil.example'}}))).toBe(false);
 });
});
