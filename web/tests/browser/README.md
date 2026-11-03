# Sportsbook comparison regression suite

Run from `web/` on Windows (the committed pixel baselines use Windows Chromium):

```powershell
npm ci
npx playwright install chromium
npm run test:browser
```

`npm run test:browser:update` updates the 180 reviewed screenshots. Inspect the
images before committing updated baselines; a passing geometry check alone is
not visual approval. CI runs the same suite in four single-worker shards on
`windows-latest`. Native zoom must reach the exact expected CSS viewport before
layout checks; hosted resize delivery is allowed 30 seconds.
The venue-switch test observes completion of both real local API responses before
asserting a priced slip. Cold dev-route compilation may take longer than the UI
assertion deadline; switching venues still happens while those requests load.
Neither endpoint is mocked and non-local requests remain blocked.

The suite uses the actual `/game/401909910?d=2026-11-02` route, layout,
comparison, slip provider, and offline simulation-loading path. The banner
labels the data as a **LOCAL UI FIXTURE**. It generates 75 synthetic markets,
long names and fresh/stale/missing/invalid quote timestamps. It does not fetch
odds or run the model. The fixture reuses existing offline draws with a
synthetic run stamp so the normal run-consistency checks remain active.

The Node test-server preload and Playwright clock both use
`2026-11-02T22:05:00Z` while the application is loaded. Playwright installs its
clock an hour earlier on the blank page, then pauses at the fixture time before
navigation; this prevents slow CI startup from trying to pause in the past.
Production clock code is untouched. The existing demo
guard refuses demo mode on Vercel, including when its environment flag is set.

The matrix covers 1440, 1280, 1024, 768, 390 and 360px, light/dark themes,
and actual Chromium tab zoom at 100%, 125%, and 150%. A minimal localhost-only
extension calls `chrome.tabs.setZoom`; tests assert both its reported factor
and the resulting CSS viewport. It runs in a new temporary browser profile.
Screenshots use `Page.captureScreenshot` directly because Playwright's normal
viewport clip is incorrect after scrolling at native browser zoom.

Each matrix case covers collapsed and three expanded markets, full-name stat
searches, counts, no results, show-more, offer selection, book switching,
preserved exact quote metadata, asynchronous price loading, slip open/closed,
and every slip control across Explore, Hypothetical evaluation and Verified
quote. The desktop slip uses the side column added on main; the mobile slip
preserves its full-screen dialog, focus trap and Escape behavior. Hit testing
verifies that all slip controls are reachable, the desktop page remains usable
with the slip open, and the last page action clears the collapsed mobile slip. Document
width and scroller bounds are checked independently of screenshots. A separate
clock-advancement case verifies quote expiry and the two-minute pregame gate.

Component tests in `../market-comparison.test.tsx` cover best-price eligibility,
Eastern date/time and DST, absent/invalid times, unchanged offer identity,
same-price run refreshes, probability labels and the Monte Carlo limitation.
Existing pricing tests continue to cover full-ticket quote requirements,
missing venues, stale sources, run mismatch, calibration and spread exclusion.

No test clicks a sportsbook link, logs a bet, or contacts a paid provider.
