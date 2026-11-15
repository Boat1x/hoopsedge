// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ParlayAdvisor from '@/components/ParlayAdvisor';
import { defaultAdvisorConstraints, searchAdvisor } from '@/lib/advisor/engine';
import { targetAdvisorConstraints } from '@/lib/advisor/intent';
import { advisorSnapshot } from '@/lib/advisor/saved';
import type { AdvisorData, AdvisorEvent, AdvisorSearch } from '@/lib/advisor/types';

const now=Date.parse('2026-11-15T15:00:00Z');
const iso=(offset=0)=>new Date(now+offset).toISOString();
function fixture():AdvisorData {
  const events:AdvisorEvent[]=['a','b'].map(id=>({id,sport:'NBA',label:`Away ${id} at Home ${id}`,startsAt:iso(24*3600_000),status:'scheduled',evidenceAt:iso(),warnings:[],facts:[{id:`form-${id}`,label:'Recorded form',value:'Fixture form supports further research.',source:'Fixture',asOf:iso(-120_000)}],lean:{selectionId:`${id}-home`,basis:'recorded-model',reasonFactIds:[`form-${id}`]},selections:['home','away'].map(side=>({id:`${id}-${side}`,eventId:id,label:`${side==='home'?'Home':'Away'} ${id} to win`,market:'moneyline',side,line:null,basis:'observed-market',warnings:[],model:{probability:side==='home'?.6:.4,pushProbability:0,kind:'recorded-model',asOf:iso(-120_000),version:'fixture-v1',sourceId:'fixture-model',status:'unvalidated',validation:'Prospective performance is unvalidated.',limitations:['Fixture model uncertainty is uncalibrated.']},quotes:[{id:`${id}-${side}-quote`,bookKey:'fixture',book:'Fixture Book',american:side==='home'?225:-250,quotedAt:iso(-60_000),capturedAt:iso(-30_000),sourceId:'fixture-quote',source:'recorded-nba'}]}))}));
  return {asOf:iso(),events,warnings:['Fixture evidence only.'],demo:true};
}
const response=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
const props=()=>({initialData:fixture(),initialSports:['NBA' as const],initialDate:'2026-11-15',viewerId:'viewer-a'});
const initialConstraints=()=>({...targetAdvisorConstraints(1000,defaultAdvisorConstraints(['NBA'])),count:6});
const evaluated=(data=fixture(),constraints=initialConstraints())=>({data,result:searchAdvisor(data.events,constraints,now),interpretation:null,analysis:null});
function mockApi(overrides?: (url:string,init?:RequestInit)=>Promise<Response>|undefined){
  const mock=vi.fn((url:string,init?:RequestInit)=>{
    const custom=overrides?.(url,init);if(custom)return custom;
    if(url==='/api/advisor/tickets')return Promise.resolve(response({mode:'account',tickets:[]}));
    if(init?.method==='POST'){const body=JSON.parse(String(init.body));return Promise.resolve(response(evaluated(fixture(),body.constraints)));}
    return Promise.resolve(response(fixture()));
  });vi.stubGlobal('fetch',mock);return mock;
}
beforeEach(()=>{localStorage.clear();vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(now);});
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.useRealTimers();});

describe('ParlayAdvisor workspace',()=>{
  it('asks for a sport before loading research and permits an explicit first choice',async()=>{
    const fetch=mockApi();render(<ParlayAdvisor {...props()} initialData={null} initialSports={[]}/>);
    expect(screen.getByRole('heading',{name:'What are you following?'})).toBeTruthy();
    expect(fetch.mock.calls.every(([url])=>url==='/api/advisor/tickets')).toBe(true);
    fireEvent.click(screen.getByRole('button',{name:/NBA Basketball/}));
    await waitFor(()=>expect(fetch.mock.calls.some(([url])=>url.includes('sports=NBA&date=2026-11-15'))).toBe(true));
    await waitFor(()=>expect(screen.getByRole('button',{name:'Find my combinations'}).hasAttribute('disabled')).toBe(false));
  });

  it('submits exact target, book and kept/excluded selections without transmitting an unrestricted pool',async()=>{
    const fetch=mockApi();render(<ParlayAdvisor {...props()}/>);
    fireEvent.click(screen.getByRole('tab',{name:'Explore data'}));
    fireEvent.click(screen.getByRole('button',{name:'Keep Home a to win'}));
    fireEvent.click(screen.getByRole('button',{name:'Exclude Away b to win'}));
    fireEvent.click(screen.getByRole('tab',{name:'Build a parlay'}));
    fireEvent.click(screen.getByRole('button',{name:'+1,000'}));
    fireEvent.change(screen.getByLabelText('Sportsbook'),{target:{value:'fixture'}});
    fireEvent.click(screen.getByRole('button',{name:'Find my combinations'}));
    await screen.findByRole('heading',{name:'1 combination to consider'});
    const call=fetch.mock.calls.find(([url,init])=>url==='/api/advisor'&&init?.method==='POST');
    const body=JSON.parse(String(call?.[1]?.body));
    expect(body.constraints).toMatchObject({sports:['NBA'],preferredAmerican:1000,bookKey:'fixture',lockedSelectionIds:['a-home'],excludedSelectionIds:['b-away']});
    expect(body.constraints).not.toHaveProperty('selectionIds');
    const ticket=screen.getByRole('article',{name:'2-leg Fixture Book candidate'});
    expect(within(ticket).getByText('+956')).toBeTruthy();
    expect(ticket.textContent).not.toMatch(/hit chance|expected profit|win chance|\d+%/i);
  });

  it('replaces an exclusion with a keep rather than sending conflicting instructions',()=>{
    mockApi();render(<ParlayAdvisor {...props()}/>);
    fireEvent.click(screen.getByRole('tab',{name:'Explore data'}));
    fireEvent.click(screen.getByRole('button',{name:'Exclude Home a to win'}));
    fireEvent.click(screen.getByRole('button',{name:'Keep Home a to win'}));
    expect(screen.getByRole('button',{name:'Unlock Home a to win'}).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button',{name:'Exclude Home a to win'}).getAttribute('aria-pressed')).toBe('false');
  });

  it('displays original quote times and withholds a save after expiry',async()=>{
    mockApi();render(<ParlayAdvisor {...props()}/>);
    fireEvent.click(screen.getByRole('button',{name:'Find my combinations'}));
    await screen.findByRole('heading',{name:'1 combination to consider'});
    expect(screen.getAllByText(/1m 0s old/).length).toBeGreaterThan(0);
    expect(document.querySelector(`time[datetime="${iso(-60_000)}"]`)).toBeTruthy();
    await act(async()=>{vi.setSystemTime(now+20*60_000);window.dispatchEvent(new Event('focus'));});
    expect(screen.getByRole('button',{name:'Save research'}).hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('Quotes expired. Rebuild before saving.')).toBeTruthy();
  });

  it('ignores a completed old search after the user changes the target',async()=>{
    let finish!:(response:Response)=>void;
    mockApi((url,init)=>url==='/api/advisor'&&init?.method==='POST'?new Promise(resolve=>{finish=resolve}):undefined);
    render(<ParlayAdvisor {...props()}/>);
    fireEvent.click(screen.getByRole('button',{name:'Find my combinations'}));
    fireEvent.click(screen.getByRole('button',{name:'+5,000'}));
    await act(async()=>{finish(response(evaluated()));});
    expect(screen.queryByRole('heading',{name:'1 combination to consider'})).toBeNull();
    expect(screen.getByRole('button',{name:'+5,000'}).getAttribute('aria-pressed')).toBe('true');
  });

  it('asks for clarification without silently changing the displayed target or locks',async()=>{
    mockApi((url,init)=>{if(url!=='/api/advisor'||init?.method!=='POST')return;
      const constraints=JSON.parse(String(init.body)).constraints;
      return Promise.resolve(response({...evaluated(),result:{...evaluated().result,constraints,status:'invalid',tickets:[]},interpretation:{action:'clarify',constraints,question:'Which event?',summary:['Which event do you mean?']}}));
    });
    render(<ParlayAdvisor {...props()}/>);
    fireEvent.change(screen.getByLabelText('What would you like to explore?'),{target:{value:'Use the game I like'}});
    fireEvent.click(screen.getByRole('button',{name:'Ask Slide ↗'}));
    await screen.findByText('Which event do you mean?');
    expect(screen.getByRole('button',{name:'+1,000'}).getAttribute('aria-pressed')).toBe('true');
  });

  it('shows an NFL pass when only a market favorite is available',()=>{
    mockApi();const data=fixture();data.events=[{...data.events[0],sport:'NFL',lean:{selectionId:'a-home',basis:'market-favorite',reasonFactIds:[]},selections:data.events[0].selections.map(selection=>({...selection,model:null}))}];
    render(<ParlayAdvisor {...props()} initialData={data} initialSports={['NFL']}/>);
    fireEvent.click(screen.getByRole('tab',{name:'Slide Picks'}));
    expect(screen.getByText('A market favorite is available, but no supported Slide model pick is available.')).toBeTruthy();
    expect(screen.queryByText(/Selection model:/)).toBeNull();
  });

  it('keeps a canonical device snapshot when account saving fails',async()=>{
    mockApi((url,init)=>url==='/api/advisor/tickets'&&init?.method==='POST'?Promise.resolve(response({error:'Unavailable'},503)):undefined);
    render(<ParlayAdvisor {...props()}/>);
    fireEvent.click(screen.getByRole('button',{name:'Find my combinations'}));
    await screen.findByRole('heading',{name:'1 combination to consider'});
    fireEvent.click(screen.getByRole('button',{name:'Save research'}));
    await screen.findByText('Account saving is unavailable. A research snapshot is saved on this device only.');
    const cached=JSON.parse(localStorage.getItem('slide:advisor:tickets:v1:viewer-a')??'{}');
    expect(cached.tickets).toHaveLength(1);expect(cached.remoteIds).toEqual([]);
    expect(cached.tickets[0].legs[0]).toMatchObject({quoteId:'a-home-quote',quotedAt:iso(-60_000)});
  });

  it('does not save a misleading local copy when the server rejects a moved price',async()=>{
    mockApi((url,init)=>url==='/api/advisor/tickets'&&init?.method==='POST'?Promise.resolve(response({error:'The price moved.'},409)):undefined);
    render(<ParlayAdvisor {...props()}/>);fireEvent.click(screen.getByRole('button',{name:'Find my combinations'}));
    await screen.findByRole('heading',{name:'1 combination to consider'});fireEvent.click(screen.getByRole('button',{name:'Save research'}));
    await screen.findByText('The price moved.');
    expect(JSON.parse(localStorage.getItem('slide:advisor:tickets:v1:viewer-a')??'{}').tickets??[]).toEqual([]);
  });

  it('reconciles remote deletions while retaining unsynced device snapshots',async()=>{
    const data=fixture(), result=evaluated().result;
    const remote=advisorSnapshot(data,result,result.tickets[0],'7a4526a4-7e9a-4149-8cea-37b56a9aca25',now);
    const local={...remote,id:'f8500740-987c-474b-9633-23721ee79b62'};
    localStorage.setItem('slide:advisor:tickets:v1:viewer-a',JSON.stringify({tickets:[remote,local],remoteIds:[remote.id]}));
    mockApi();render(<ParlayAdvisor {...props()}/>);
    await waitFor(()=>expect(JSON.parse(localStorage.getItem('slide:advisor:tickets:v1:viewer-a')??'{}').tickets.map((ticket:{id:string})=>ticket.id)).toEqual([local.id]));
    expect(screen.getByText(/This device only · saved/)).toBeTruthy();
  });

  it('isolates account drafts and rejects malformed cached snapshots',async()=>{
    mockApi();localStorage.setItem('slide:advisor:tickets:v1:viewer-a',JSON.stringify({tickets:[{id:'wrong',calculatedAmerican:9999}],remoteIds:[]}));
    const {rerender}=render(<ParlayAdvisor {...props()}/>);
    fireEvent.click(screen.getByRole('tab',{name:'Explore data'}));fireEvent.click(screen.getByRole('button',{name:'Keep Home a to win'}));
    rerender(<ParlayAdvisor {...props()} viewerId="viewer-b"/>);
    fireEvent.click(screen.getByRole('tab',{name:'Explore data'}));
    expect(screen.getByRole('button',{name:'Keep Home a to win'}).getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByText(/9,999/)).toBeNull();
  });

  it('invalidates a search when its date changes and hides previous source selections',async()=>{
    let finish!:(response:Response)=>void;
    mockApi((url,init)=>url==='/api/advisor'&&init?.method==='POST'?new Promise(resolve=>{finish=resolve}):url.includes('date=2026-11-16')?Promise.resolve(response({...fixture(),events:[]})):undefined);
    render(<ParlayAdvisor {...props()}/>);fireEvent.click(screen.getByRole('button',{name:'Find my combinations'}));
    fireEvent.change(screen.getByLabelText('Research date'),{target:{value:'2026-11-16'}});
    await act(async()=>{finish(response(evaluated()));});
    expect(screen.queryByRole('heading',{name:'1 combination to consider'})).toBeNull();
    await waitFor(()=>expect(screen.getByText(/0 events · 0 selections/)).toBeTruthy());
  });

  it('restores scoped draft choices after navigation without reviving priced results',async()=>{
    const fetch=mockApi();const first=render(<ParlayAdvisor {...props()}/>);
    fireEvent.click(screen.getByRole('tab',{name:'Explore data'}));fireEvent.click(screen.getByRole('button',{name:'Keep Home a to win'}));
    fireEvent.click(screen.getByRole('tab',{name:'Build a parlay'}));fireEvent.click(screen.getByRole('button',{name:'+400'}));
    await waitFor(()=>expect(JSON.parse(localStorage.getItem('slide:advisor:draft:v1:viewer-a:NBA:2026-11-15')??'{}').constraints.lockedSelectionIds).toEqual(['a-home']));
    first.unmount();render(<ParlayAdvisor {...props()}/>);
    expect(screen.getByRole('button',{name:'+400'}).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Keep · Home a to win')).toBeTruthy();
    expect(screen.queryByRole('article',{name:/candidate/})).toBeNull();
    expect(fetch.mock.calls.some(([url,init])=>url==='/api/advisor'&&init?.method==='POST')).toBe(false);
  });

  it('keeps different dates drafts separate and restores the earlier one when revisited',async()=>{
    mockApi();render(<ParlayAdvisor {...props()}/>);
    fireEvent.click(screen.getByRole('button',{name:'+5,000'}));
    fireEvent.change(screen.getByLabelText('Research date'),{target:{value:'2026-11-16'}});
    await waitFor(()=>expect(screen.getByRole('button',{name:'Find my combinations'}).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button',{name:'+400'}));
    fireEvent.change(screen.getByLabelText('Research date'),{target:{value:'2026-11-15'}});
    await waitFor(()=>expect(screen.getByRole('button',{name:'+5,000'}).getAttribute('aria-pressed')).toBe('true'));
  });

  it('preserves kept picks when another sport is added',async()=>{
    mockApi();render(<ParlayAdvisor {...props()}/>);
    fireEvent.click(screen.getByRole('tab',{name:'Explore data'}));fireEvent.click(screen.getByRole('button',{name:'Keep Home a to win'}));
    fireEvent.click(screen.getByRole('button',{name:'NHL'}));
    await waitFor(()=>expect(screen.getByRole('button',{name:'Unlock Home a to win'}).getAttribute('aria-pressed')).toBe('true'));
    fireEvent.click(screen.getByRole('tab',{name:'Build a parlay'}));
    expect(screen.getByText('Keep · Home a to win')).toBeTruthy();
  });

  it('keeps an explicitly empty parlay pool separate from browsing Slide Picks',async()=>{
    mockApi((url,init)=>{if(url!=='/api/advisor'||init?.method!=='POST')return;
      const constraints={...JSON.parse(String(init.body)).constraints,eventIds:[]};
      return Promise.resolve(response({...evaluated(),result:{...evaluated().result,constraints,tickets:[]},interpretation:{action:'build',constraints,summary:['All selected events excluded.'],question:null}}));
    });render(<ParlayAdvisor {...props()}/>);
    fireEvent.change(screen.getByLabelText('What would you like to explore?'),{target:{value:'Exclude every event'}});fireEvent.click(screen.getByRole('button',{name:'Ask Slide ↗'}));
    await screen.findByText('All selected events excluded.');
    expect((screen.getByRole('combobox',{name:'Event'}) as HTMLSelectElement).value).toBe('__none');
    fireEvent.click(screen.getByRole('tab',{name:'Slide Picks'}));
    expect(screen.getByRole('heading',{name:'Home a to win'})).toBeTruthy();
    fireEvent.click(screen.getByRole('tab',{name:'Build a parlay'}));
    expect((screen.getByRole('combobox',{name:'Event'}) as HTMLSelectElement).value).toBe('__none');
  });

  it('clears an assistant-only pool when the user chooses a new event filter',async()=>{
    mockApi((url,init)=>{if(url!=='/api/advisor'||init?.method!=='POST')return;
      const constraints={...JSON.parse(String(init.body)).constraints,selectionIds:['a-home','a-away']};
      return Promise.resolve(response({...evaluated(),result:{...evaluated().result,constraints,tickets:[]},interpretation:{action:'build',constraints,summary:['A narrowed market pool.'],question:null}}));
    });render(<ParlayAdvisor {...props()}/>);
    fireEvent.change(screen.getByLabelText('What would you like to explore?'),{target:{value:'Use a different pool'}});fireEvent.click(screen.getByRole('button',{name:'Ask Slide ↗'}));
    await screen.findByText('A narrowed market pool.');fireEvent.click(screen.getByRole('tab',{name:'Explore data'}));
    expect((screen.getByRole('combobox',{name:'Market'}) as HTMLSelectElement).value).toBe('selected');
    fireEvent.change(screen.getByRole('combobox',{name:'Event'}),{target:{value:'b'}});
    expect((screen.getByRole('combobox',{name:'Market'}) as HTMLSelectElement).value).toBe('all');
    expect(screen.getByRole('heading',{name:'Home b to win'})).toBeTruthy();
  });

  it('shows selected event statistics and source times even when no selections were published',()=>{
    mockApi();const data=fixture();
    data.events[0]={...data.events[0],selections:[],lean:null,facts:[
      {id:'home-stats',label:'Home a recent scoring',value:'111.2 points per game across 10 completed games.',source:'NBA official game summaries',asOf:iso(-3600_000)},
      {id:'away-stats',label:'Away a recent scoring',value:'108.6 points per game across 10 completed games.',source:'NBA official game summaries',asOf:iso(-3600_000)},
    ]};
    render(<ParlayAdvisor {...props()} initialData={data}/>);fireEvent.click(screen.getByRole('tab',{name:'Explore data'}));
    fireEvent.change(screen.getByRole('combobox',{name:'Event'}),{target:{value:'a'}});
    const overview=screen.getByRole('region',{name:'Event overview: Away a at Home a'});
    expect(within(overview).getByText('Scheduled')).toBeTruthy();
    const stat=within(overview).getByText('111.2 points per game across 10 completed games.');
    expect(stat.closest('details')).toBeNull();
    expect(within(overview).getByText('108.6 points per game across 10 completed games.')).toBeTruthy();
    expect(within(overview).getByText('No current model or priced selections are published for this event. Available event facts are shown below.')).toBeTruthy();
    expect(overview.querySelector(`time[datetime="${iso(24*3600_000)}"]`)).toBeTruthy();
    expect(overview.querySelector(`time[datetime="${iso()}"]`)).toBeTruthy();
    expect(overview.querySelector(`time[datetime="${iso(-3600_000)}"]`)).toBeTruthy();
    expect(within(overview).getAllByText(/Source: NBA official game summaries/)).toHaveLength(1);
    fireEvent.change(screen.getByRole('combobox',{name:'Market'}),{target:{value:'player'}});
    expect(screen.getByRole('region',{name:'Event overview: Away a at Home a'})).toBeTruthy();
  });

  it('keeps the all-events overview compact until an event is chosen',()=>{
    mockApi();const data=fixture();data.events=data.events.map(event=>({...event,selections:[],lean:null}));
    render(<ParlayAdvisor {...props()} initialData={data}/>);fireEvent.click(screen.getByRole('tab',{name:'Explore data'}));
    expect(screen.queryByRole('region',{name:/Event overview:/})).toBeNull();
    expect(screen.getByText('Games and events · 2')).toBeTruthy();
    expect(screen.getAllByRole('button',{name:/View stats for/})).toHaveLength(2);
    expect(screen.queryByText('Fixture form supports further research.')).toBeNull();
    fireEvent.change(screen.getByRole('combobox',{name:'Event'}),{target:{value:'b'}});
    expect(screen.getByRole('region',{name:'Event overview: Away b at Home b'})).toBeTruthy();
    expect(screen.getByText('Fixture form supports further research.')).toBeTruthy();
  });

  it('explains stale-only prices without suggesting that changing the target will refresh them',async()=>{
    const data=fixture();data.events=data.events.map(event=>({...event,selections:event.selections.map(selection=>({...selection,quotes:selection.quotes.map(quote=>({...quote,quotedAt:iso(-3600_000),capturedAt:iso(-3540_000)}))}))}));
    mockApi((url,init)=>url==='/api/advisor'&&init?.method==='POST'?Promise.resolve(response(evaluated(data,JSON.parse(String(init.body)).constraints))):undefined);
    render(<ParlayAdvisor {...props()} initialData={data}/>);fireEvent.click(screen.getByRole('button',{name:'Find my combinations'}));
    await screen.findByRole('heading',{name:'Current prices are unavailable.'});
    expect(screen.getByText(/New recorded prices are needed when the existing quotes have expired/)).toBeTruthy();
    expect(screen.getByText(/Refresh data reloads published captures; it does not collect new sportsbook prices/)).toBeTruthy();
    expect(screen.getByText('Old quotes remain visible for research but cannot price a new target ticket. (4)')).toBeTruthy();
    expect(screen.queryByText(/Try another book, a broader event selection or a nearby target/)).toBeNull();
  });
});

describe('advisor UI audit regressions',()=>{
  it('browses game statistics without silently restricting a multi-event parlay',async()=>{
    const fetch=mockApi();render(<ParlayAdvisor {...props()}/>);
    fireEvent.click(screen.getByRole('tab',{name:'Explore data'}));
    fireEvent.click(screen.getByRole('button',{name:'View stats for Away a at Home a'}));
    expect(screen.getByRole('region',{name:'Event overview: Away a at Home a'})).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'Keep Home a to win'}));
    fireEvent.click(screen.getByRole('tab',{name:'Build a parlay'}));
    fireEvent.click(screen.getByRole('button',{name:'Find my combinations'}));
    await screen.findByRole('heading',{name:'1 combination to consider'});
    const input=JSON.parse(String(fetch.mock.calls.find(([url,init])=>url==='/api/advisor'&&init?.method==='POST')?.[1]?.body));
    expect(input.constraints.eventIds).toBeUndefined();expect(input.constraints.lockedSelectionIds).toEqual(['a-home']);
    fireEvent.click(screen.getByRole('tab',{name:'Explore data'}));
    fireEvent.click(screen.getByRole('button',{name:'All events'}));
    fireEvent.click(screen.getByRole('tab',{name:'Build a parlay'}));
    expect(screen.getByRole('heading',{name:'1 combination to consider'})).toBeTruthy();
  });
  it('finds events with no model selections and replaces an unusable build action with statistics',()=>{
    mockApi();const data=fixture();data.events=data.events.map(event=>({...event,selections:[]}));
    render(<ParlayAdvisor {...props()} initialData={data}/>);
    expect(screen.queryByRole('button',{name:'Find my combinations'})).toBeNull();
    expect(screen.queryByRole('button',{name:'Fewer legs'})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Explore event stats'}));
    fireEvent.change(screen.getByRole('searchbox'),{target:{value:'Home b'}});
    expect(screen.queryByRole('button',{name:'View stats for Away a at Home a'})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'View stats for Away b at Home b'}));
    expect(screen.getByRole('region',{name:'Event overview: Away b at Home b'})).toBeTruthy();
    expect(screen.getByText('Fixture form supports further research.')).toBeTruthy();
  });
  it('hides context-free shortcuts and supports arrow-key tab navigation',()=>{
    mockApi();render(<ParlayAdvisor {...props()}/>);
    expect(screen.queryByRole('button',{name:'Why this pick?'})).toBeNull();
    expect(screen.queryByRole('button',{name:'What argues against it?'})).toBeNull();
    fireEvent.change(screen.getByLabelText('Max legs'),{target:{value:'2'}});
    expect(screen.queryByRole('button',{name:'Fewer legs'})).toBeNull();
    const build=screen.getByRole('tab',{name:'Build a parlay'});build.focus();fireEvent.keyDown(build,{key:'ArrowLeft'});
    expect(screen.getByRole('tab',{name:'Explore data'}).getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(screen.getByRole('tab',{name:'Explore data'}));
  });
  it('retains unrelated remote tickets when account loading finishes after a new save',async()=>{
    const remoteData=fixture();remoteData.events.forEach(event=>event.selections.forEach(selection=>selection.quotes.forEach(quote=>{quote.bookKey='other';quote.book='Other Book';})));
    const remoteResult=searchAdvisor(remoteData.events,initialConstraints(),now);
    const remote=advisorSnapshot(remoteData,remoteResult,remoteResult.tickets[0],'7a4526a4-7e9a-4149-8cea-37b56a9aca25',now);
    let finish!:(response:Response)=>void;
    mockApi((url,init)=>{
      if(url!=='/api/advisor/tickets')return;
      if(!init?.method)return new Promise(resolve=>{finish=resolve});
      if(init.method==='POST'){const id=JSON.parse(String(init.body)).id;const result=evaluated().result;return Promise.resolve(response({mode:'account',ticket:advisorSnapshot(fixture(),result,result.tickets[0],id,now)}));}
    });
    render(<ParlayAdvisor {...props()}/>);fireEvent.click(screen.getByRole('button',{name:'Find my combinations'}));
    await screen.findByRole('heading',{name:'1 combination to consider'});fireEvent.click(screen.getByRole('button',{name:'Save research'}));
    await screen.findByText('Research ticket saved to your Slide account.');
    const full=Array.from({length:100},(_,i)=>({...remote,id:`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`}));
    await act(async()=>finish(response({mode:'account',tickets:full})));
    const saved=JSON.parse(localStorage.getItem('slide:advisor:tickets:v1:viewer-a')??'{}');
    expect(saved.tickets).toHaveLength(100);expect(saved.remoteIds).toHaveLength(100);
    expect(saved.tickets[0].book).toBe('Fixture Book');
    expect(saved.tickets.some((ticket:{book:string})=>ticket.book==='Other Book')).toBe(true);
  });
  it('does not claim a durable device save when local storage rejects it',async()=>{
    mockApi((url,init)=>url==='/api/advisor/tickets'&&init?.method==='POST'?Promise.resolve(response({error:'Unavailable'},503)):undefined);
    render(<ParlayAdvisor {...props()}/>);fireEvent.click(screen.getByRole('button',{name:'Find my combinations'}));
    await screen.findByRole('heading',{name:'1 combination to consider'});
    const fail=vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new DOMException('quota','QuotaExceededError');});
    try {
      fireEvent.click(screen.getByRole('button',{name:'Save research'}));
      await screen.findByText('Account and device saving are unavailable. This copy remains in this open page only.');
      const saved=screen.getByRole('region',{name:'Saved research tickets'});
      expect(within(saved).getByText(/This session only · share before leaving/)).toBeTruthy();
      expect(within(saved).queryByText(/This device only/)).toBeNull();
      expect(within(saved).getByText('Some tickets are only in this open page. Share a copy before leaving.')).toBeTruthy();
      fireEvent.click(screen.getByRole('button',{name:'Dismiss notification'}));
      expect(within(saved).getByText(/This session only · share before leaving/)).toBeTruthy();
    }
    finally {fail.mockRestore();}
  });
  it('updates the research URL so refresh preserves the selected sport and date',async()=>{
    window.history.replaceState(null,'','/advisor?sport=NBA&date=2026-11-15');
    mockApi();render(<ParlayAdvisor {...props()}/>);
    fireEvent.change(screen.getByLabelText('Research date'),{target:{value:'2026-11-16'}});
    await waitFor(()=>expect(new URL(window.location.href).searchParams.get('date')).toBe('2026-11-16'));
    expect(new URL(window.location.href).searchParams.get('sports')).toBe('NBA');
    expect(new URL(window.location.href).searchParams.has('sport')).toBe(false);
    window.history.replaceState(null,'','/');
  });
});


it('keeps browsing and pick explanations independent of the parlay event filter',async()=>{
 const fetch=mockApi((url,init)=>{
   if(url!=='/api/advisor'||init?.method!=='POST')return;
   const body=JSON.parse(String(init.body));
   return Promise.resolve(response({...evaluated(fixture(),body.constraints),selectedSelectionId:body.selectedSelectionId,analysis:null}));
 });
 render(<ParlayAdvisor {...props()}/>);
 fireEvent.change(screen.getByRole('combobox',{name:'Event'}),{target:{value:'a'}});
 fireEvent.click(screen.getByRole('tab',{name:'Explore data'}));
 fireEvent.change(screen.getByRole('combobox',{name:'Event'}),{target:{value:'b'}});
 expect(screen.getByRole('region',{name:'Event overview: Away b at Home b'})).toBeTruthy();
 const card=screen.getByRole('heading',{name:'Home b to win'}).closest('article')!;
 fireEvent.click(within(card).getByRole('button',{name:'Why this pick?'}));
 await screen.findByText(/Your parlay settings are unchanged/);
 const input=JSON.parse(String(fetch.mock.calls.find(([url,init])=>url==='/api/advisor'&&init?.method==='POST')?.[1]?.body));
 expect(input.constraints.eventIds).toEqual(['b']);
 fireEvent.click(screen.getByRole('button',{name:'All events'}));
 expect(screen.getByRole('button',{name:'View stats for Away a at Home a'})).toBeTruthy();
 fireEvent.click(screen.getByRole('tab',{name:'Build a parlay'}));
 expect((screen.getByRole('combobox',{name:'Event'}) as HTMLSelectElement).value).toBe('a');
});

it('reports session-only storage when a local-mode API save cannot persist',async()=>{
 mockApi((url,init)=>{
  if(url!=='/api/advisor/tickets'||init?.method!=='POST')return;
  const id=JSON.parse(String(init.body)).id,result=evaluated().result;
  return Promise.resolve(response({mode:'local',ticket:advisorSnapshot(fixture(),result,result.tickets[0],id,now)}));
 });
 render(<ParlayAdvisor {...props()}/>);fireEvent.click(screen.getByRole('button',{name:'Find my combinations'}));
 await screen.findByRole('heading',{name:'1 combination to consider'});
 const fail=vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new Error('storage unavailable')});
 try {
  fireEvent.click(screen.getByRole('button',{name:'Save research'}));
  await screen.findByText('Device saving is unavailable. This copy remains in this open page only.');
  const saved=screen.getByRole('region',{name:'Saved research tickets'});
  expect(within(saved).getByText(/This session only · share before leaving/)).toBeTruthy();
  expect(within(saved).queryByText(/This device only/)).toBeNull();
  expect(within(saved).getByText('Some tickets are only in this open page. Share a copy before leaving.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Dismiss notification'}));
  expect(within(saved).getByText(/This session only · share before leaving/)).toBeTruthy();
 }
 finally {fail.mockRestore();}
});

it.each(['local','account'] as const)('handles failed device cleanup after deleting a %s research ticket',async mode=>{
 const value=evaluated(),ticket=advisorSnapshot(value.data,value.result,value.result.tickets[0],'7a4526a4-7e9a-4149-8cea-37b56a9aca25',now);
 const storage='slide:advisor:tickets:v1:viewer-a';
 localStorage.setItem(storage,JSON.stringify({tickets:[ticket],remoteIds:mode==='account'?[ticket.id]:[]}));
 mockApi((url,init)=>url==='/api/advisor/tickets'?Promise.resolve(response(init?.method==='DELETE'?{deleted:true}:{mode,tickets:[ticket]})):undefined);
 render(<ParlayAdvisor {...props()}/>);
 await act(async()=>{await Promise.resolve();});
 const saved=screen.getByRole('region',{name:'Saved research tickets'});
 const fail=vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new Error('storage unavailable');});
 try {
  fireEvent.click(within(saved).getByRole('button',{name:'Remove'}));
  if(mode==='local') {
   await screen.findByText('This browser could not remove its saved copy. The ticket is still shown; try again when device storage is available.');
   expect(within(saved).getByRole('button',{name:'Remove'})).toBeTruthy();
   expect(within(saved).getByText(/This device only/)).toBeTruthy();
  } else {
   await screen.findByText('Removed from your account. This browser could not clear its device copy; it may reappear while offline.');
   expect(within(saved).queryByRole('button',{name:'Remove'})).toBeNull();
  }
  expect(JSON.parse(localStorage.getItem(storage)!).tickets).toHaveLength(1);
 } finally {fail.mockRestore();}
 if(mode==='local') {
  fireEvent.click(within(saved).getByRole('button',{name:'Remove'}));
  await screen.findByText('Saved research ticket removed.');
  expect(within(saved).queryByRole('button',{name:'Remove'})).toBeNull();
  expect(JSON.parse(localStorage.getItem(storage)!).tickets).toEqual([]);
 }
});
