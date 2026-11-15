// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
import { RefreshQuotes } from '@/components/RefreshQuotes';
afterEach(() => { cleanup(); vi.unstubAllGlobals(); refresh.mockClear(); });
it('reloads saved server data without dispatching a quote request or inventing a new timestamp', () => {
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch); render(<RefreshQuotes/>);
  fireEvent.click(screen.getByRole('button', { name: 'Reload saved quotes' }));
  expect(refresh).toHaveBeenCalledOnce(); expect(fetch).not.toHaveBeenCalled();
  expect(screen.getByText(/Quote times stay unchanged/)).toBeDefined();
  expect(screen.queryByText(/approved budget/)).toBeNull();
});
