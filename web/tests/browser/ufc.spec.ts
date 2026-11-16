import {test,expect} from '@playwright/test';
test('signed-in UFC accounts without a fight profile remain signed in and My picks opens saved tickets',async({page})=>{
 await page.route('**/api/ufc/session?**',route=>route.fulfill({json:{authenticated:true,profile:null}}));
 await page.goto('/ufc');await expect(page.locator('#feed-status')).toContainText('4 announced fights');
 await expect(page.locator('#account-button')).toHaveText('My account');
 await page.getByRole('navigation',{name:'Main',exact:true}).getByRole('link',{name:'My picks',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Saved tickets',exact:true})).toBeVisible();
 await expect(page).toHaveURL(/panel=saves/);
});
test('production mode never flashes the bundled historical card while the feed is unavailable',async({page})=>{
 await page.route('**/ufc',async route=>{
  const response=await route.fetch();
  await route.fulfill({response,body:(await response.text()).replace('"demo":true','"demo":false')});
 });
 await page.route('**/api/ufc/v1/source?**',route=>route.fulfill({status:503,json:{error:'Feed temporarily unavailable'}}));
 await page.goto('/ufc');
 await expect(page.locator('#price-source')).toHaveText('Prices unavailable');
 await expect(page.locator('.fight')).toHaveCount(0);
 await expect(page.locator('#event-name')).not.toContainText('Moicano');
 await expect(page.locator('#feed-status')).toContainText('Try Refresh to load announced fights');
 await expect(page.locator('#slide-ai-fight option')).toHaveCount(0);
});
for(const viewport of [{width:1440,height:1000},{width:390,height:844}])for(const colorScheme of ['light','dark'] as const){
 test(`UFC picks, record and navigation ${viewport.width} ${colorScheme}`,async({page})=>{
  await page.setViewportSize(viewport);await page.emulateMedia({colorScheme});
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('/ufc');
  await expect(page.getByRole('link',{name:'Slide Picks home'})).toBeVisible();
  await expect(page.locator('#feed-status')).toContainText('4 announced fights');
  await expect(page.locator('.slide-sports a')).toHaveCount(6);
  await expect(page.locator('.slide-sports a[href="/nfl"]')).toBeVisible();
  await expect(page.locator('.slide-sports a[href="/markets"]')).toBeVisible();
  await page.locator('.fight').nth(0).locator('button.fighter').first().click();
  await page.locator('.fight').nth(1).locator('button.fighter').last().click();
  await expect(page.locator('#count')).toContainText('2');
  await page.locator('#build').click();
  await expect(page.locator('#resultsview')).toBeVisible();
  await expect(page.locator('#cardview')).toBeHidden();
  await page.locator('#cardnav').click();
  await expect(page.locator('#count')).toContainText('2');
  await page.locator('#account-button').click();
  await expect(page.getByRole('link',{name:'Manage Slide account'})).toBeVisible();
  await page.getByRole('button',{name:'Your record',exact:true}).click();
  await expect(page.locator('#beta-content')).toContainText('record');
  await page.locator('#beta-dialog').getByRole('button',{name:'Close',exact:true}).click();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  expect(await page.locator('.layout>section').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  for(const fighter of await page.locator('.fight').first().locator('button.fighter').all()){const box=await fighter.boundingBox();expect(box!.x).toBeGreaterThanOrEqual(0);expect(box!.x+box!.width).toBeLessThanOrEqual(viewport.width);}
  await page.screenshot({path:`../outputs/ufc-${viewport.width}-${colorScheme}.png`,fullPage:true});
  await page.reload();await expect(page.locator('#feed-status')).toContainText('4 announced fights');
  await expect(page.locator('#count')).toContainText('2');
  expect(errors).toEqual([]);
 });
}
test('sport links preserve NBA and NHL entry points',async({page})=>{
 await page.goto('/nba');await page.getByRole('navigation',{name:'Sport',exact:true}).getByRole('link',{name:/^UFC(?: MMA)?$/}).click();
 await expect(page).toHaveURL(/\/ufc/);await page.getByRole('navigation',{name:'Sport',exact:true}).getByRole('link',{name:/^NHL(?: Hockey)?$/}).click();
 await expect(page).toHaveURL(/\/nhl/);await expect(page.getByRole('navigation',{name:'Sport',exact:true}).getByRole('link',{name:/^UFC(?: MMA)?$/})).toBeVisible();
});
test('failed feed cannot leave old odds available',async({page})=>{
 await page.route('**/api/ufc/demo-feed?**',r=>r.abort());
 await page.goto('/ufc');await expect(page.locator('#price-source')).toHaveText('Prices unavailable');
 await expect(page.locator('.fighter .odds').first()).toContainText('Awaiting');
});
test('account save revision survives reload and expired sessions use Slide sign-in',async({page})=>{
 let revision=0;
 await page.route('**/api/ufc/v1/drafts/*',async route=>{
  const request=route.request();
  if(request.method()!=='PUT')return route.continue();
  expect(request.postDataJSON().revision).toBe(revision);
  await route.fulfill({json:{revision:++revision,record:{tracked:1,frozen:0}}});
 });
 await page.goto('/ufc');await expect(page.locator('#feed-status')).toContainText('4 announced fights');
 await page.locator('.fight').first().locator('button.fighter').first().click();
 await page.getByRole('button',{name:'Save picks',exact:true}).click();
 await expect(page.locator('#save-status')).toHaveText('Saved to your Slide Picks account.');
 await page.reload();await expect(page.locator('#feed-status')).toContainText('4 announced fights');
 await page.getByRole('button',{name:'Save picks',exact:true}).click();
 await expect(page.locator('#save-status')).toHaveText('Saved to your Slide Picks account.');
 expect(revision).toBe(2);
 await page.route('**/api/ufc/v1/me',route=>route.fulfill({status:401,json:{error:'Sign in to Slide to continue.'}}));
 await page.locator('#account-button').click();
 await expect(page.getByRole('link',{name:'Sign in to Slide',exact:true})).toHaveAttribute('href','/login?next=%2Fufc');
});
test('UFC model assistant resolves server evidence and remains usable on mobile',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.goto('/ufc');await expect(page.locator('#feed-status')).toContainText('4 announced fights');
 await page.locator('#slide-ai-question').fill('What supports each fighter, and what is uncertain?');
 await page.locator('#slide-ai-submit').click();
 await expect(page.locator('#slide-ai-answer')).toContainText('Evidence and sources');
 await expect(page.locator('#slide-ai-answer')).toContainText('Winner forecast');
 await expect(page.locator('#slide-ai-answer')).toContainText('not untouched prospective validation');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 await page.locator('.slide-ai-panel').screenshot({path:'../outputs/ufc-model-analysis-mobile.png'});
});
