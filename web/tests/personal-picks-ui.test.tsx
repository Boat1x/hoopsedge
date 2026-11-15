// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PersonalPicks from '@/components/PersonalPicks';
import type { PersonalPickGame, PersonalTicket } from '@/lib/personalPicks';

const now=Date.parse('2026-11-15T15:00:00Z');
const games:PersonalPickGame[]=['1','2'].map(id=>({id,startTime:'2026-11-15T22:00:00Z',status:'scheduled',home:{id:`h${id}`,name:`Home ${id}`,abbr:`H${id}`},away:{id:`a${id}`,name:`Away ${id}`,abbr:`A${id}`}}));
const ticket:PersonalTicket={id:'e38c7061-3b17-44f1-81cf-75918e91017b',sport:'NBA',createdAt:new Date(now).toISOString(),legs:games.map(game=>({gameId:game.id,side:'home',label:game.home.name,matchup:`A${game.id} at H${game.id}`,startTime:game.startTime!}))};
const key='slide:tickets:v1:user-a:NBA';
const props={sport:'NBA' as const,viewerId:'user-a',games,scope:'2026-11-15',serverNow:now};
const response=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
beforeEach(()=>{localStorage.clear();vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(now);});
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.restoreAllMocks();vi.useRealTimers();window.history.replaceState(null,'','/');});

describe('personal ticket account sync',()=>{
  it('loads an account ticket into a clean device without treating it as a placed bet',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response({mode:'account',tickets:[ticket]})));
    render(<PersonalPicks {...props}/>);
    await waitFor(()=>expect(screen.getByText('2-leg NBA parlay')).toBeTruthy());
    expect(screen.getByText(/Account tickets follow you/)).toBeTruthy();
    await waitFor(()=>expect(JSON.parse(localStorage.getItem(key)??'[]')).toEqual([ticket]));
  });
  it('does not resurrect an account ticket deleted on another device',async()=>{
    localStorage.setItem(key,JSON.stringify([ticket]));localStorage.setItem(`${key}:synced`,JSON.stringify([ticket.id]));
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response({mode:'account',tickets:[]})));
    render(<PersonalPicks {...props}/>);
    await waitFor(()=>expect(localStorage.getItem(key)).toBe('[]'));
    expect(screen.queryByText('2-leg NBA parlay')).toBeNull();
  });
  it('preserves the device copy and explains an account save outage',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockImplementation((_url,init)=>Promise.resolve(init?.method==='POST'?response({error:'unavailable'},503):response({mode:'account',tickets:[]}))));
    render(<PersonalPicks {...props}/>);
    await act(async()=>{await Promise.resolve();});
    fireEvent.click(screen.getByRole('button',{name:'Pick Home 1 to win'}));
    fireEvent.click(screen.getByRole('button',{name:'Pick Home 2 to win'}));
    fireEvent.click(screen.getByRole('button',{name:'Create parlays'}));
    fireEvent.click(screen.getByRole('button',{name:'Save parlay'}));
    await waitFor(()=>expect(screen.getByRole('status').textContent).toContain('Account sync is unavailable'));
    expect(JSON.parse(localStorage.getItem(key)??'[]')).toHaveLength(1);
    expect(screen.getByRole('button',{name:'Sync'})).toBeTruthy();
  });
  it('keeps accounts and date-specific drafts isolated',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockImplementation(()=>Promise.resolve(response({mode:'local',tickets:[]}))));
    localStorage.setItem('slide:picks:v1:user-a:NBA:2026-11-15',JSON.stringify([{gameId:'1',side:'home'}]));
    const {rerender}=render(<PersonalPicks {...props}/>);
    await waitFor(()=>expect(screen.getByRole('button',{name:'Pick Home 1 to win'}).getAttribute('aria-pressed')).toBe('true'));
    rerender(<PersonalPicks {...props} viewerId="user-b"/>);
    await waitFor(()=>expect(screen.getByRole('button',{name:'Pick Home 1 to win'}).getAttribute('aria-pressed')).toBe('false'));
    expect(localStorage.getItem('slide:picks:v1:user-a:NBA:2026-11-15')).toContain('home');
  });
  it('does not resurrect tickets when two account deletions finish out of order',async()=>{
    const second={...ticket,id:'34dcd933-62b7-4aa4-a547-67bc322e4a8f'};
    const pending=new Map<string,(value:Response)=>void>();
    vi.stubGlobal('fetch',vi.fn().mockImplementation((_url,init)=>{
      if(init?.method==='DELETE') return new Promise<Response>(resolve=>pending.set(JSON.parse(init.body).id,resolve));
      return Promise.resolve(response({mode:'account',tickets:[ticket,second]}));
    }));
    render(<PersonalPicks {...props}/>);
    await waitFor(()=>expect(screen.getAllByText('2-leg NBA parlay')).toHaveLength(2));
    const removes=screen.getAllByRole('button',{name:'Remove'});
    fireEvent.click(removes[0]);fireEvent.click(removes[1]);
    await act(async()=>{pending.get(second.id)!(response({deleted:true}));});
    await act(async()=>{pending.get(ticket.id)!(response({deleted:true}));});
    await waitFor(()=>expect(screen.queryByText('2-leg NBA parlay')).toBeNull());
    expect(localStorage.getItem(key)).toBe('[]');
  });
  it('ignores an older load response after saving a new account ticket',async()=>{
    let finishLoad!:(value:Response)=>void;
    vi.stubGlobal('fetch',vi.fn().mockImplementation((_url,init)=>{
      if(init?.method==='POST') return Promise.resolve(response({mode:'account',ticket:JSON.parse(init.body).ticket}));
      return new Promise<Response>(resolve=>{finishLoad=resolve;});
    }));
    render(<PersonalPicks {...props}/>);
    fireEvent.click(screen.getByRole('button',{name:'Pick Home 1 to win'}));
    fireEvent.click(screen.getByRole('button',{name:'Pick Home 2 to win'}));
    fireEvent.click(screen.getByRole('button',{name:'Create parlays'}));
    fireEvent.click(screen.getByRole('button',{name:'Save parlay'}));
    await waitFor(()=>expect(screen.getByRole('status').textContent).toContain('saved to your Slide account'));
    await act(async()=>{finishLoad(response({mode:'account',tickets:[]}));});
    expect(screen.getByText('2-leg NBA parlay')).toBeTruthy();
    expect(screen.queryByRole('button',{name:'Sync'})).toBeNull();
  });
  it('merges unrelated account tickets when a draft is saved before the account load finishes',async()=>{
    let finishLoad!:(value:Response)=>void;
    vi.stubGlobal('fetch',vi.fn().mockImplementation((_url,init)=>{
      if(init?.method==='POST') return Promise.resolve(response({mode:'account',ticket:JSON.parse(init.body).ticket}));
      return new Promise<Response>(resolve=>{finishLoad=resolve;});
    }));
    render(<PersonalPicks {...props}/>);
    fireEvent.click(screen.getByRole('button',{name:'Pick Home 1 to win'}));
    fireEvent.click(screen.getByRole('button',{name:'Pick Home 2 to win'}));
    fireEvent.click(screen.getByRole('button',{name:'Create parlays'}));
    fireEvent.click(screen.getByRole('button',{name:'Save parlay'}));
    await waitFor(()=>expect(screen.getByRole('status').textContent).toContain('saved to your Slide account'));
    const older={...ticket,legs:ticket.legs.map(leg=>({...leg,side:'away' as const,label:'An earlier pick'}))};
    await act(async()=>{finishLoad(response({mode:'account',tickets:[older]}));});
    expect(screen.getAllByText('2-leg NBA parlay')).toHaveLength(2);
    const stored=JSON.parse(localStorage.getItem(key)??'[]');
    expect(stored).toHaveLength(2);expect(stored.some((row:PersonalTicket)=>row.id===ticket.id)).toBe(true);
    expect(screen.queryByRole('button',{name:'Sync'})).toBeNull();
  });
  it('does not restore a ticket deleted while the initial account load is in flight',async()=>{
    localStorage.setItem(key,JSON.stringify([ticket]));localStorage.setItem(`${key}:synced`,JSON.stringify([ticket.id]));
    let finishLoad!:(value:Response)=>void;
    vi.stubGlobal('fetch',vi.fn().mockImplementation((_url,init)=>init?.method==='DELETE'
      ? Promise.resolve(response({deleted:true})) : new Promise<Response>(resolve=>{finishLoad=resolve;})));
    render(<PersonalPicks {...props}/>);
    fireEvent.click(screen.getByRole('button',{name:'Remove'}));
    await waitFor(()=>expect(screen.queryByText('2-leg NBA parlay')).toBeNull());
    await act(async()=>{finishLoad(response({mode:'account',tickets:[ticket]}));});
    expect(screen.queryByText('2-leg NBA parlay')).toBeNull();expect(localStorage.getItem(key)).toBe('[]');
  });
  it('keeps multiple rapid saves and turns saved combinations into a clear disabled state',async()=>{
    const third={...games[0],id:'3',home:{id:'h3',name:'Home 3',abbr:'H3'},away:{id:'a3',name:'Away 3',abbr:'A3'}};
    const post=vi.fn();
    vi.stubGlobal('fetch',vi.fn().mockImplementation((_url,init)=>{
      if(init?.method==='POST'){post();return new Promise(()=>{});}
      return Promise.resolve(response({mode:'account',tickets:[]}));
    }));
    render(<PersonalPicks {...props} games={[...games,third]}/>);
    await act(async()=>{await Promise.resolve();});
    for(const id of ['1','2','3'])fireEvent.click(screen.getByRole('button',{name:`Pick Home ${id} to win`}));
    fireEvent.click(screen.getByRole('button',{name:'Create parlays'}));
    const buttons=screen.getAllByRole('button',{name:'Save parlay'});
    fireEvent.click(buttons[0]);fireEvent.click(buttons[1]);fireEvent.click(buttons[0]);
    expect(JSON.parse(localStorage.getItem(key)??'[]')).toHaveLength(2);expect(post).toHaveBeenCalledTimes(2);
    expect(screen.getAllByRole('button',{name:'Saving…'}).every(button=>(button as HTMLButtonElement).disabled)).toBe(true);
  });
  it('checks the clock again at save time instead of relying on the last UI tick',async()=>{
    const soon=games.map(game=>({...game,startTime:new Date(now+121_000).toISOString()}));
    const fetcher=vi.fn().mockResolvedValue(response({mode:'local',tickets:[]}));vi.stubGlobal('fetch',fetcher);
    render(<PersonalPicks {...props} games={soon}/>);
    await act(async()=>{await Promise.resolve();});
    fireEvent.click(screen.getByRole('button',{name:'Pick Home 1 to win'}));fireEvent.click(screen.getByRole('button',{name:'Pick Home 2 to win'}));
    fireEvent.click(screen.getByRole('button',{name:'Create parlays'}));vi.setSystemTime(now+1_100);
    fireEvent.click(screen.getByRole('button',{name:'Save parlay'}));
    expect(screen.getByRole('status').textContent).toContain('has closed');
    expect(fetcher.mock.calls.every(([,init])=>!init?.method)).toBe(true);
  });
  it('does not claim device persistence when both storage and account sync fail',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockImplementation((_url,init)=>Promise.resolve(init?.method==='POST'?response({},503):response({mode:'account',tickets:[]}))));
    render(<PersonalPicks {...props}/>);await act(async()=>{await Promise.resolve();});
    vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new Error('storage blocked');});
    fireEvent.click(screen.getByRole('button',{name:'Pick Home 1 to win'}));fireEvent.click(screen.getByRole('button',{name:'Pick Home 2 to win'}));
    fireEvent.click(screen.getByRole('button',{name:'Create parlays'}));fireEvent.click(screen.getByRole('button',{name:'Save parlay'}));
    await waitFor(()=>expect(screen.getByRole('status').textContent).toContain('only open on this page'));
    expect(screen.getByRole('button',{name:'This session only'})).toBeTruthy();
  });
  it('opens a saved-ticket deep link and reads valid tickets even when the draft is corrupt',async()=>{
    window.history.replaceState(null,'','/nba?view=picks#saved-parlays');
    localStorage.setItem('slide:picks:v1:user-a:NBA:2026-11-15','broken');localStorage.setItem(key,JSON.stringify([ticket]));
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response({mode:'local',tickets:[]})));
    render(<PersonalPicks {...props}/>);
    await waitFor(()=>expect(screen.getByText('2-leg NBA parlay')).toBeTruthy());
    expect(document.getElementById('saved-parlays')?.hasAttribute('open')).toBe(true);
  });
  it('trims team searches and offers a working reset when no games match',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response({mode:'local',tickets:[]})));
    render(<PersonalPicks {...props}/>);
    fireEvent.change(screen.getByRole('searchbox'),{target:{value:' Home 1 '}});
    expect(screen.getByRole('button',{name:'Pick Home 1 to win'})).toBeTruthy();expect(screen.queryByRole('button',{name:'Pick Home 2 to win'})).toBeNull();
    fireEvent.change(screen.getByRole('searchbox'),{target:{value:'no match'}});
    fireEvent.click(screen.getByRole('button',{name:'Clear search'}));
    expect(screen.getAllByRole('button',{name:/Pick Home/})).toHaveLength(2);
  });
  it('omits unusable builder controls when the slate is empty while keeping saved tickets available',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response({mode:'local',tickets:[]})));
    render(<PersonalPicks {...props} games={[]}/>);
    expect(screen.queryByRole('button',{name:'Create parlays'})).toBeNull();
    expect(screen.getByText(/No games available for this slate/)).toBeTruthy();
    expect(screen.getByText('Saved parlays',{selector:'summary'})).toBeTruthy();
  });
  it.each(['local','account'] as const)('handles failed device cleanup after deleting a %s parlay',async mode=>{
    localStorage.setItem(key,JSON.stringify([ticket]));
    if(mode==='account')localStorage.setItem(`${key}:synced`,JSON.stringify([ticket.id]));
    vi.stubGlobal('fetch',vi.fn().mockImplementation((_url,init)=>Promise.resolve(response(init?.method==='DELETE'?{deleted:true}:{mode,tickets:[ticket]}))));
    render(<PersonalPicks {...props}/>);await act(async()=>{await Promise.resolve();});
    const fail=vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new Error('storage unavailable');});
    fireEvent.click(screen.getByRole('button',{name:'Remove'}));
    if(mode==='local') {
      await waitFor(()=>expect(screen.getByRole('status').textContent).toContain('could not remove its saved copy'));
      expect(screen.getByText('2-leg NBA parlay')).toBeTruthy();
      expect(screen.getByRole('button',{name:'Remove'})).toBeTruthy();
    } else {
      await waitFor(()=>expect(screen.getByRole('status').textContent).toContain('Removed from your account'));
      expect(screen.queryByText('2-leg NBA parlay')).toBeNull();
      expect(screen.getByRole('status').textContent).toContain('could not clear its device copy');
    }
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual([ticket]);fail.mockRestore();
    if(mode==='local') {
      fireEvent.click(screen.getByRole('button',{name:'Remove'}));
      await waitFor(()=>expect(screen.queryByText('2-leg NBA parlay')).toBeNull());
      expect(localStorage.getItem(key)).toBe('[]');
    }
  });
});
