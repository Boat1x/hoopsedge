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
