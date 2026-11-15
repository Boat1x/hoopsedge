// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Game, Projection } from '@/lib/types';
const state = vi.hoisted(() => ({ mode: 'verified', legs: [{ priceText: '' }] }));
vi.mock('@/components/SlipProvider', () => ({ useSlip: () => ({ ...state, groups: [], now: 0, setMode: vi.fn() }) }));
vi.mock('@/app/actions', () => ({ logBet: vi.fn() }));
vi.mock('@/components/PlayerMarketCard', () => ({ PlayerMarketCard: ({ stat }: { stat: string }) => <p>Selected stat: {stat}</p> }));
import { TicketAnalysis } from '@/components/TicketAnalysis';
import { PlayerAnalysis } from '@/components/PlayerAnalysis';
afterEach(() => { cleanup(); state.mode = 'verified'; state.legs = [{ priceText: '' }]; });
const game = { game_id: '1', home_abbr: 'BOS', away_abbr: 'DAL' } as Game;
const player = { game_id: '1', athlete_id: 'p1', player: 'Fixture Player', team: 'BOS', minutes: 30, status_note: null, proj: { reb: [9, 8.5, .55] } } as Projection;
const playerProps = { game, picks: [], notes: [], now: 0, run: null, disabled: false, onCandidate: () => true, onQuote: () => true, selected: [] };
it('selects an available player statistic when points have not been published', () => {
  render(<PlayerAnalysis {...playerProps} projections={[player]}/>);
  expect(screen.getByText('Selected stat: reb')).toBeDefined(); expect(screen.getByRole('button', { name: /Fixture Player/ })).toBeDefined();
});
it('does not show dead search and statistic controls when there are no player projections', () => {
  render(<PlayerAnalysis {...playerProps} projections={[]}/>);
  expect(screen.getByText('Player projections unavailable')).toBeDefined(); expect(screen.queryByRole('searchbox')).toBeNull(); expect(screen.queryByRole('group', { name: 'Prop statistic' })).toBeNull();
});
const price = { pModel: .25, pAnyPush: 0, quoteEligible: [], quoteWarnings: [], games: [], dependenceBounds: [0, 1] } as unknown as Parameters<typeof TicketAnalysis>[0]['price'];
it('preserves real single-market quote verification', () => {
  render(<TicketAnalysis price={price}/>); expect(screen.getByRole('button', { name: 'Verified quote' })).toBeDefined(); expect(screen.getByRole('button', { name: 'Check verified quote' })).toBeDefined();
});
it('removes unsupported whole-ticket verification while preserving research and entered-price modes', () => {
  state.legs = [{ priceText: '' }, { priceText: '' }]; render(<TicketAnalysis price={price}/>);
  expect(screen.queryByRole('button', { name: 'Verified quote' })).toBeNull(); expect(screen.queryByRole('button', { name: 'Check verified quote' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Hypothetical evaluation' })).toBeDefined(); expect(screen.getByText(/Whole-ticket quote verification is unavailable/)).toBeDefined();
});
