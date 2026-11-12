import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {storedUfcSnapshot} from '@/lib/markets/stored-capture';
import {demoUfcSnapshots} from '@/lib/markets/demo';
vi.mock('server-only',()=>({}));
vi.mock('@/lib/env',()=>({DEMO:false}));
const fx=vi.hoisted(()=>({query:vi.fn(),limit:vi.fn()}));
vi.mock('@/lib/supabase/server',()=>({supabaseServer:async()=>({from:(table:string)=>{fx.query('from',table);const chain={select:(...args:unknown[])=>{fx.query('select',...args);return chain},eq:(...args:unknown[])=>{fx.query('eq',...args);return chain},gte:()=>chain,order:()=>chain,limit:fx.limit};return chain}})}));
import {getMarketBoard} from '@/lib/markets/data';
const now=Date.parse('2026-11-12T18:00:00Z');
function record(){const s=demoUfcSnapshots(now).at(-1)!;return {id:s.id,created_at:s.receivedAt,report:{schema:'slide-market-capture-v1',sport:'UFC',receivedAt:s.receivedAt,sourceEvents:s.events,offers:[{eventId:'fixture-UFC',cutoffAt:new Date(now+4*3600000-120000).toISOString()}]}}}
beforeEach(()=>{vi.clearAllMocks();vi.useFakeTimers().setSystemTime(now);vi.stubGlobal('fetch',vi.fn());fx.limit.mockResolvedValue({data:[record()],error:null})});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals()});
it('reads only existing UFC captures and makes no provider requests',async()=>{
 const board=await getMarketBoard();expect(board.rows).toHaveLength(2);expect(board.rows.every(r=>r.sport==='UFC')).toBe(true);
 expect(fx.query).toHaveBeenCalledWith('eq','sport','ufc');expect(fx.query).toHaveBeenCalledWith('eq','kind','capture');expect(fetch).not.toHaveBeenCalled();
 expect(board.collection.intervalMinutes).toBe(5);expect(board.collection.dailyCredits).toBe(48);
});
it('keeps a read failure explicit instead of inventing quotes',async()=>{
 fx.limit.mockResolvedValue({data:null,error:{message:'offline'}});const board=await getMarketBoard();expect(board.rows).toEqual([]);expect(board.warnings[0]).toContain('could not be read');expect(fetch).not.toHaveBeenCalled();
});
it('uses only matched UFC bout ids and the earliest verified cutoff',()=>{
 const r=record();r.report.offers.push({eventId:'fixture-UFC',cutoffAt:new Date(now+2*3600000-120000).toISOString()});
 expect(storedUfcSnapshot(r)?.ufcStarts).toEqual({'fixture-UFC':new Date(now+2*3600000).toISOString()});
 expect(storedUfcSnapshot({...r,report:{...r.report,sport:'NHL'}})).toBeNull();
 expect(storedUfcSnapshot({...r,report:{...r.report,receivedAt:'not-a-date'}})).toBeNull();
 expect(storedUfcSnapshot({...r,created_at:new Date(now-60000).toISOString()})).toBeNull();
 expect(storedUfcSnapshot({...r,report:{...r.report,offers:[]}})?.ufcStarts).toEqual({});
});
