import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';

test.beforeEach(async ({page}) => {
  await page.clock.install({time:new Date('2026-11-02T23:00:00Z')});
  await page.route(/^https?:\/\//, route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
});

for (const width of [320, 1440]) test(`${width}px Home sport chooser and functional navigation`, async ({page}) => {
  await page.setViewportSize({width,height:1000});
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', {level:1,name:'Pick your sport.'})).toBeVisible();
  const sports = page.getByRole('navigation', {name:'Choose a sport'});
  await expect(sports.getByRole('link')).toHaveCount(4);
  for (const [name, href] of [['NBA Basketball','/nba'],['NHL Hockey','/nhl'],['NFL Football','/nfl'],['UFC MMA','/ufc']])
    await expect(sports.getByRole('link', {name,exact:true})).toHaveAttribute('href',href);
  await expect(page.locator('.gslip')).toHaveCount(0);
  await expect(page.getByLabel('NBA date')).toHaveCount(0);
  const nav = page.getByRole('navigation', {name:'Main'});
  await expect(nav.getByRole('link')).toHaveCount(4);
  expect(await nav.getByRole('link').allTextContents()).toEqual(['Home','My picks','Research','You']);
  await expect(nav.getByRole('link', {name:'Home',exact:true})).toHaveAttribute('aria-current','page');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  mkdirSync('test-results/home-screenshots',{recursive:true});
  await page.screenshot({path:`test-results/home-screenshots/home-${width}.png`,fullPage:true});

  await nav.getByRole('link', {name:'My picks',exact:true}).click();
  await expect(page.getByRole('heading', {level:1,name:'Your picks start here.'})).toBeVisible();
  for (const [sport, href] of [['NBA','/nba?view=picks'],['NHL','/nhl?view=picks'],['NFL','/nfl?view=picks'],['UFC','/ufc?view=results']])
    await expect(sports.getByRole('link', {name:new RegExp(`^${sport} `)})).toHaveAttribute('href',href);

  await nav.getByRole('link', {name:'Research',exact:true}).click();
  await expect(page.getByRole('heading', {level:1,name:'Find your next angle.'})).toBeVisible();
  for (const [sport, href] of [['NBA','/nba?view=research'],['NHL','/nhl?view=research'],['NFL','/nfl?view=research'],['UFC','/quant?sport=UFC']])
    await expect(sports.getByRole('link', {name:new RegExp(`^${sport} `)})).toHaveAttribute('href',href);

  await nav.getByRole('link', {name:'Home',exact:true}).click();
  await sports.getByRole('link', {name:'NBA Basketball',exact:true}).click();
  await expect(page).toHaveURL(/\/nba$/);
  await expect(page.getByRole('heading', {level:1,name:'Your game night.'})).toBeVisible();
  await expect(nav.getByRole('link', {name:'My picks',exact:true})).toHaveAttribute('href','/nba?view=picks');
  await nav.getByRole('link', {name:'My picks',exact:true}).click();
  await expect(page.getByRole('heading', {level:1,name:'Your picks. Your parlays.'})).toBeVisible();
  await nav.getByRole('link', {name:'Home',exact:true}).click();
  await expect(page.getByRole('heading', {level:1,name:'Pick your sport.'})).toBeVisible();
  await expect(page.getByRole('link', {name:'Slide Picks home'})).toHaveAttribute('href','/');
  expect(errors).toEqual([]);
});
