import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const clockFile = fileURLToPath(new URL('./date-clock.txt', import.meta.url));
const setServerTime = (at: string) => writeFileSync(clockFile, at);
test.afterEach(() => setServerTime('2026-11-03T17:00:00Z'));
const shots = 'test-results/date-fixtures';
async function sourceDetails(page: Page) {
  const details = page.locator('details.source-details');
  if (await details.getAttribute('open') === null) await details.locator('summary').click();
  return details;
}
test.beforeEach(async ({page}) => {
  setServerTime("2026-11-03T17:00:00Z");
  await page.clock.install({ time: new Date('2026-11-03T17:00:00Z') });
  await page.route(/^https?:\/\//, r => new URL(r.request().url()).hostname === '127.0.0.1' ? r.continue() : r.abort());
  mkdirSync(shots, { recursive: true });
});
for (const width of [1440, 390]) test(`${width}px Today, verified empty, pending, partial, unavailable, history and retained slip`, async ({page}) => {
  await page.setViewportSize({width,height:1000});
  await page.addInitScript(() => {
    if (!localStorage.getItem('hoopsedge:slip:v2')) localStorage.setItem('hoopsedge:slip:v2', JSON.stringify({date:'2026-11-02',legs:[{game_id:'401909910',market:'player',athlete_id:'3934672',stat:'pts',selection:'over',line:27.5,price:null,priceText:'',pickId:null,researchOnly:true,source_run:'original-recorded-run',teams:{away:'BKN',home:'NY'}}]}));
  });
  await page.goto('/nba');
  await expect(page.getByRole('heading',{name:'Your game night.'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'No games on this date'})).toBeVisible();
  await expect(await sourceDetails(page)).toContainText('No NBA games scheduled for 2026-11-03');
  await expect(page.getByRole('link',{name:/View analysis/})).toHaveCount(0);
  await expect(page.getByRole('button',{name:/Slip.*2026-11-02/})).toBeVisible();
  await page.screenshot({path:`${shots}/today-empty-${width}.png`,fullPage:true});
  await page.getByRole('link',{name:'Next day',exact:true}).click();
  await expect(page.getByLabel('NBA date')).toHaveValue('2026-11-04');
  await expect(page.getByRole('heading',{name:'Your game night.'})).toBeVisible();
  const picks = page.getByRole('region', { name: 'NBA personal picks' });
  await expect(picks.getByRole('article')).toHaveCount(14);
  await expect(picks.getByRole('article').first()).toContainText('Choose your winners while analysis updates');
  await expect(picks.getByText(/model estimate|recorded price|older snapshot/)).toHaveCount(0);
  await expect(await sourceDetails(page)).toContainText('New model analysis has not been published for this date');
  await page.screenshot({path:`${shots}/pending-${width}.png`,fullPage:true});
  await page.getByRole('link',{name:'Previous day',exact:true}).click();
  await expect(page.getByRole('heading',{name:'No games on this date'})).toBeVisible();
  await expect(await sourceDetails(page)).toContainText('No NBA games scheduled for 2026-11-03');
  await page.getByRole('link',{name:'View previous analysis — 2026-11-02'}).click();
  await expect(page.getByRole('heading',{name:'Find your angle.'})).toBeVisible();
  await expect(page.getByLabel('NBA date')).toHaveValue('2026-11-02');
  await expect(page.getByRole('link',{name:/View analysis/})).toHaveCount(2);
  await expect(page.getByRole('link',{name:'View stats →',exact:true})).toHaveCount(1);
  // This fixture has a complete three-game schedule, with analysis for only two games.
  await expect(await sourceDetails(page)).toContainText('Saved NBA schedule');
  await page.screenshot({path:`${shots}/history-partial-${width}.png`,fullPage:true});
  await page.goto('/nba?d=2026-11-05');
  await expect(page.getByText('Schedule unavailable. Refresh to try again; recorded analysis remains available below.',{exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'No games on this date'})).toHaveCount(0);
  await expect(page.getByText(/No NBA games scheduled/)).toHaveCount(0);
  await page.goto('/ask');
  await expect(page.getByText(/No saved slate is published for 2026-11-03/)).toBeVisible();
  await page.getByRole('textbox',{name:/message|question/i}).fill('What games are on tonight?');
  await page.getByRole('button',{name:'Send',exact:true}).click();
  await expect(page.getByText(/Analysis date: 2026-11-03/)).toBeVisible();
  await expect(page.getByText(/No other day’s forecasts were substituted/)).toBeVisible();
  await page.screenshot({path:`${shots}/ask-tonight-${width}.png`,fullPage:true});
  await page.getByText('Open form-based parlay builder',{exact:true}).click();
  const buildRequest = page.waitForRequest(r => r.url().endsWith('/api/parlays') && r.method() === 'POST');
  await page.getByRole('button',{name:'Build',exact:true}).click();
  expect((await buildRequest).postDataJSON().date).toBe('2026-11-03');
  await expect(page.getByText('Analysis not published for the selected day.',{exact:true})).toBeVisible();
  await page.getByText('Open form-based parlay builder',{exact:true}).click();
  await page.getByRole('button',{name:/Slip.*2026-11-02/}).click();
  await expect(page.getByRole('button',{name:'Start a new slip for 2026-11-03'})).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('hoopsedge:slip:v2')!).date)).toBe('2026-11-02');
  await page.screenshot({path:`${shots}/retained-slip-${width}.png`,fullPage:true});
  await page.getByRole('button',{name:'Start a new slip for 2026-11-03'}).click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('hoopsedge:slip:v2')!).legs.length)).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('overnight Today rollover and visibility return keep history fixed', async ({page}) => {
  await page.goto('/nba');
  setServerTime('2026-11-04T05:01:00Z');
  await page.clock.setSystemTime(new Date('2026-11-04T05:01:00Z'));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByLabel('NBA date')).toHaveValue('2026-11-04');
  await expect(page.getByRole('region',{name:'NBA personal picks'}).getByRole('article')).toHaveCount(14);
  await expect(page.getByRole('heading',{name:'Your game night.'})).toBeVisible();
  await page.goto('/nba?d=2026-11-02');
  setServerTime('2026-11-05T05:01:00Z');
  await page.clock.setSystemTime(new Date('2026-11-05T05:01:00Z'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByLabel('NBA date')).toHaveValue('2026-11-02');
  await expect(page.getByRole('heading',{name:'Your game night.'})).toBeVisible();
  await expect(page.getByRole('link',{name:'Next day',exact:true})).toHaveAttribute('href','/nba?d=2026-11-03');
  await expect(page.getByRole('link',{name:'Today',exact:true})).toHaveAttribute('href','/nba');
});

test('saved root date links redirect to the NBA board without losing their research view', async ({page}) => {
  await page.goto('/?d=2026-11-02&view=research');
  await expect(page).toHaveURL(url => url.pathname === '/nba' && url.searchParams.get('d') === '2026-11-02' && url.searchParams.get('view') === 'research');
  await expect(page.getByRole('heading', {name:'Find your angle.'})).toBeVisible();
  await expect(page.getByLabel('NBA date')).toHaveValue('2026-11-02');
});
