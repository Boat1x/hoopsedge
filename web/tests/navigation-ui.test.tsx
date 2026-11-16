// @vitest-environment jsdom
import type { AnchorHTMLAttributes } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TopNav, TabBar } from '@/components/Nav';
import SportNav from '@/components/SportNav';

const route = vi.hoisted(() => ({ path:'/quant', query:'sport=UFC&view=patterns' }));
vi.mock('next/navigation', () => ({usePathname:()=>route.path,useSearchParams:()=>new URLSearchParams(route.query)}));
vi.mock('@/components/SlateDate', () => ({DatedLink:(props:AnchorHTMLAttributes<HTMLAnchorElement>)=><a {...props} data-client-navigation="true"/>}));
vi.mock('next/link', () => ({default:(props:AnchorHTMLAttributes<HTMLAnchorElement>)=><a {...props} data-client-navigation="true"/>}));
afterEach(() => {cleanup();route.path='/quant';route.query='sport=UFC&view=patterns';});

it('uses ordinary document navigation for both UFC picks links and keeps Research active', () => {
  render(<><TopNav/><TabBar/></>);
  const picks = screen.getAllByRole('link',{name:'My picks'});
  expect(picks).toHaveLength(2);
  for (const link of picks) {
    expect(link.getAttribute('href')).toBe('/ufc?panel=saves');
    expect(link.hasAttribute('data-client-navigation')).toBe(false);
  }
  for (const link of screen.getAllByRole('link',{name:'Research'})) {
    expect(link.getAttribute('href')).toBe('/research?sport=UFC');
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

it('keeps UFC market watch navigation connected to saved picks and research', () => {
  route.path='/markets';route.query='';render(<TopNav/>);
  expect(screen.getByRole('link',{name:'My picks'}).getAttribute('href')).toBe('/ufc?panel=saves');
  expect(screen.getByRole('link',{name:'Research'}).getAttribute('href')).toBe('/research?sport=UFC');
});

it('preserves an NFL week when moving between app destinations', () => {
  route.path='/nfl';route.query='date=2026-11-22&view=picks';render(<TabBar/>);
  expect(screen.getByRole('link',{name:'My picks'}).getAttribute('href')).toBe('/nfl?view=picks&date=2026-11-22');
  expect(screen.getByRole('link',{name:'Research'}).getAttribute('href')).toBe('/research?sport=NFL&date=2026-11-22');
  expect(screen.getByRole('link',{name:'Home'}).getAttribute('href')).toBe('/');
});

it('keeps the user in My picks when changing sports and retains the current NFL week', () => {
  route.path='/nfl';route.query='date=2026-11-22&view=picks';render(<SportNav sport="NFL"/>);
  expect(screen.getByRole('link',{name:'NBA Basketball'}).getAttribute('href')).toBe('/nba?view=picks');
  expect(screen.getByRole('link',{name:'NHL Hockey'}).getAttribute('href')).toBe('/nhl?view=picks');
  expect(screen.getByRole('link',{name:'NFL Football'}).getAttribute('href')).toBe('/nfl?view=picks&date=2026-11-22');
  const ufc=screen.getByRole('link',{name:'UFC MMA'});
  expect(ufc.getAttribute('href')).toBe('/ufc?panel=saves');expect(ufc.hasAttribute('data-client-navigation')).toBe(false);
});

it('keeps sport research and results switches on their real destinations', () => {
  route.path='/nhl';route.query='view=research';const {rerender}=render(<SportNav sport="NHL"/>);
  expect(screen.getByRole('link',{name:'UFC MMA'}).getAttribute('href')).toBe('/research?sport=UFC');
  expect(screen.getByRole('link',{name:'NBA Basketball'}).getAttribute('href')).toBe('/research?sport=NBA');
  route.query='view=results';rerender(<SportNav sport="NHL"/>);
  expect(screen.getByRole('link',{name:'UFC MMA'}).getAttribute('href')).toBe('/ufc?panel=record');
});
