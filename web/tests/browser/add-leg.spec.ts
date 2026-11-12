import {test,expect} from '@playwright/test';
for(const width of [390,1440])test(`Slide UFC Add leg flow ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:844});const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/ufc');await expect(page.locator('#feed-status')).toContainText('4 announced fights');
 await page.locator('.fighter').nth(0).click();await page.locator('.fighter').nth(2).click();await page.locator('#build').click();
 await page.locator('#explore-toggle').click();await page.locator('#parlays').getByRole('button',{name:'＋ Add leg',exact:true}).first().click();
 await expect(page.locator('#leg-choices')).toContainText('Already in this parlay');
 await page.locator('#leg-search').fill('Osbourne');await page.locator('#leg-market').selectOption('ml');
 await page.locator('.leg-choice').first().click();await expect(page.locator('#edited-parlays')).toContainText('3 legs');await expect(page.locator('#edited-parlays')).toContainText('$106.26');
 await expect(page.locator('#count')).toContainText('2 picks');
 await page.locator('#edited-parlays').getByRole('button',{name:'Remove Ode’ Osbourne · Moneyline',exact:true}).click();await expect(page.locator('#edited-parlays')).toContainText('$46.20');
 await page.locator('#edited-parlays').getByRole('button',{name:'＋ Add leg',exact:true}).click();await page.locator('#leg-search').fill('unmatched');await expect(page.locator('#leg-choices')).toContainText('No matching');await page.keyboard.press('Escape');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);expect(errors).toEqual([]);
});
