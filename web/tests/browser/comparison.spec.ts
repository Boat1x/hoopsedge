import { test as base, expect, chromium, type Page, type Locator } from "@playwright/test";
import { resolve } from "node:path";

const URL = "http://127.0.0.1:3100/game/401909910?d=2026-11-02";
const NOW = "2026-11-02T22:05:00Z";
const RUN = "2026-11-02T22:00:00Z";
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
  const escaped = await page.locator('[aria-labelledby="compare-heading"] details[open]').evaluateAll(elements =>
    elements.flatMap(el => [...el.querySelectorAll('button, a, input, td, th')].filter(child => {
      const r = child.getBoundingClientRect(), parent = el.getBoundingClientRect();
      return r.width > 2 && (r.left < parent.left - 1 || r.right > parent.right + 1);
    }).map(child => child.textContent)));
  expect(escaped).toEqual([]);
  const scrolls = await page.locator('.table-wrap').evaluateAll(elements => elements.map(el => ({
    right: el.getBoundingClientRect().right, viewport: document.documentElement.clientWidth,
    overflow: getComputedStyle(el).overflowX,
  })));
  for (const wrap of scrolls) { expect(wrap.right).toBeLessThanOrEqual(wrap.viewport + 1); expect(wrap.overflow).toBe("auto"); }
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
async function visual(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.clock.runFor(32);
  const session = await page.context().newCDPSession(page);
  const shot = await session.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
  await session.detach();
  expect(Buffer.from(shot.data, 'base64')).toMatchSnapshot(name, { maxDiffPixelRatio: .002 });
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
    for (const zoom of [1, 1.25, 1.5]) test(`${zoom * 100}% comparison and slip`, async ({ page }, info) => {
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
      // Installation takes measurable time on hosted runners. Start earlier so
      // pauseAt never attempts to move an already-running clock into the past.
      await page.clock.install({ time: new Date(Date.parse(NOW) - 3_600_000) });
      await page.clock.pauseAt(new Date(NOW));
      // No test may contact a paid provider or production backend.
      await page.route(/https?:\/\/(?!127\.0\.0\.1)/, route => route.abort());
      await page.goto(URL);
      await expect(page.getByText(/LOCAL UI FIXTURE/)).toBeVisible();
      await nativeZoom(page, zoom, width);
      const comparison = page.locator('[aria-labelledby="compare-heading"]');
      const details = comparison.locator("details");
      await expect(details).toHaveCount(60);
      await comparison.locator("h2").evaluate(el => el.scrollIntoView({ block: "start" }));
      await noOverflow(page);
      await visual(page, "collapsed.png");
      // Native summary keyboard behavior, with a visible focus ring.
      await details.nth(0).locator("summary").focus();
      expect(await details.nth(0).locator("summary").evaluate(el => getComputedStyle(el).outlineStyle)).not.toBe("none");
      await page.keyboard.press("Enter");
      for (const i of [1, 2]) await details.nth(i).locator("summary").click();
      await expect(comparison.locator("details[open]")).toHaveCount(3);
      await expect(details.first().locator("summary")).toContainText("+110");
      await expect(details.first().locator("summary")).not.toContainText("+500");
      await details.first().locator("summary").evaluate(el => el.scrollIntoView({ block: "start" }));
      await noOverflow(page);
      await visual(page, "expanded.png");
      const rows = details.first().locator("tbody tr");
      const add = rows.nth(0).getByRole("button");
      await reachable(add);
      await visual(page, "offers.png");
      // Cold Next dev routes can compile slowly on a hosted Windows runner.
      // Observe the real fixture responses before requiring a priced slip, while
      // still changing venues during loading to exercise the preservation race.
      const fixtureData = Promise.all([
        page.waitForResponse(r => r.url().includes('/api/simpack/2026-11-02/401909910?'), { timeout: 60_000 }),
        page.waitForResponse(r => r.url().includes('/api/picks/2026-11-02?g=401909910&'), { timeout: 60_000 }),
      ]);
      await add.click();
      await expect(comparison.getByText(/DraftKings candidate added for analysis.*No wager placed/)).toBeVisible();
      const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("hoopsedge:slip:v2")!));
      await expect.poll(async () => (await saved()).legs[0]?.book).toBe("DraftKings");
      const old = (await saved()).legs[0];
      await reachable(rows.nth(1).getByRole("button"));
      await rows.nth(1).getByRole("button").click();
      await expect.poll(async () => (await saved()).legs[0]?.book).toBe("FanDuel");
      const current = (await saved()).legs;
      expect(current).toHaveLength(1);
      expect(current[0]).toMatchObject({ game_id: "401909910", market: "player", selection: "over", line: .5, stat: "pts",
        player: "Alexandria Montgomery-Wellington III", athlete_id: old.athlete_id, book: "FanDuel", book_key: "fanduel",
        price: 105, priceText: "+105", quoted_at: "2026-11-02T22:03:00Z", source_run: RUN });
      // Let real offline simulation/pick loading settle; it must not restore the old venue.
      for (const response of await fixtureData) {
        expect(response.status(), response.url()).toBe(200);
        expect(await response.finished()).toBeNull();
      }
      await expect(page.locator('.gslip-sum')).toContainText("model");
      expect((await saved()).legs[0].book).toBe("FanDuel");
      await page.locator('.gslip-bar').click();
      await expect(page.locator('.gslip-bar')).toHaveAttribute("aria-expanded", "true");
      const modal = width / zoom < 1100;
      if (modal) {
        await expect(page.getByRole('dialog', { name: 'Ticket slip' })).toHaveAttribute('aria-modal', 'true');
        expect(await page.locator('main').evaluate(el => el.hasAttribute('inert'))).toBe(true);
      } else await reachable(rows.last().getByRole("link"));
      await noOverflow(page);
      await reachable(page.locator('.gslip-head button'));
      await visual(page, "slip-open.png");
      const slipBody = page.locator('.gslip-body');
      expect(await slipBody.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'Slip must not need sideways scrolling').toBe(true);
      for (const control of await slipBody.locator('button, input, a, select').all()) await reachable(control);
      // Preserve and exercise the ticket modes added on main during this repair.
      await slipBody.getByRole('button', { name: 'Hypothetical evaluation', exact: true }).click();
      await slipBody.getByLabel('Bookmaker', { exact: true }).fill('Fixture book');
      await slipBody.getByLabel('Full-ticket price').fill('+500');
      await slipBody.getByLabel('Stake ($)', { exact: true }).fill('10');
      await expect(slipBody.getByText('User-entered—not independently verified.')).toBeVisible();
      await slipBody.locator('summary').click();
      for (const control of await slipBody.locator('button, input, a, select').all()) await reachable(control);
      await slipBody.getByRole('button', { name: 'Verified quote', exact: true }).click();
      await expect(slipBody.getByText('Execution status: unverified', { exact: true })).toBeVisible();
      await reachable(slipBody.getByRole('button', { name: 'Check verified quote', exact: true }));
      expect(await slipBody.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'All ticket modes fit horizontally').toBe(true);
      if (modal) {
        await page.locator('.gslip-bar').focus();
        await page.keyboard.press('Shift+Tab');
        expect(await page.locator('.gslip').evaluate(el => el.contains(document.activeElement))).toBe(true);
        await page.keyboard.press('Escape');
        expect(await page.locator('main').evaluate(el => el.hasAttribute('inert'))).toBe(false);
      } else {
        // In the desktop side column the page remains independently usable.
        await reachable(page.locator('main button').last());
        await page.locator('.gslip-bar').click();
      }
      await expect(page.locator('.gslip-bar')).toHaveAttribute('aria-expanded', 'false');
      const slip = await page.locator('.gslip').boundingBox();
      const nav = await page.locator('.tabbar').boundingBox();
      if (slip && nav?.height) expect(slip.y + slip.height).toBeLessThanOrEqual(nav.y + 1);
      await reachable(page.locator('main button').last());
      await reachable(rows.nth(1).getByRole("link"));
      await visual(page, "slip-closed.png");
      for (const index of [2, 3, 4]) {
        await expect(rows.nth(index).getByRole("button")).toBeEnabled();
        await expect(rows.nth(index).getByRole("button")).toContainText("Analyze line");
        await expect(rows.nth(index)).toContainText("Unavailable");
      }
      await expect(rows.nth(2)).toContainText("Stale");
      await expect(rows.nth(3)).toContainText("Time unavailable");
      await expect(rows.nth(4)).toContainText("Invalid timestamp");
      await expect(comparison).not.toContainText("Invalid Date");
      const search = page.getByLabel("Find a player or market");
      await reachable(search);
      for (const term of ["points", "rebounds", "assists"]) {
        await search.fill(term);
        await expect(details).toHaveCount(25);
        await expect(page.locator('#comparison-count')).toHaveText("25 markets");
      }
      await search.fill("no-such-player");
      await expect(page.getByText("No matching markets")).toBeVisible();
      await noOverflow(page);
      await search.fill("");
      await comparison.getByRole("button", { name: "Show 15 more markets" }).click();
      await expect(details).toHaveCount(75);
      await noOverflow(page);
      await info.attach("browser-metrics", { body: JSON.stringify({ width, theme, zoom,
        ...(await page.evaluate(() => ({ effectiveWidth: innerWidth, dpr: devicePixelRatio, scrollWidth: document.documentElement.scrollWidth }))) }), contentType: "application/json" });
      expect(errors).toEqual([]);
    });
  });
}

test("quote expiry and the production time gate stay active in the fixed-clock fixture", async ({ page }) => {
  await page.clock.install({ time: new Date(Date.parse(NOW) - 3_600_000) });
  await page.clock.pauseAt(new Date(NOW));
  await page.goto(URL);
  const first = page.locator('details').first();
  await first.locator('summary').click();
  await page.clock.fastForward(21 * 60_000);
  await expect(first.locator('summary')).toContainText('No fresh eligible offers');
  for (const button of await first.getByRole('button').all()) await expect(button).toBeEnabled();
  await expect(first).toContainText('Analyze line');
  await page.clock.fastForward(4 * 60 * 60_000);
  await expect(first.locator('summary')).toContainText('Pricing closed');
  for (const button of await first.getByRole('button').all()) await expect(button).toBeDisabled();
  await expect(page.getByText(/This game has started or tips off within two minutes/)).toBeVisible();
});
