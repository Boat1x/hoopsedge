/** Start `npm run demo -- --port 3075`, then `node tests/nfl-browser.mjs`.
 * Optional first argument changes the origin. No live wagers or provider calls.
 */
import { strict as assert } from "node:assert";
import { chromium } from "@playwright/test";

const origin = process.argv[2] ?? "http://127.0.0.1:3075";
const future = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
const browser = await chromium.launch({ headless: true });
try {
  for (const width of [320, 390, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const errors = []; page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${origin}/nfl?date=${future}`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Open Kansas City Chiefs at Buffalo Bills" }).click();
    const dialog = page.getByRole("dialog"); await dialog.waitFor();
    assert.match(await dialog.innerText(), /Recent team form/);
    assert.match(await dialog.innerText(), /Points \/ game/);
    await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
    await page.getByRole("link", { name: "My picks", exact: true }).click();
    await page.getByRole("button", { name: "Pick Buffalo Bills to win" }).click();
    await page.getByRole("button", { name: "Pick Dallas Cowboys to win" }).click();
    await page.getByRole("button", { name: "Create parlays", exact: true }).click();
    await page.getByRole("button", { name: "Save parlay", exact: true }).click();
    // The generated ticket must also survive navigation, independent of its
    // current local/account synchronization status.
    await page.locator("summary").filter({ hasText: "Saved parlays" }).click();
    await page.getByRole("button", { name: "Remove", exact: true }).waitFor();
    await page.reload({ waitUntil: "networkidle" });
    await page.locator("summary").filter({ hasText: "Saved parlays" }).click();
    await page.getByRole("button", { name: "Remove", exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${width}px overflow`);
    await page.getByRole("link", { name: "Results", exact: true }).first().click();
    assert.match(await page.locator("main").innerText(), /Baltimore Ravens/);
    await page.getByRole("link", { name: "Research", exact: true }).first().click();
    await page.getByRole("heading", { name: "Recent form. Real results." }).waitFor();
    assert.deepEqual(errors, [], `${width}px browser errors`);
    console.log(`NFL ${width}px: details, personal parlay save/reload, results, research and overflow passed`);
    await page.close();
  }
} finally { await browser.close(); }
