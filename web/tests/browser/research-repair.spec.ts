import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
const shots='test-results/site-repair-screenshots';
test.beforeAll(()=>mkdirSync(shots,{recursive:true}));
for(const width of [320,390,768,1440]) test(`${width}px research loads, filters, expands, switches sports and retains dates`,async({page})=>{
  await page.setViewportSize({width,height:900});
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto('/research?sport=NBA&date=2026-11-16');
  const match=page.getByRole('article',{name:'Demo Summit vs Demo Harbor',exact:true});
  await expect(match).toBeVisible();
  await match.locator('summary').first().click();
  await expect(match.getByRole('heading',{name:'Recorded model estimates'})).toBeVisible();
  await match.getByLabel('Sportsbook for Demo Summit vs Demo Harbor').selectOption('demo_second_book');
  await page.getByRole('searchbox',{name:'Find a team, fighter or player',exact:true}).fill('no-such-team');
  await expect(page.getByRole('heading',{name:'No matchups match your filters'})).toBeVisible();
  await page.getByRole('button',{name:'Clear filters',exact:true}).click();
  await expect(match).toBeVisible();
  for(const sport of ['NHL Hockey','NFL Football','UFC MMA','NBA Basketball']){
    await page.getByRole('button',{name:sport,exact:true}).click();
    await expect(page.getByRole('button',{name:sport,exact:true})).toHaveAttribute('aria-pressed','true');
    await expect(page.getByRole('button',{name:'Refresh',exact:true})).toBeEnabled();
    await expect(page.getByRole('article').first()).toBeVisible();
  }
  await page.getByRole('button',{name:'Previous day',exact:true}).click();
  await expect(page.getByLabel('Research date',{exact:true})).toHaveValue('2026-11-15');
  await page.reload();await expect(page.getByLabel('Research date',{exact:true})).toHaveValue('2026-11-15');
  await expect(page.getByRole('article').first()).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
  await page.screenshot({path:`${shots}/research-${width}.png`,fullPage:true});
  expect(errors).toEqual([]);
});
test('research recovers a failed request without a reload',async({page})=>{
  let available=false;
  await page.route('**/api/research?**',async route=>{if(!available){await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Feed unavailable. Try again.'})});}else await route.continue();});
  await page.goto('/research?sport=NBA');
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Feed unavailable');
  available=true;
  await page.getByRole('button',{name:'Try again',exact:true}).click();
  await expect(page.getByRole('article').first()).toBeVisible();
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
});
