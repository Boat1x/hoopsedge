# Analysis UI acceptance

Run `npm run test:analysis` from `web`. The harness starts the actual Next app locally with saved live responses and a fixed clock. It exercises Board → game → player details → optional odds panel, exact quote selection, reload persistence, mobile focus/Escape behavior, team/stat filters, expiry and the two-minute pre-tip gate. Widths: 320, 390, 768 and 1440 CSS pixels. Screenshots are saved in `test-results/analysis-screenshots`; set `HOOPSEDGE_SCREENSHOTS` to another output directory when needed.

The two-game fixture is a subset of already downloaded live workflow [41541363688](https://github.com/Boat1x/hoopsedge/actions/runs/41541363688), from commit `9de02257d6167d732c3c29480be3003d709c61d7`. Its projections, quotes, availability notes and simulations have not been re-modeled or shifted to a different game date. Provenance is in `tests/fixtures/analysis/provenance.json`. The test clock is November 2, 2026, 23:00 UTC; these are not current offers. The app visibly labels the saved snapshot. No provider requests, historical downloads, quote refreshes, logged bets or wagers occur.

Fixture selection requires local demo mode and is refused on Vercel. The fixed-clock preload is used only by this test command and is also refused on Vercel. Browser HTTP requests outside the local test server are blocked. Production uses its existing signed-in data path and real clock.

The tests use Playwright's [clock API](https://playwright.dev/docs/clock) and [managed web server](https://playwright.dev/docs/test-webserver). Screenshots are actual Chromium captures, not drawn mockups. Review the images in addition to assertions; they do not independently prove current production-data freshness or strategy performance.
