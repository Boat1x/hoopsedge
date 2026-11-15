import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const shots = 'test-results/ui-audit/screenshots';
mkdirSync(shots, { recursive: true });
async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
  const dialog = page.getByRole('dialog');
  if (await dialog.count()) expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
}
test.beforeEach(async ({ page }) => {
  // Local fixtures and app endpoints only; the audit never visits a provider.
  await page.route(/^https?:\/\//, route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
});

for (const width of [320, 1440]) {
  test(`${width}px home, account and NFL complete navigation`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(page.getByRole('navigation', { name: 'Choose a sport' }).getByRole('link')).toHaveCount(4);
    await fits(page); await page.screenshot({ path: `${shots}/home-${width}.png`, fullPage: true });
    await nav.getByRole('link', { name: 'You', exact: true }).click();
    await expect(page).toHaveURL(/\/you$/);
    await expect(page.getByRole('navigation', { name: 'Sport', exact: true })).toHaveCount(0);
    await expect(page.locator('.gslip')).toHaveCount(0);
    await fits(page); await page.screenshot({ path: `${shots}/account-${width}.png`, fullPage: true });
    await nav.getByRole('link', { name: 'Home', exact: true }).click();
    await page.getByRole('link', { name: 'NFL Football', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'NFL', exact: true })).toBeVisible();
    await page.getByRole('combobox', { name: 'Game status', exact: true }).selectOption('live');
    await page.getByRole('navigation', { name: 'NFL workspace' }).getByRole('link', { name: 'Results', exact: true }).click();
    const open = page.getByRole('button', { name: 'Open Pittsburgh Steelers at Baltimore Ravens', exact: true });
    await open.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('24', { exact: true })).toBeVisible();
    await expect(dialog.getByRole('heading', { name: 'Recent team form' })).toBeVisible();
    await fits(page); await page.screenshot({ path: `${shots}/nfl-result-${width}.png`, fullPage: true });
    await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0); await expect(open).toBeFocused();
    expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');
    await nav.getByRole('link', { name: 'Home', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Pick your sport.', exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test(`${width}px NHL matchup explorers and removable saved picks`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto('/nhl');
    await expect(page.getByRole('heading', { name: 'NHL', exact: true })).toBeVisible();
    const open = page.getByRole('button', { name: 'Open NJD at NYR matchup', exact: true });
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'NJD at NYR', exact: true });
    const tabs = dialog.getByRole('tablist');
    expect(await tabs.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await dialog.getByRole('tab', { name: 'Players', exact: true }).click();
    await dialog.getByRole('button', { name: 'Explore NYR Sample center props', exact: true }).click();
    const player = dialog.getByRole('article', { name: 'NYR Sample center projection', exact: true });
    await expect(player.getByRole('heading', { name: /NYR Sample center/ })).toBeVisible();
    await fits(page); await page.screenshot({ path: `${shots}/nhl-player-${width}.png`, fullPage: true });
    await dialog.getByRole('tab', { name: 'Scenarios', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Reset scenario', exact: true })).toHaveCount(0);
    await dialog.getByLabel('NYR starting goalie').selectOption('demo-nyr-g1');
    await dialog.getByRole('button', { name: 'Reset scenario', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Reset scenario', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape'); await expect(open).toBeFocused();
    await page.getByRole('navigation', { name: 'NHL sections' }).getByRole('button', { name: 'My picks', exact: true }).click();
    await page.getByRole('button', { name: 'Pick New York Rangers to win', exact: true }).click();
    await page.getByRole('button', { name: 'Pick Boston Bruins to win', exact: true }).click();
    await page.getByRole('button', { name: 'Remove Boston Bruins', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Create parlays', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: 'Pick Boston Bruins to win', exact: true }).click();
    await page.getByRole('button', { name: 'Create parlays', exact: true }).click();
    await page.getByRole('button', { name: 'Save parlay', exact: true }).click();
    await expect(page.getByText('Parlay saved on this device.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save parlay', exact: true })).toHaveCount(0);
    await fits(page); await page.screenshot({ path: `${shots}/nhl-picks-${width}.png`, fullPage: true });
    await page.locator('#saved-parlays').getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Save parlay', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Remove Boston Bruins', exact: true })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test(`${width}px NBA stats, player search and removable research slip`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto('/nba?d=2026-11-02');
    await page.getByRole('button', { name: 'Pick New York Knicks to win', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Remove New York Knicks', exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Stats & research →', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'BKN at NY', exact: true })).toBeVisible();
    const players = page.getByRole('region', { name: 'Player & prop analysis', exact: true });
    await players.getByRole('searchbox', { name: 'Search player or team', exact: true }).fill('Harden');
    await expect(players.getByRole('button', { name: 'James Harden NY', exact: true })).toBeVisible();
    await expect(players.getByRole('button', { name: 'Evan Mobley NY', exact: true })).toHaveCount(0);
    await players.getByRole('button', { name: 'Add over to slip', exact: true }).click();
    const toggle = page.getByRole('button', { name: /^Slip ·/ });
    await toggle.click();
    const slip = page.locator('.gslip');
    const remove = slip.getByRole('button', { name: 'Remove James Harden over 17.5 points', exact: true });
    await expect(remove).toBeVisible();
    expect((await remove.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await fits(page); await page.screenshot({ path: `${shots}/nba-slip-${width}.png`, fullPage: true });
    await remove.click();
    await expect(slip.getByText('Slip is empty', { exact: true })).toBeVisible();
    await toggle.click(); await expect(page.locator('.gslip')).toHaveCount(0);
    expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');
    await page.getByRole('navigation', { name: 'Main', exact: true }).getByRole('link', { name: 'My picks', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Remove New York Knicks', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Remove New York Knicks', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Create parlays', exact: true })).toBeDisabled();
    expect(errors).toEqual([]);
  });
}

test('advisor keeps URL/date, browsing and explanation controls coherent', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto('/advisor?sport=NBA');
  await expect(page.getByRole('button', { name: 'Find my combinations', exact: true })).toBeEnabled();
  await page.getByRole('tab', { name: 'Explore data', exact: true }).click();
  await page.getByRole('button', { name: 'View stats for Demo Summit vs Demo Harbor', exact: true }).click();
  await page.getByRole('button', { name: 'Keep Demo Harbor to win', exact: true }).click();
  await page.getByRole('tab', { name: 'Build a parlay', exact: true }).click();
  await page.getByRole('button', { name: '+400', exact: true }).click();
  await page.getByRole('combobox', { name: 'Sportsbook', exact: true }).selectOption('demo_book');
  await page.getByRole('combobox', { name: 'Max legs', exact: true }).selectOption('2');
  await expect(page.getByRole('button', { name: 'Fewer legs', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Find my combinations', exact: true }).click();
  await expect(page.getByRole('heading', { name: '1 combination to consider' })).toBeVisible();
  await page.getByRole('tab', { name: 'Explore data', exact: true }).click();
  await page.getByRole('button', { name: 'All events', exact: true }).click();
  await page.getByRole('tab', { name: 'Build a parlay', exact: true }).click();
  await expect(page.getByRole('heading', { name: '1 combination to consider' })).toBeVisible();
  await page.getByLabel('Research date', { exact: true }).fill('2026-11-16');
  await expect(page).toHaveURL(/date=2026-11-16/);
  await page.reload(); await expect(page.getByLabel('Research date', { exact: true })).toHaveValue('2026-11-16');
  await fits(page); await page.screenshot({ path: `${shots}/advisor-${320}.png`, fullPage: true });
});
