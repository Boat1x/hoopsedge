// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { ufcShell } from '@/lib/ufc/shell';

it('gives UFC the same functional navigation while preserving sport and market destinations', () => {
  const root = document.createElement('div');
  root.innerHTML = ufcShell('<!--SLIDE_HEADER--><!--SLIDE_SPORTS-->', 'viewer', true);
  const main = [...root.querySelectorAll('nav[aria-label="Main"] a')];
  expect(main.map(link => [link.textContent, link.getAttribute('href')])).toEqual([
    ['Home', '/'], ['My picks', '/ufc?view=results'], ['Research', '/research?sport=UFC'], ['You', '/you'],
  ]);
  expect(root.querySelector('a[aria-label="Slide Picks home"]')?.getAttribute('href')).toBe('/');
  expect([...root.querySelectorAll('nav[aria-label="Sport"] a')].map(link => link.getAttribute('href')))
    .toEqual(['/nba', '/nhl', '/nfl', '/ufc', '/advisor?sport=UFC', '/markets']);
});
