// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SlipLegPicker } from '@/components/SlipLegPicker';
const state=vi.hoisted(()=>({legs:[] as any[],toggle:vi.fn(),started:vi.fn(()=>false)}));
vi.mock('@/components/SlipProvider',()=>({MAX_LEGS:10,useSlip:()=>{const [legPickerOpen,setLegPickerOpen]=useState(false);return {...state,legPickerOpen,setLegPickerOpen,date:'2026-11-02',now:Date.now(),quoteSnapshotId:'q',invalidated:{},retained:false}}}));
const pick={id:1,slate_date:'2026-11-02',game_id:'10',market:'moneyline',selection:'home',line:null,price:-110};
function setup(){vi.stubGlobal('fetch',vi.fn(async(url:string)=>({ok:true,json:async()=>url.includes('slip-options')?[{id:'10',home:'NYK',away:'MIA'}]:[pick]})));render(<SlipLegPicker/>);fireEvent.click(screen.getByRole('button',{name:/Add leg/}));}
afterEach(()=>{cleanup();vi.unstubAllGlobals();state.legs=[];state.toggle.mockClear()});
it('browses selections and adds without changing existing legs',async()=>{setup();await waitFor(()=>expect(screen.getByRole('button',{name:/NYK to win/})).toBeDefined());fireEvent.click(screen.getByRole('button',{name:/NYK to win/}));expect(state.toggle).toHaveBeenCalledTimes(1);expect(state.toggle.mock.calls[0][0].game_id).toBe('10');expect(state.toggle.mock.calls[0][2]).toBeNull();expect(screen.getByRole('status').textContent).toContain('added')});
it('blocks duplicate and opposite selections instead of replacing them',async()=>{state.legs=[{...pick,selection:'away'}];setup();await waitFor(()=>expect(screen.getByRole('button',{name:/NYK to win/}).hasAttribute('disabled')).toBe(true));expect(screen.getByText('Conflicts with a selected leg')).toBeDefined();expect(state.toggle).not.toHaveBeenCalled()});
it('searches and handles an empty result',async()=>{setup();await screen.findByRole('button',{name:/NYK to win/});fireEvent.change(screen.getByLabelText('Search players or markets'),{target:{value:'unmatched'}});expect(screen.getByText(/No matching selections/)).toBeDefined()});
it('does not toggle an already-selected outcome off when browsing',async()=>{state.legs=[pick];setup();const choice=await screen.findByRole('button',{name:/NYK to win/});expect(choice.hasAttribute('disabled')).toBe(true);fireEvent.click(choice);expect(state.toggle).not.toHaveBeenCalled();expect(screen.getByText('Already in your slip')).toBeDefined()});
it('loads additional selections beyond the old 150-row ceiling',async()=>{
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>({ok:true,json:async()=>url.includes('slip-options')?[{id:'10',home:'NYK',away:'MIA'}]:Array.from({length:161},(_,id)=>({...pick,id,market:'player',player:`Player ${id}`,stat:'pts',selection:'over',line:20.5}))})));
 render(<SlipLegPicker/>);fireEvent.click(screen.getByRole('button',{name:/Add leg/}));await screen.findByRole('button',{name:/Player 0 over/});
 for(let i=0;i<4;i++)fireEvent.click(screen.getByRole('button',{name:/Show .* more selections/}));
 expect(screen.getByRole('button',{name:/Player 160 over/})).toBeDefined();
});
it('ignores a previous game request even when the transport resolves after being aborted',async()=>{
 let oldResult:(v:unknown)=>void=()=>{};
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>({ok:true,json:()=>url.includes('slip-options')?Promise.resolve([{id:'10',home:'NYK',away:'MIA'},{id:'20',home:'BOS',away:'DAL'}]):url.includes('g=10')?new Promise(resolve=>{oldResult=resolve}):Promise.resolve([{...pick,id:2,game_id:'20'}])})));
 render(<SlipLegPicker/>);fireEvent.click(screen.getByRole('button',{name:/Add leg/}));await waitFor(()=>expect((screen.getByLabelText('Game') as HTMLSelectElement).value).toBe('10'));
 fireEvent.change(screen.getByLabelText('Game'),{target:{value:'20'}});await screen.findByRole('button',{name:/BOS to win/});
 oldResult([pick]);await waitFor(()=>expect(screen.queryByRole('button',{name:/NYK to win/})).toBeNull());expect(screen.getByRole('button',{name:/BOS to win/})).toBeDefined();
});
it('explains missing publication without offering empty search filters',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>[]})));render(<SlipLegPicker/>);fireEvent.click(screen.getByRole('button',{name:/Add leg/}));
 await screen.findByText(/No open games have published selections/);expect(screen.queryByLabelText('Search players or markets')).toBeNull();expect(screen.getByRole('link',{name:/choose your own winners/})).toBeDefined();
});
