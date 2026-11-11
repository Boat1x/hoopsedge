import {test,expect} from '@playwright/test';
for(const viewport of [{width:1440,height:1000},{width:390,height:844}])for(const colorScheme of ['light','dark'] as const){
 test(`UFC picks, record and navigation ${viewport.width} ${colorScheme}`,async({page})=>{
  await page.setViewportSize(viewport);await page.emulateMedia({colorScheme});
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('/ufc');
  await expect(page.getByRole('link',{name:'Slide Picks home'})).toBeVisible();
  await expect(page.locator('#feed-status')).toContainText('4 announced fights');
  await expect(page.locator('.slide-sports a')).toHaveCount(3);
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
 await page.goto('/');await page.getByRole('navigation',{name:'Sport',exact:true}).getByRole('link',{name:'UFC MMA'}).click();
 await expect(page).toHaveURL(/\/ufc/);await page.getByRole('navigation',{name:'Sport',exact:true}).getByRole('link',{name:'NHL Hockey'}).click();
 await expect(page).toHaveURL(/\/nhl/);await expect(page.getByRole('navigation',{name:'Sport',exact:true}).getByRole('link',{name:'UFC MMA'})).toBeVisible();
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

test('existing SharpSports connection carries exact parlay to a sportsbook slip',async({page})=>{
 await page.setViewportSize({width:390,height:844});let posts=0;
 await page.route('**/api/ufc/betplace',async route=>{
  if(route.request().method()==='GET')return route.fulfill({json:{configured:true,liveEnabled:true,status:'connected'}});
  posts++;const payload=route.request().postDataJSON();expect(payload.legs).toHaveLength(2);expect(payload.legs.every((l:{market:string;fighters:string[];fighter:string})=>l.market==='Moneyline'&&l.fighters.includes(l.fighter))).toBe(true);
  await route.fulfill({json:{status:'available',books:[{id:'fd',name:'FanDuel',estimatedDecimal:3.4,legs:payload.legs,url:'https://ui.sharpsports.io/place/parlay/fd?marketSelection=MRKT_test1%2CMRKT_test2'}]}});
 });
 await page.goto('/ufc');await expect(page.locator('#feed-status')).toContainText('4 announced fights');
 await page.locator('.fight').nth(0).locator('button.fighter').first().click();await page.locator('.fight').nth(1).locator('button.fighter').last().click();await page.locator('#build').click();
 await page.evaluate(()=>{const fn=window as unknown as {eval:(s:string)=>void};fn.eval('showTicketReview([parlays.find(p=>p.legs.length===2&&p.legs.every(l=>l.market===\"Moneyline\"))])')});
 await expect(page.getByRole('status').filter({hasText:'SharpSports transfer is enabled'})).toBeVisible();expect(posts).toBe(0);
 await page.getByRole('button',{name:'Find sportsbooks for this ticket'}).click();
 await expect(page.getByRole('link',{name:'Open FanDuel betslip'})).toHaveAttribute('href','https://ui.sharpsports.io/place/parlay/fd?marketSelection=MRKT_test1%2CMRKT_test2');
 await expect(page.locator('#ticket-review')).toContainText('No wager has been placed.');expect(posts).toBe(1);
 await page.locator('#ticket-review').screenshot({path:'../outputs/ufc-sportsbook-transfer-mobile.png'});
});
test('missing provider setup never exposes transfer links and status can be checked again',async({page})=>{
 let ready=false,posts=0;await page.route('**/api/ufc/betplace',route=>{if(route.request().method()==='POST')posts++;return route.fulfill({json:ready?{configured:true,liveEnabled:true,status:'connected'}:{configured:false,liveEnabled:false,status:'setup_required'}})});
 await page.goto('/ufc');await expect(page.locator('#feed-status')).toContainText('4 announced fights');
 await page.locator('.fight').nth(0).locator('button.fighter').first().click();await page.locator('.fight').nth(1).locator('button.fighter').last().click();await page.locator('#build').click();
 await page.evaluate(()=>{(window as unknown as {eval:(s:string)=>void}).eval('showTicketReview([parlays[0]])')});
 await expect(page.locator('#ticket-review')).toContainText('Sportsbook transfer is not set up');await expect(page.locator('#ticket-review a[href*="ui.sharpsports.io"]')).toHaveCount(0);expect(posts).toBe(0);
 ready=true;await page.getByRole('button',{name:'Check connection again'}).click();await expect(page.getByRole('button',{name:'Find sportsbooks for this ticket'})).toBeVisible();
});
