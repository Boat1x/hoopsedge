// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ replace: vi.fn(() => true), setOpen: vi.fn(), legs: [] as unknown[] }));
vi.mock('@/components/SlateDate', () => ({ useSlateDate: () => ({ explicit: true }) }));
vi.mock('@/components/SlipProvider', () => ({ useMaybeSlip: () => ({ ...state, date: '2026-11-15', packRun: 'r', quoteSnapshotId: 'q', started: () => false }) }));
vi.mock('@/components/ChatMessage', () => ({ ChatMessage: ({ content }: { content: string }) => <p>{content}</p> }));
vi.mock('@/components/AnalysisExplanation', () => ({ AnalysisExplanation: () => null }));
import { AskChat } from '@/components/AskChat';
const props = { scopeKey: 'viewer:group', date: '2026-11-15', chatEnabled: true, games: [] };
const card = { id: 'a1', kind: 'candidate', title: 'Saved candidate', date: props.date, modelRun: 'r', quoteSnapshot: 'q', gameIds: ['10'], source: 'recorded', calculatedAt: '2026-11-15T12:00:00Z', facts: [], assumptions: [], legs: [{ game_id: '10', market: 'moneyline', selection: 'home', line: null, teams: { home: 'BOS', away: 'DAL' }, researchOnly: true }] };
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); state.replace.mockClear(); state.setOpen.mockClear(); HTMLElement.prototype.scrollIntoView = vi.fn(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it('loads and saves a reply when browser storage is blocked', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw Error('storage blocked'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw Error('storage full'); });
  vi.stubGlobal('fetch', vi.fn(async (_url, options) => ({ ok: true, json: async () => options?.method === 'POST' ? { reply: 'Saved explanation', revision: 1 } : { conversations: [] } })));
  render(<AskChat {...props}/>);
  fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'Explain fair odds' } });
  await waitFor(() => expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await screen.findByText('Saved explanation'); await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(screen.queryByRole('button', { name: 'Retry request' })).toBeNull();
});
it('offers only usable empty-state actions without a game or current slip', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ conversations: [] }) })));
  render(<AskChat {...props}/>); await screen.findByRole('button', { name: 'Explain how parlay odds work' });
  expect(screen.queryByLabelText('Active game')).toBeNull(); expect(screen.queryByLabelText('Conversation history')).toBeNull();
  expect(screen.queryByRole('button', { name: /Analyze.*slip/ })).toBeNull(); expect(screen.queryByRole('button', { name: /Knicks/ })).toBeNull();
});
it('does not apply an old response after the user starts a new conversation while history refresh is pending', async () => {
  let gets = 0, finishHistory: (value: unknown) => void = () => {};
  const fetch = vi.fn(async (_url, options) => {
    if (options?.method === 'POST') return { ok: true, json: async () => ({ reply: 'Here is the candidate', revision: 1, artifacts: [card], slipAction: { artifactId: card.id, mode: 'add' } }) };
    gets++;
    return { ok: true, json: () => gets === 1 ? Promise.resolve({ conversations: [] }) : new Promise(resolve => { finishHistory = resolve; }) };
  });
  vi.stubGlobal('fetch', fetch); render(<AskChat {...props}/>);
  await screen.findByRole('button', { name: 'Explain how parlay odds work' });
  fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'Add this candidate' } }); fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await screen.findByText('Here is the candidate'); fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
  finishHistory({ conversations: [{ id: 'old', title: 'Old chat', revision: 1 }] });
  await waitFor(() => expect(screen.queryByText('Here is the candidate')).toBeNull());
  expect(fetch.mock.calls.some(call => call[0] === '/api/chat/slip')).toBe(false); expect(state.replace).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('Conversation history')).toBeNull();
});
