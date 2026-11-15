# NFL workspace

The authenticated `/nfl` workspace has weekly Games, My picks, Research, and Results views. Week navigation covers Wednesday through Tuesday so Thursday, Sunday, Monday, and holiday fixtures remain together. A game opens a keyboard-accessible detail sheet with actual scores, current records, recent results, points scored/allowed, and available game leaders.

My picks uses the shared personal-picks builder: choose winners, generate combinations, and save/share personal parlays. Tickets use its account-sync and device fallback path. These are not placed bets or verified sportsbook quotes.

## Data and reliability

`web/lib/nfl/data.ts` loads ESPN's NFL calendar-year scoreboard with a two-minute persistent cache. November needs one request; January/February reads both calendar years in parallel. The free transport allows at most two six-second attempts with a 250ms delay for a transient network/timeout or HTTP 500/502/503/504 failure. HTTP refusals, explicit provider backoff, and invalid JSON/schema are not retried. The transport strips unrelated bookmaker data before caching. No ESPN odds are used.

Every source retains its original receipt time. After ten minutes, a stale cache receipt triggers an awaited fresh read, shared with any in-flight background revalidation. This prevents the first visit after an idle period from failing simply because Next returned its old cache entry. Failed recovery renders a recoverable unavailable state rather than “no games”; expired rows are never relabeled as fresh. Incomplete events are excluded and reported. The page refreshes the server payload every minute while visible and when returning to the app, preserving picks and open details. Scores can lag the two-minute feed cache. After ten minutes without fresh schedule evidence, the client hides scoring estimates. The NFL layout and data path are independent of NBA publishing.

## Sportsbook captures

NFL uses the existing scoped Mac publisher and shared Odds API proxy. `scripts/publish_cross_sport.py` requests `americanfootball_nfl` moneylines, spreads and totals once per existing approved slot, at a maximum of three credits per slot (nine per day). The existing 100-credit slot cap, 300-credit shared daily cap, 4,000-credit reserve and December 7 activation end remain unchanged. Paid failures retain their claim; reruns cannot repeat the paid attempt. NFL evaluation is explicitly not commissioned, and NHL/UFC evaluation remains separate.

`web/lib/nfl/markets.ts` verifies exact paired contracts, American prices, opposite spread points, matching total points, original bookmaker timestamps, and future kickoff. Duplicate provider matches, duplicate books/markets, three-way moneylines, stale quotes, or invalid evidence are withheld. The original source hash and provider response are archived in `slide-nfl-market-capture-v1` reports. Page views only read `quant_reports`; they never request paid odds.

The UI matches both team names, home/away orientation, and exact kickoff before attaching a capture. It compares sportsbook-specific moneylines, spreads and totals in game details and supplies an exact same-book moneyline pair to the personal-picks builder. Captures older than twenty minutes are visibly stale; started games are marked closed. A saved single-game quote is not a verified full-ticket parlay offer.

Deployment requires migration `supabase/migrations/20261115161757_nfl_market_captures.sql` and the updated publisher Edge Function before the worker can persist NFL captures. Existing sports and read-only authenticated table access are preserved. No migration or paid request is executed by the test suite.

## Scoring baseline

For each team, up to eight prior completed regular-season games from the same season supply average points scored and allowed. The expected home points are `(home scored + away allowed) / 2`, and vice versa. Both teams need at least three observations. The baseline has no fitted coefficients and no claimed validation, edge, win probability, or profitability. Injuries, quarterback changes, weather, opponent strength, and home advantage are not modeled. NFL player-prop projections are not connected.

Pregame estimates and new personal selections close two minutes before known kickoff. Postponed, delayed, unknown-time, live and final fixtures cannot create new pregame tickets. Past weeks show final results and actual form, never reconstructed “saved predictions.” No NFL model track record exists yet.

## Verification

Run `cd web && npx vitest run tests/nfl*.test.ts tests/nfl*.test.tsx`. Coverage includes Eastern/DST week boundaries, January season history, malformed/missing feed data, original receipt freshness, actual score parsing, filtering future results, minimum history, tied outcomes, pre-kickoff closure, strict bookmaker contracts, quote provenance, shared budgets, publisher authentication, and PGlite migration/permission checks. Local demo mode uses explicitly marked fictional fixtures; production always uses the real providers.

With the local demo server on port 3075, `node web/tests/nfl-browser.mjs` from the repository root verifies 320px, 390px, and desktop layouts, matchup details, personal-parlay save/reload, Results and Research navigation, and horizontal overflow.
