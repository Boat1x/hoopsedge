// @vitest-environment jsdom
import type { AnchorHTMLAttributes } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AdvisorData, AdvisorEvent } from '@/lib/advisor/types';
const route = vi.hoisted(() => ({ query: 'sport=NBA&date=2026-11-16', push: vi.fn() }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(route.query), useRouter: () => ({ push: route.push }) }));
vi.mock('next/link', () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props}/> }));
import ResearchWorkspace from '@/components/ResearchWorkspace';
const event: AdvisorEvent = { id: 'NBA:123', sport: 'NBA', label: 'Orlando Magic at Boston Celtics', aliases: ['ORL', 'BOS'], startsAt: '2026-11-17T00:00:00Z', status: 'scheduled', evidenceAt: '2026-11-16T14:00:00Z', facts: [{ id:'record', label: 'BOS record', value: '11-2', source: 'ESPN', asOf:'2026-11-16T14:00:00Z' }], selections: [], lean: null, warnings: [] };
const response = (events: AdvisorEvent[] = [event]): AdvisorData => ({ asOf: '2026-11-16T14:00:00Z', events, warnings: [] });
beforeEach(() => { route.query = 'sport=NBA&date=2026-11-16'; route.push.mockClear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('shows real event facts and full matchup links without requiring any forecast or price', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(response())));
  render(<ResearchWorkspace initialSport="NBA" initialDate="2026-11-16"/>);
  const matchup = await screen.findByRole('article', { name: event.label });
  expect(within(matchup).getAllByText('11-2').length).toBeGreaterThan(0);
  expect(screen.getByText(/Model projections are not published/)).toBeTruthy();
  expect(within(matchup).getByRole('link', { name: 'Open full matchup', hidden: true }).getAttribute('href')).toBe('/game/123?d=2026-11-16');
  fireEvent.change(screen.getByRole('searchbox', { name: 'Find a team, fighter or player' }), { target: { value: 'missing-team' } });
  expect(screen.getByText('No matchups match your filters')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(screen.getByRole('article', { name: event.label })).toBeTruthy();
});

it('offers a working retry on a feed error and recovers its data', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({error:'NBA research could not be loaded.'}, {status:503})).mockImplementation(() => Promise.resolve(Response.json(response())));
  vi.stubGlobal('fetch', fetcher);
  render(<ResearchWorkspace initialSport="NBA" initialDate="2026-11-16"/>);
  expect(await screen.findByRole('alert')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByRole('article', { name: event.label });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('does not leak the previous sport while the next sport loads or accept a late old response', async () => {
  let resolveOld!: (value: Response) => void;
  const fetcher = vi.fn().mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; })).mockResolvedValueOnce(Response.json(response([{ ...event, id:'NHL:456', sport:'NHL', label:'Montréal at New York' }])));
  vi.stubGlobal('fetch', fetcher);
  const view = render(<ResearchWorkspace initialSport="NBA" initialDate="2026-11-16"/>);
  route.query = 'sport=NHL&date=2026-11-16'; view.rerender(<ResearchWorkspace initialSport="NHL" initialDate="2026-11-16"/>);
  await screen.findByRole('article', { name: 'Montréal at New York' });
  resolveOld(Response.json(response()));
  await waitFor(() => expect(screen.queryByRole('article', { name: event.label })).toBeNull());
  expect(screen.getByRole('article', { name: 'Montréal at New York' })).toBeTruthy();
});

it('keeps the chosen date when switching sports and navigates NFL by week', async () => {
  vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(Response.json(response()))));
  const view = render(<ResearchWorkspace initialSport="NBA" initialDate="2026-11-16"/>);
  fireEvent.click(screen.getByRole('button', { name: 'NFL Football' }));
  expect(route.push).toHaveBeenCalledWith('/research?sport=NFL&date=2026-11-16', {scroll:false});
  route.query = 'sport=NFL&date=2026-11-16'; view.rerender(<ResearchWorkspace initialSport="NFL" initialDate="2026-11-16"/>);
  fireEvent.click(screen.getByRole('button', { name: 'Next week' }));
  expect(route.push).toHaveBeenLastCalledWith('/research?sport=NFL&date=2026-11-23', {scroll:false});
});

it('does not present a prior date as the requested date when its feed fails', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(response())).mockResolvedValueOnce(Response.json({error:'Feed unavailable'}, {status:503})));
  const view = render(<ResearchWorkspace initialSport="NBA" initialDate="2026-11-16"/>);
  await screen.findByRole('article', {name:event.label});
  route.query = 'sport=NBA&date=2026-11-17';
  view.rerender(<ResearchWorkspace initialSport="NBA" initialDate="2026-11-17"/>);
  await screen.findByRole('alert');
  expect(screen.queryByRole('article', {name:event.label})).toBeNull();
  expect(screen.getByText('NBA data could not load')).toBeTruthy();
});
