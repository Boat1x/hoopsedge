// @vitest-environment jsdom
import React from 'react';
import {afterEach,it,expect,vi} from 'vitest';
import {render,screen,fireEvent,cleanup,act} from '@testing-library/react';
import MarketWatch from '@/components/MarketWatch';
import {marketBoard} from '@/lib/markets/engine';
import {demoUfcSnapshots} from '@/lib/markets/demo';
import type {MarketBoard as Board} from '@/lib/markets/types';
afterEach(()=>{cleanup();vi.useRealTimers();vi.unstubAllGlobals()});
const data=():Board=>{const now=Date.parse('2026-11-12T18:00:00Z');return {asOf:new Date(now).toISOString(),rows:marketBoard(demoUfcSnapshots(now),now,true),warnings:[],demo:true,latest:{UFC:new Date(now).toISOString()},collection:{activeUntil:'2026-12-07T05:00:00Z',baselineHours:6,intervalMinutes:5,nearStartMinutes:90,dailyCredits:48}}};
it('shows UFC only, labels demo and the existing cadence, and searches fighters',()=>{
 render(<MarketWatch initial={data()}/>);expect(screen.getByRole('heading',{name:'UFC market watch'})).toBeTruthy();expect(screen.getByText(/Demo data — synthetic/)).toBeTruthy();
 expect(screen.getAllByRole('button',{name:/Inspect/})).toHaveLength(2);expect(screen.queryByRole('button',{name:'NBA'})).toBeNull();
 expect(screen.getByText(/No additional odds requests/)).toBeTruthy();
 fireEvent.change(screen.getByLabelText('Find a fight or fighter'),{target:{value:'unknown'}});expect(screen.getByText('No selections match your filters')).toBeTruthy();
});
it('retains recorded prices while removing stale edges and signals after a failed refresh',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('offline')));
 vi.useFakeTimers({toFake:['setInterval','clearInterval','performance']});render(<MarketWatch initial={data()}/>);
 expect(screen.getByText('Best recent price')).toBeTruthy();expect(screen.getByText(/At least three book groups/)).toBeTruthy();
 await act(async()=>{vi.advanceTimersByTime(121000)});
 expect(screen.getByText('Best recorded price')).toBeTruthy();expect(screen.getByText('Withheld until fresh quotes arrive')).toBeTruthy();
 expect(screen.queryByText(/At least three book groups/)).toBeNull();expect(screen.getAllByRole('button',{name:/Inspect/})).toHaveLength(2);
 expect(screen.getByRole('alert').textContent).toContain('Refresh failed');
 fireEvent.click(screen.getByLabelText('Fresh signals only'));expect(screen.getByText('No selections match your filters')).toBeTruthy();
});
it('opens the selected price detail on phones and clears an empty filter',()=>{
 vi.stubGlobal('matchMedia',vi.fn((query:string)=>({matches:query.includes('max-width'),media:query})));
 vi.stubGlobal('requestAnimationFrame',(callback:FrameRequestCallback)=>{callback(0);return 0});
 const previous=HTMLElement.prototype.scrollIntoView,scroll=vi.fn();HTMLElement.prototype.scrollIntoView=scroll;
 try {
  render(<MarketWatch initial={data()}/>);
  fireEvent.click(screen.getAllByRole('button',{name:/Inspect/})[1]);
  expect(scroll).toHaveBeenCalledWith({block:'start',behavior:'smooth'});
  expect(screen.getAllByRole('button',{name:/Inspect/})[1].getAttribute('aria-pressed')).toBe('true');
  fireEvent.change(screen.getByLabelText('Find a fight or fighter'),{target:{value:'missing'}});
  expect(screen.getByText('No selections match your filters')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Clear filters'}));
  expect(screen.getAllByRole('button',{name:/Inspect/})).toHaveLength(2);
  expect(screen.queryByRole('button',{name:'Clear filters'})).toBeNull();
 } finally {HTMLElement.prototype.scrollIntoView=previous;}
});
