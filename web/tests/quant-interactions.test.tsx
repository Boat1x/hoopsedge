// @vitest-environment jsdom
import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import QuantDesk from '@/components/QuantDesk';
import { QuantPortfolioProvider, useQuantPortfolio } from '@/components/QuantPortfolio';
import type { Candidate, DeskData } from '@/lib/quant/types';

const now=Date.parse('2026-11-15T15:00:00Z');
const candidate=(id:string,eventId=id):Candidate=>({id,sport:'NBA',eventId,event:`Event ${eventId}`,participant:`Team ${id}`,label:`Team ${id} to win`,market:'moneyline',line:null,selection:'home',book:'Book A',price:110,quotedAt:new Date(now-1000).toISOString(),startsAt:new Date(now+3_600_000).toISOString(),modelVersion:'v1',predictionId:'run-1',asOf:new Date(now).toISOString(),pModel:.6,pPush:0,pMarket:.5,samplingInterval:null,passReasons:[],source:'test'});
const first=candidate('a'),second=candidate('b');
const data:DeskData={sport:'NBA',asOf:new Date(now).toISOString(),candidates:[first,second],warnings:[],publisher:null,performance:null,totalCandidates:2};
type Position={candidate:Candidate;stake:number};
function PortfolioSeed({positions}:{positions:Position[]}) {
  const portfolio=useQuantPortfolio();
  useEffect(()=>portfolio.setPositions(positions),[positions,portfolio.setPositions]);
  return <output data-testid="positions">{JSON.stringify(portfolio.positions.map(position=>({id:position.candidate.id,stake:position.stake})))}</output>;
}
const empty:Position[]=[];
function mount(positions=empty){return render(<QuantPortfolioProvider><PortfolioSeed positions={positions}/><QuantDesk data={data} bankroll={1000}/></QuantPortfolioProvider>);}
const choose=()=>fireEvent.change(screen.getByLabelText('Event'),{target:{value:'a'}});
const ask=()=>fireEvent.click(screen.getByRole('button',{name:'Run research analysis'}));
const result=(text:string)=>new Response(JSON.stringify({analysis:{status:'computed',summary:[{text,evidenceIds:['fact']}],counterpoints:[],evidence:{sport:'NBA',title:'Selection',modelVersion:'v1',asOf:data.asOf,source:'test',facts:[],limitations:[]}}}),{status:200});
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(now);});
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.useRealTimers();});

describe('research request lifecycle',()=>{
  it('aborts invalidated work and an older completion cannot release a newer request',async()=>{
    const pending:Array<{resolve:(response:Response)=>void;signal:AbortSignal}>=[];
    vi.stubGlobal('fetch',vi.fn().mockImplementation((_url,init)=>new Promise<Response>(resolve=>pending.push({resolve,signal:init.signal}))));
    mount();choose();ask();
    fireEvent.change(screen.getByLabelText('Probability stress'),{target:{value:'5'}});
    expect(pending[0].signal.aborted).toBe(true);
    expect((screen.getByRole('button',{name:'Run research analysis'}) as HTMLButtonElement).disabled).toBe(false);
    ask();
    await act(async()=>{pending[0].resolve(result('Obsolete result'));});
    expect(screen.queryByText('Obsolete result')).toBeNull();
    expect((screen.getByRole('button',{name:'Checking evidence…'}) as HTMLButtonElement).disabled).toBe(true);
    await act(async()=>{pending[1].resolve(result('Current result'));});
    expect(screen.getByText('Current result')).toBeTruthy();
    expect((screen.getByRole('button',{name:'Run research analysis'}) as HTMLButtonElement).disabled).toBe(false);
  });

  it.each(['event','filter','question','worksheet','tab'] as const)('cancels research when %s changes',async change=>{
    let signal:AbortSignal|undefined;
    vi.stubGlobal('fetch',vi.fn().mockImplementation((_url,init)=>{signal=init.signal;return new Promise(()=>{});}));
    mount();choose();ask();
    if(change==='event')fireEvent.change(screen.getByLabelText('Event'),{target:{value:'b'}});
    if(change==='filter')fireEvent.change(screen.getByLabelText('Find a selection'),{target:{value:'Team'}});
    if(change==='question')fireEvent.change(screen.getByLabelText('Ask about this selection'),{target:{value:'Another question'}});
    if(change==='worksheet')fireEvent.click(screen.getByRole('button',{name:'Add to risk worksheet'}));
    if(change==='tab')fireEvent.click(screen.getByRole('button',{name:'Performance'}));
    expect(signal?.aborted).toBe(true);
    if(change==='tab')fireEvent.click(screen.getByRole('button',{name:'Research'}));
    expect((screen.getByRole('button',{name:'Run research analysis'}) as HTMLButtonElement).disabled).toBe(false);
  });

  it('times out even if a stalled fetch ignores abort, permits retry, and ignores the late result',async()=>{
    const pending:Array<{resolve:(response:Response)=>void;signal:AbortSignal}>=[];
    vi.stubGlobal('fetch',vi.fn().mockImplementation((_url,init)=>new Promise<Response>(resolve=>pending.push({resolve,signal:init.signal}))));
    mount();choose();ask();
    await act(async()=>{await vi.advanceTimersByTimeAsync(90_000);});
    expect(pending[0].signal.aborted).toBe(true);expect(screen.getByRole('alert').textContent).toContain('timed out');
    ask();await act(async()=>{pending[0].resolve(result('Too late'));});
    expect(screen.queryByText('Too late')).toBeNull();expect(screen.getByRole('button',{name:'Checking evidence…'})).toBeTruthy();
    await act(async()=>{pending[1].resolve(result('Retry result'));});
    expect(screen.getByText('Retry result')).toBeTruthy();expect(screen.queryByRole('alert')).toBeNull();
  });

  it('aborts pending research when leaving the component',()=>{
    let signal:AbortSignal|undefined;
    vi.stubGlobal('fetch',vi.fn().mockImplementation((_url,init)=>{signal=init.signal;return new Promise(()=>{});}));
    const view=mount();choose();ask();view.unmount();expect(signal?.aborted).toBe(true);
  });
});

describe('worksheet actions',()=>{
  it('shows an unchanged position as already added and updates it in place at the 40-position limit',()=>{
    const positions=[{candidate:first,stake:25},...Array.from({length:39},(_,i)=>({candidate:candidate(`other-${i}`),stake:10}))];
    mount(positions);choose();
    expect((screen.getByLabelText('Hypothetical stake') as HTMLInputElement).value).toBe('25');
    expect((screen.getByRole('button',{name:'In worksheet'}) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Hypothetical stake'),{target:{value:'35'}});
    const update=screen.getByRole('button',{name:'Update worksheet'});expect((update as HTMLButtonElement).disabled).toBe(false);fireEvent.click(update);
    const rows=JSON.parse(screen.getByTestId('positions').textContent!);
    expect(rows).toHaveLength(40);expect(rows.filter((row:{id:string})=>row.id==='a')).toEqual([{id:'a',stake:35}]);
    expect((screen.getByRole('button',{name:'In worksheet'}) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Event'),{target:{value:'b'}});
    expect((screen.getByRole('button',{name:'Add to risk worksheet'}) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/worksheet has 40 selections/)).toBeTruthy();
  });
});
