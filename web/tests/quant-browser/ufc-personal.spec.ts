import {test,expect} from '@playwright/test';
for(const width of [390,1440])test(`independent UFC picks then review ${width}`,async({page})=>{
 await page.setViewportSize({width,height:1000});
 const errors:string[]=[];let reviews=0;page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.url().includes('/api/ufc/pick-review'))reviews++});
 await page.goto('/ufc');await expect(page.locator('#feed-status')).toContainText('4 announced fights');
 const button=page.getByRole('button',{name:'Review my picks',exact:true});await expect(button).toBeDisabled();expect(reviews).toBe(0);
 await page.locator('.fight').first().locator('button.fighter').first().click();await expect(button).toBeEnabled();expect(reviews).toBe(0);
 await button.click();await expect(page.locator('#personal-review-result')).toContainText('modeled winner chance',{timeout:45000});
 await expect(page.locator('#personal-review-result')).toContainText('performance');await expect(page.locator('#personal-review-result')).toContainText('saved parlay plans');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 await page.locator('.slide-pick-review').screenshot({path:`test-results/ufc-review-${width}.png`});
 await page.locator('.fight').first().locator('button.fighter').last().click();await expect(page.locator('#personal-review-result')).toHaveText('');expect(reviews).toBe(1);
 expect(errors).toEqual([]);
});
test('personal patterns are requested only on demand',async({page})=>{
 let requests=0;page.on('request',r=>{if(r.url().includes('/api/ufc/pick-review'))requests++});
 await page.goto('/quant?sport=UFC&view=patterns');await expect(page.getByRole('heading',{name:'Learn from your own picks.'})).toBeVisible();expect(requests).toBe(0);
 await page.getByRole('button',{name:'Review my UFC history',exact:true}).click();await expect(page.getByText('Your history starts when you save predictions and parlay plans on the UFC card.')).toBeVisible();
 await expect(page.getByText('Saved predictions and parlay plans only; sportsbook wagers and cash profit are not connected.')).toBeVisible();expect(requests).toBe(1);
});
test('factor evidence and local CSV review remain usable on a phone',async({page})=>{
 await page.setViewportSize({width:390,height:1000});let reviewRequests=0;
 page.on('request',r=>{if(r.url().includes('/api/ufc/pick-review'))reviewRequests++});
 await page.goto('/quant?sport=UFC');await page.getByRole('button',{name:'Factors',exact:true}).click();
 await expect(page.getByRole('heading',{name:'What has lined up with winning?'})).toBeVisible();await expect(page.getByRole('cell',{name:/Age on fight day/})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 await page.screenshot({path:'test-results/ufc-factors-mobile.png',fullPage:true});
 await page.getByRole('button',{name:'Your patterns',exact:true}).click();
 const csv='ticket_id,event,selection,market,odds,stake,currency,placed_at,ticket_result,leg_result,amount_returned\na,UFC Test,Fighter A,Moneyline,+120,10,USD,2026-11-01T18:00:00Z,lost,lost,0\na,UFC Test,Fighter B,Moneyline,-110,10,USD,2026-11-01T18:00:00Z,lost,won,0\n';
 await page.getByLabel('Bet history CSV').setInputFiles({name:'bets.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
 await expect(page.getByText('1 tickets · 2 legs')).toBeVisible();await expect(page.getByText('USD: 1 settled tickets · 10.00 staked · reported net -10.00')).toBeVisible();expect(reviewRequests).toBe(0);
 await page.screenshot({path:'test-results/ufc-upload-mobile.png',fullPage:true});
 await page.getByRole('button',{name:'Clear imported history'}).click();await expect(page.getByText('1 tickets · 2 legs')).toHaveCount(0);
});
