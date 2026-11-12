import {test,expect}from '@playwright/test';
for(const theme of ['light','dark']as const)for(const width of [390,1440])test(`research ${theme} ${width}`,async({page})=>{
 await page.setViewportSize({width,height:1000});await page.emulateMedia({colorScheme:theme});
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/quant');await expect(page.getByRole('heading',{name:/Your event/})).toBeVisible();
 await expect(page.getByRole('heading',{name:'Choose an event to begin'})).toBeVisible();await page.getByLabel('Event',{exact:true}).selectOption({index:1});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.getByRole('button',{name:'Add to risk worksheet'}).click();
 await page.getByRole('button',{name:'Portfolio (1)',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Exposure before conviction.'})).toBeVisible();
 await expect(page.getByText('Largest event loses',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Performance',exact:true}).click();
 await expect(page.getByRole('heading',{name:'No settled prospective cohort yet'})).toBeVisible();
 await page.getByRole('button',{name:'Research',exact:true}).click();
 await page.getByLabel('Find a selection').fill('not-a-real-player');
 await expect(page.getByRole('heading',{name:'No verified selections available'})).toBeVisible();
 await page.getByLabel('Find a selection').fill('');
 await page.screenshot({path:`test-results/quant-${theme}-${width}.png`,fullPage:true});
 expect(errors).toEqual([]);
});
test('NHL uses modeled distributions without invented book prices',async({page})=>{await page.goto('/quant?sport=NHL');await page.getByLabel('Event',{exact:true}).selectOption({index:1});await expect(page.getByRole('button',{name:/No book price/}).first()).toBeVisible();await page.getByLabel('Find a selection').fill('shots on goal');await expect(page.locator('button[data-selected]').first()).toContainText('shots on goal');});
test('UFC remains connected to shared Slide research',async({page})=>{await page.goto('/quant?sport=UFC');await page.getByLabel('Event',{exact:true}).selectOption({index:1});await expect(page.getByRole('navigation',{name:'Research sport'}).getByRole('link',{name:/UFC/})).toHaveAttribute('aria-current','page');await expect(page.getByRole('button',{name:/No book price/}).first()).toBeVisible();});
test('analyst API recomputes tools and returns safe evidence without a provider key',async({page})=>{await page.goto('/quant');await page.getByLabel('Event',{exact:true}).selectOption({index:1});await page.getByRole('button',{name:'Run research analysis'}).click();await expect(page.getByText('Computed evidence available; explanation unavailable')).toBeVisible();await page.getByText('Inspect tool evidence',{exact:true}).click();await expect(page.getByText('Q2 · Price tool')).toBeVisible();});

test('UFC forward page and computed analyst fallback stay explicit',async({page})=>{
 await page.setViewportSize({width:390,height:844});await page.goto('/quant?sport=UFC');await page.getByLabel('Event',{exact:true}).selectOption({index:1});
 await page.getByRole('button',{name:'Performance',exact:true}).click();
 await expect(page.getByRole('heading',{name:'One bout. One frozen decision.'})).toBeVisible();
 await expect(page.getByText('Waiting for the first registered capture.')).toBeVisible();
 await page.getByRole('button',{name:'Research',exact:true}).click();
 await page.getByRole('button',{name:'Run research analysis',exact:true}).click();
 await expect(page.getByText('Computed model summary · AI explanation unavailable')).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

test('appearance overrides the device and persists while switching sport accents',async({page})=>{
 await page.emulateMedia({colorScheme:'dark'});await page.goto('/quant');
 await page.getByRole('button',{name:'Light',exact:true}).click();
 await expect(page.locator('html')).toHaveAttribute('data-theme','light');
 expect(await page.locator('html').evaluate(el=>getComputedStyle(el).colorScheme)).toBe('light');
 await page.reload();await expect(page.locator('html')).toHaveAttribute('data-theme','light');
 const accents:string[]=[];
 for(const sport of ['NBA','NHL','UFC']){
  await page.getByRole('navigation',{name:'Research sport'}).getByRole('link',{name:new RegExp(sport)}).click();
  await expect(page.locator('[data-sport]').first()).toHaveAttribute('data-sport',sport);
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  accents.push(await page.locator('[data-sport]').first().evaluate(el=>getComputedStyle(el).getPropertyValue('--sport-neon').trim()));
 }
 expect(new Set(accents).size).toBe(3);
 await page.getByRole('button',{name:'Dark',exact:true}).click();await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
 await page.getByRole('button',{name:'Auto',exact:true}).click();await expect(page.locator('html')).not.toHaveAttribute('data-theme');
});
