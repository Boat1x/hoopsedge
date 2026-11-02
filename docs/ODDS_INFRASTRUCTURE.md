# Odds collection and evaluation

## Current release

The Odds API is the active feed. Ten explicitly named venues share one region cost unit. Quotes remain distinct by event, player, market, line, side and venue; stale or ambiguous mappings are rejected. Single-leg prices never establish a complete-ticket quote. All current predictions are research estimates: the prior retrospective fits use final participant information and do not establish valid early-pregame calibration. Recommendations and stakes are zero until a trustworthy prospective evaluation exists.

## Interchangeable collection

`data/collectors.py` separates collection, append-only raw snapshots and canonical market mapping. `Collector.collect` returns a source snapshot. `SnapshotStore` gives it a SHA-256 address. `MarketKey` includes settlement rules; a mapper must explicitly resolve the NBA game/player identity and the exact period, overtime and DNP semantics before quotes can be compared. `Quote` preserves provider, venue, side, decimal price, source/receive times, depth, fees and raw hash. An exchange bid, midpoint or last trade is never an executable ask. Default quotes remain indicative until price, size, fee and rule checks pass. The fallback keeps The Odds API available. There are no order-placement methods.

The working Odds API adapter uses the existing bounded client. Kalshi has an implemented official read-only transport that is disabled without a data-license reference. Polymarket US accepts an explicitly onboarded read-only client; authentication and production mapping await credentials and contract fixtures. Neither exchange is connected to recommendations or represented as a live sportsbook source.

## Source evaluation (reviewed 2026-11-02)

| Source | Evidence | Decision |
| --- | --- | --- |
| The Odds API | [V4 documentation](https://the-odds-api.com/liveapi/guides/v4/) documents named books, source timestamps, historical snapshots and credit headers. | Active feed and fallback; respect subscription rights and avoid raw public redistribution. |
| Kalshi | [Official market-data quickstart](https://docs.kalshi.com/getting_started/quick_start_market_data) documents public market/orderbook endpoints. [Developer Agreement](https://kalshi-public-docs.s3.amazonaws.com/Kalshi-Developer-Agreement.pdf) limits collection/reuse to personal trading and requires written permission for third-party sharing. | Disabled for this shared analytics application pending appropriate written data rights; no live requests made. |
| Polymarket US | [Data guide](https://docs.polymarket.us/data-guide/overview) covers BBO/L2/reference data. [Onboarding](https://docs.polymarket.us/data-guide/onboarding) requires a Market Data Agreement, public-key onboarding and read-only scopes. | Client seam ready; agreement/credentials, depth/fee mapping and contract tests remain. No account or agreement created. |
| Polymarket International | [Official restrictions](https://help.polymarket.com/en/articles/13364163-geographic-restrictions) identify US restrictions. | Not used; no proxies, location changes or bypasses. Prefer the US data program. |
| Sportradar | [NBA integration guide](https://developer.sportradar.com/basketball/docs/nba-ig-overview) documents official account setup and coverage. | Candidate licensed source for schedule/identity/injury inputs; obtain product-specific odds/history coverage and redistribution terms before implementing. |

Next storage backend: private object storage with retention locks, provider/date/event partitions, content hashes and append-only manifests. Keep normalized quote indexes in PostgreSQL. Store provider and receive timestamps separately; never mutate a historical snapshot to a newer price. Add schema-version monitoring, source freshness/coverage alerts, and per-provider budgets. Apply separate jurisdiction and license entitlements to display and collection. Book-specific executable ticket quotes, exchange fees/depth and void repricing remain prerequisites for ticket recommendations.

## Historical pilot

The fixed plan samples 14 game days of the 2025-26 regular season at the existing scheduled decision times. Named ten-book historical requests cost at most one region unit. A fixed `data-odds-pilot` branch stores `budget.json` and compressed raw responses. Each paid request reserves its worst-case cost using a GitHub SHA compare-and-swap **before** contacting the provider. Reservations are never refunded, including timeouts, HTTP errors and archive failures. A response without a trustworthy historical timestamp is rejected. An unresolved attempt cannot be retried. New runners reuse the same ledger; the lifetime maximum is 6,100 and the live reserve is 4,000. Local runs use a persistent SQLite transaction ledger. The paid workflow must always use the fixed remote ledger branch.

The pilot reports coverage and timestamp eligibility by book, including DraftKings separately. It deliberately withholds calibration, Brier, log loss, ROI, CLV and statistical intervals because decision-time injury reports, projected rosters and trained model artifacts are absent for this sample. Odds snapshots alone cannot reconstruct those inputs. The old final-roster evaluator is not used. Preserve future live runs and score them prospectively, with chronological held-out evaluation and game/day block bootstrap; report losses and non-selection as well as bets.

## Release verification

Run Python regression tests, web regression tests, TypeScript and a production build. A full publish must pass `scripts/verify_slate.py`, matching every displayed source offer against the raw response. Confirm main's CI, Vercel's production alias, the Supabase publication, signed-in comparison/slip/chat behavior and narrow viewport layout. Never infer production success from a local build.
