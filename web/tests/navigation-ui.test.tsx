// @vitest-environment jsdom
import type { AnchorHTMLAttributes } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TopNav, TabBar } from '@/components/Nav';

const route = vi.hoisted(() => ({ path:'/quant', query:'sport=UFC&view=patterns' }));
vi.mock('next/navigation', () => ({usePathname:()=>route.path,useSearchParams:()=>new URLSearchParams(route.query)}));
vi.mock('@/components/SlateDate', () => ({DatedLink:(props:AnchorHTMLAttributes<HTMLAnchorElement>)=><a {...props} data-client-navigation="true"/>}));
afterEach(() => {cleanup();route.path='/quant';route.query='sport=UFC&view=patterns';});

it('uses ordinary document navigation for both UFC picks links and keeps Research active', () => {
  render(<><TopNav/><TabBar/></>);
  const picks = screen.getAllByRole('link',{name:'My picks'});
  expect(picks).toHaveLength(2);
  for (const link of picks) {
    expect(link.getAttribute('href')).toBe('/ufc?view=results');
    expect(link.hasAttribute('data-client-navigation')).toBe(false);
  }
  for (const link of screen.getAllByRole('link',{name:'Research'})) {
    expect(link.getAttribute('href')).toBe('/quant?sport=UFC');
    expect(link.getAttribute('aria-current')).toBe('page');
  }
});

it('keeps ordinary NBA and NHL destinations on client navigation', () => {
  route.query='sport=NHL';
  render(<TopNav/>);
  const picks=screen.getByRole('link',{name:'My picks'});
  expect(picks.getAttribute('href')).toBe('/nhl?view=picks');
  expect(picks.getAttribute('data-client-navigation')).toBe('true');
});
