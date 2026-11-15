import { test as base, expect, chromium, type Page, type Locator } from "@playwright/test";
import { resolve } from "node:path";

const NOW = "2026-11-02T23:00:00Z";
const test = base.extend({
  context: async ({ viewport, colorScheme }, use) => {
    const extension = resolve("tests/browser/zoom-extension");
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium", headless: true, viewport, colorScheme, locale: "en-US", timezoneId: "America/Los_Angeles",
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    await use(context);
    await context.close();
  },
});

async function noOverflow(page: Page) {
  const sizes = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth }));
  expect(sizes.page).toBeLessThanOrEqual(sizes.viewport + 1);
  const escaped = await page.getByRole('region', { name: 'Odds comparison', exact: true }).evaluateAll(elements =>
    elements.flatMap(el => [...el.querySelectorAll('button, a, time')].filter(child => {
      const r = child.getBoundingClientRect(), parent = el.getBoundingClientRect();
      return r.width > 2 && (r.left < parent.left - 1 || r.right > parent.right + 1);
    }).map(child => child.textContent)));
  expect(escaped).toEqual([]);
}

async function reachable(control: Locator) {
  await control.evaluate(el => el.scrollIntoView({ block: "start", behavior: "instant" }));
  await expect(control).toBeInViewport();
  const bounds = await control.evaluate(el => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return { hit: !!hit && (hit === el || el.contains(hit)), left: r.left, right: r.right, top: r.top,
      bottom: r.bottom, viewportWidth: document.documentElement.clientWidth, viewportHeight: innerHeight, hitElement: hit?.tagName, control: el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') };
  });
  expect(bounds, JSON.stringify(bounds)).toMatchObject({ hit: true });
  expect(bounds.left).toBeGreaterThanOrEqual(-1);
  expect(bounds.right).toBeLessThanOrEqual(bounds.viewportWidth + 1);
  expect(bounds.top).toBeGreaterThanOrEqual(-1);
  expect(bounds.bottom).toBeLessThanOrEqual(bounds.viewportHeight + 1);
}

// Playwright's normal screenshot clip does not account for native tab zoom
// after scrolling. Capture the browser surface directly, preserving that zoom.
async function visual(page: Page, info: import("@playwright/test").TestInfo, name: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.clock.runFor(32);
  const session = await page.context().newCDPSession(page);
  const shot = await session.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
  await session.detach();
  await info.attach(name, { body: Buffer.from(shot.data, "base64"), contentType: "image/png" });
}

async function nativeZoom(page: Page, zoom: number, width: number) {
  const context = page.context();
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const factor = await worker.evaluate(async (value) => {
    // The extension is restricted to localhost and this is a new test profile.
    const api = (globalThis as unknown as { chrome: { tabs: {
      query: (q: { url: string }) => Promise<{ id: number }[]>;
      setZoom: (id: number, zoom: number) => Promise<void>;
      getZoom: (id: number) => Promise<number>;
    } } }).chrome;
    const [tab] = await api.tabs.query({ url: "http://127.0.0.1/*" });
    await api.tabs.setZoom(tab.id, value);
    return api.tabs.getZoom(tab.id);
  }, zoom);
  expect(factor).toBe(zoom);
  // Hosted Windows can take >8 seconds to deliver the resize after native zoom.
  // Still require the exact CSS viewport before any layout or pixel assertions.
  await expect.poll(() => page.evaluate(() => innerWidth), {
    timeout: process.env.CI ? 30_000 : 8_000,
  }).toBe(Math.round(width / zoom));
}

for (const width of [1440, 1280, 1024, 768, 390, 360]) for (const theme of ["light", "dark"] as const) {
  test.describe(`${width}px ${theme}`, () => {
    test.use({ viewport: { width, height: 1000 }, colorScheme: theme });
    for (const zoom of [1, 1.25, 1.5]) test(`${zoom * 100}% analysis, comparison and slip`, async ({ page }, info) => {
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.clock.install({ time: new Date(Date.parse(NOW) - 3_600_000) });
      await page.clock.pauseAt(new Date(NOW));
      await page.route(/^https?:\/\//, route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
      await page.goto('/nba');
      await expect(page.getByText(/SAVED LIVE SNAPSHOT/)).toBeVisible();
      await nativeZoom(page, zoom, width);
      await expect(page.getByRole('heading', { level: 1, name: 'Your game night.' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Odds comparison' })).toHaveCount(0);
      await noOverflow(page);
      await visual(page, info, "board.png");
      await page.getByRole('navigation', { name: 'NBA workspace' }).getByRole('link', { name: 'Stats & research', exact: true }).click();
      await page.getByRole('link', { name: /View analysis.*BKN at NY/ }).click();
      await page.getByLabel('Search player or team').fill('Brunson');
      const card = page.getByRole('article', { name: 'Jalen Brunson Points analysis' });
      await card.getByRole('button', { name: 'View details', exact: true }).click();
      const detail = card.getByRole('region', { name: 'Jalen Brunson detailed analysis' });
      await expect(detail).toContainText('No trend is inferred');
      await detail.evaluate(el => el.scrollIntoView({ block: 'start' }));
      await noOverflow(page);
      await visual(page, info, 'player-details.png');
      const compare = card.getByRole('button', { name: 'Compare odds', exact: true });
      await reachable(compare);
      await compare.focus();
      await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
      await expect(compare).toBeFocused();
      expect(await compare.evaluate(el => getComputedStyle(el).outlineStyle)).not.toBe('none');
      await page.keyboard.press('Enter');
      await expect(card.getByRole('button', { name: 'Hide odds', exact: true })).toHaveAttribute('aria-expanded', 'true');
      const panel = card.getByRole('region', { name: 'Odds comparison', exact: true });
      await panel.evaluate(el => el.scrollIntoView({ block: 'start' }));
      await expect(panel.locator('time').first()).toContainText('Nov 2, 2026');
      await noOverflow(page);
      await visual(page, info, 'odds-comparison.png');
      const first = panel.getByRole('button', { name: 'Use BetMGM quote', exact: true }).first();
      // Wait for real local API completion, not a short UI assertion deadline.
      // Venue switching below still happens while cold dev routes are loading.
      const fixtureData = Promise.all([
        page.waitForResponse(r => r.url().includes('/api/simpack/2026-11-02/401909910?'), { timeout: 60_000 }),
        page.waitForResponse(r => r.url().includes('/api/picks/2026-11-02?g=401909910&'), { timeout: 60_000 }),
      ]);
      await reachable(first); await first.click();
      const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('hoopsedge:slip:v2')!));
      await expect.poll(async () => (await saved()).legs[0]?.book).toBe('BetMGM');
      const other = panel.getByRole('button', { name: 'Use Bovada quote', exact: true }).first();
      await reachable(other); await other.click();
      await expect.poll(async () => (await saved()).legs[0]?.book).toBe('Bovada');
      expect((await saved()).legs).toHaveLength(1);
      expect((await saved()).legs[0]).toMatchObject({ game_id: '401909910', market: 'player', player: 'Jalen Brunson', stat: 'pts', line: 24.5, selection: 'over', book_key: 'bovada', price: 100 });
      for (const response of await fixtureData) {
        expect(response.status(), response.url()).toBe(200);
        expect(await response.finished()).toBeNull();
      }
      await expect(page.locator('.gslip-sum')).toContainText('model');
      expect((await saved()).legs[0].book).toBe('Bovada');
      await page.locator('.gslip-bar').click();
      const modal = width / zoom < 1100;
      if (modal) {
        await expect(page.getByRole('dialog', { name: 'Ticket slip' })).toHaveAttribute('aria-modal', 'true');
        expect(await page.locator('main').evaluate(el => el.hasAttribute('inert'))).toBe(true);
      }
      const slipBody = page.locator('.gslip-body');
      await page.locator('.slip-comparison summary').click();
      expect(await slipBody.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await noOverflow(page);
      await visual(page, info, 'slip-comparison.png');
      for (const control of await slipBody.locator('button:visible, input:visible, a:visible, select:visible').all()) await reachable(control);
      await slipBody.getByRole('button', { name: 'Hypothetical evaluation', exact: true }).click();
      await slipBody.getByLabel('Bookmaker', { exact: true }).fill('Paper test book');
      await slipBody.getByLabel('Full-ticket price').fill('+500');
      await slipBody.getByLabel('Stake ($)', { exact: true }).fill('10');
      await expect(slipBody.getByText('User-entered—not independently verified.')).toBeVisible();
      await slipBody.getByRole('button', { name: 'Verified quote', exact: true }).click();
      await expect(slipBody.getByText('Execution status: unverified', { exact: true })).toBeVisible();
      await reachable(slipBody.getByRole('button', { name: 'Check verified quote', exact: true }));
      expect(await slipBody.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      if (modal) {
        await page.locator('.gslip-bar').focus(); await page.keyboard.press('Shift+Tab');
        expect(await page.locator('.gslip').evaluate(el => el.contains(document.activeElement))).toBe(true);
        await page.keyboard.press('Escape');
        expect(await page.locator('main').evaluate(el => el.hasAttribute('inert'))).toBe(false);
      } else await page.locator('.gslip-bar').click();
      await expect(page.locator('.gslip-bar')).toHaveAttribute('aria-expanded', 'false');
      const slip = await page.locator('.gslip').boundingBox(), nav = await page.locator('.tabbar').boundingBox();
      if (slip && nav?.height) expect(slip.y + slip.height).toBeLessThanOrEqual(nav.y + 1);
      await reachable(page.locator('main button:visible').last());
      await visual(page, info, 'slip-closed.png');
      await info.attach('browser-metrics', { body: JSON.stringify({ width, theme, zoom, ...(await page.evaluate(() => ({ effectiveWidth: innerWidth, dpr: devicePixelRatio, scrollWidth: document.documentElement.scrollWidth }))) }), contentType: 'application/json' });
      expect(errors).toEqual([]);
    });
  });
}
