// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const refresh=vi.hoisted(()=>vi.fn());
vi.mock('next/navigation',()=>({useRouter:()=>({refresh})}));
import NbaCurrentMarkets from '@/components/NbaCurrentMarkets';
import type { RecordedGameMarket } from '@/lib/markets/capture';
const now=Date.parse('2026-11-15T15:00:00Z');
const market:RecordedGameMarket={captureId:'capture',providerEventId:'provider',home:'Boston Celtics',away:'New York Knicks',startsAt:'2026-11-16T00:00:00Z',bookKey:'draftkings',book:'DraftKings',market:'h2h',quotedAt:'2026-11-15T14:59:00Z',receivedAt:'2026-11-15T14:59:01Z',capturedAt:'2026-11-15T14:59:02Z',state:'fresh',sides:[{selection:'home',price:-120,line:null},{selection:'away',price:110,line:null}]};
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(now);refresh.mockReset();});
afterEach(()=>{cleanup();vi.useRealTimers();});
it('shows paired recorded prices with separate provenance and working reload/research links',()=>{
  render(<NbaCurrentMarkets markets={[market]} date="2026-11-15" serverNow={now}/>);
  expect(screen.getByText('-120')).toBeTruthy();expect(screen.getByText('+110')).toBeTruthy();
  expect(screen.getByText(/Current recorded price/)).toBeTruthy();expect(screen.getByText(/do not refresh a forecast/)).toBeTruthy();
  expect(screen.getByRole('link',{name:'Build with Slide →'}).getAttribute('href')).toBe('/advisor?sport=NBA&date=2026-11-15');
  fireEvent.click(screen.getByRole('button',{name:'Reload saved quotes'}));expect(refresh).toHaveBeenCalledOnce();
  act(()=>vi.advanceTimersByTime(19*60_000));expect(screen.getByText(/Older snapshot/)).toBeTruthy();expect(screen.queryByText(/Current recorded price/)).toBeNull();
});
it('keeps missing capture state honest without requiring a model',()=>{
  render(<NbaCurrentMarkets markets={[]} date="2026-11-15" serverNow={now}/>);
  expect(screen.getByText(/No matching game-price capture/)).toBeTruthy();expect(screen.getByRole('link',{name:'Choose your winners'}).getAttribute('href')).toBe('/nba?view=picks&d=2026-11-15');
});
