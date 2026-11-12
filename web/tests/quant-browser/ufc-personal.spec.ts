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
