# Add leg — Slide Picks

Owning repository: Boat1x/hoopsedge. NBA, NHL and UFC are the combined Slide Picks app. The separate OnlyFights repository and imported native source are reference history.

UFC Add leg lives on recommended/full-board cards. Search and market browsing use the current card. Duplicate fights are blocked. Edited tickets stay separate, with immediate estimated combined odds/return, removable legs and exact selection metadata retained during refresh. The generator links the hand-maintained assets so rebuilding preserves the feature.

NBA parlay cards and builder candidates open the shared slip's searchable game/market picker. Duplicate/conflicting selections are blocked. Existing date, start-time, freshness, simulation and pricing rules are retained. Single prices do not establish a verified NBA parlay payout. NHL marginal estimates remain separate; no cross-sport or NHL parlay pricing is invented.

Passed: 494 Vitest tests, 13 UFC integration tests, standalone UFC add/remove tests, TypeScript check, whitespace check, production webpack build. Node 26 needed --no-experimental-webstorage for existing jsdom tests. The build used HOOPSEDGE_ANALYSIS_FIXTURE=1 solely for a separate output directory; demo was not enabled for the production build.

Direct browser check in Slide: searched Osbourne and added his moneyline to the Moicano/Brown ticket. Three legs returned an illustrative $106.26 for $10; original card picks stayed unchanged. Opened the combined navigation and dated NBA demo board. Automated Chrome desktop/mobile test startup stalled on this host; the flow tests are included for a working runner.

Local preview: npm run demo -- --webpack --hostname 127.0.0.1 --port 3048. /ufc and /?d=2026-11-02 use labeled saved fixtures. No deployment, account writes or wagers.
