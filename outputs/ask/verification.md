# Ask rebuild verification — November 3, 2026

## Scope and isolation

Worktree: `C:/Users/Novas/Documents/HoopsEdge-ask`, branch `codex/ask-rebuild`, based on remote main `149503d30ad6657f96a1cfd14730ba3bd5af647e`.
The main, pilot and model-development worktrees were not updated. No pilot activation, scheduled task, provider schedule, fitted model, research challenger, original prediction/archive, odds budget or existing authorization setting was changed. Chat reads saved data; it has no odds-download tool, SQL tool, arbitrary fetch or wagering tool.

## Reproduced failures

1. Signed-in production, November 3: “Break down tonight’s Knicks game.” returned “A game closed for pricing during the answer. Refresh before analyzing this ticket.” The handler checked every leg of the user's unrelated expired slip before returning any provider answer. The production Anthropic path responded; this was not a missing production key.
2. Saved-data browser reproduction: a three-leg Knicks request produced text calculations with `proposals: []`; chat could never transfer a candidate into the slip. The old test explicitly required empty proposals.
3. “Make it four legs, remove assists, and use DraftKings” lost its build intent and constraints, then returned the provider-configuration fallback in the local deployment.
4. Only the final tool result was retained; a later tool failure erased earlier usable results.
5. The old shared session-storage key did not partition conversation history by authenticated user or group. Requests had no cancellation, retry, durable idempotency or atomic admission limit.
6. Game-tool rendering omitted the projections it had retrieved. Latest saved slate dates were described as “tonight”; generic response validation rejected all provider-authored numbers without giving the UI structured evidence to render.
7. Environment metadata confirms the existing `ANTHROPIC_API_KEY` is production-only. Preview general conversation therefore reports a specific configuration limitation. No key was printed, decrypted or copied, and no scope was changed. The existing model identifier is retained, with an optional server-only `ANTHROPIC_MODEL` override.

Baseline screenshot: [ask-before.png](../ask-before.png). It uses the repository's labeled November 2 saved snapshot, not current offers.

## Implementation

- A contained, responsive Ask workspace with Markdown tables, safe links, multiline composer, Enter/Shift+Enter behavior, stop/retry, history, new chat, active game selector and current-slip summary.
- Server-owned context reconstructed from user turns: team versus whole-game scope, date in America/New_York, leg count, bookmaker, excluded stats and players, and payout interpretation. Explicit revisions prefer compatible existing legs before ranking remaining combinations.
- Typed application-generated game, player, exact-line, ticket, comparison and hypothetical-price artifacts. Each retains canonical identity, model run, quote snapshot, calculation timestamp, probability labels and assumptions. The provider cannot author numerical cards.
- Saved game projections and availability notes remain research information after cutoff. Player identity and same-game joint calculations use the existing verified simulation packs. Exact-line bookmaker comparison retains source and receipt times. Research selections and executable individual quotes remain distinct.
- Bounded candidate search applies constraints first, evaluates up to 160 combinations/20,000 visits, and describes results as ranked among combinations searched. No invented full-ticket offer, executable parlay EV or recommendation.
- Remove-one-leg joint recalculations distinguish marginal chance from contribution to the ticket. Explicit smaller-ticket comparisons evaluate up to 256 subsets. Hypothetical user-entered prices use the shared settlement evaluator and withhold unsupported EV.
- Explicit add/replace commands and card actions revalidate snapshot, exact quote identity, simulation compatibility, cutoff, limits and conflicts. Ordinary analysis does not replace the slip. No bets are logged or placed.
- Supabase history uses the existing authenticated user and group-membership helpers. Admission is serialized per user in the database, bounded at eight new requests/minute; identical request receipts are replayed. Historical cards are retained; snapshot changes require explicit re-analysis. Conversations cap at 30 exchanges.
- Interrupted-network retries retain the exact submitted context; explicit replacement shows a confirmation preview. Successful cards survive a later provider failure. Labeled verified dates, leg counts and user stakes are permitted in explanatory prose.
- Provider loop: five rounds, ten tool calls, 1,600 output tokens/round, 25-second provider timeout, no automatic retries, 55-second request deadline. Repeated read tools are cached. Diagnostics include request/run identity and timing, without question text or provider secrets.

## Verification

Commands run from `web/`:

| Command | Result |
| --- | --- |
| `npm test -- --reporter=dot` | 255 tests across 29 files passed after integrating current main |
| `npm run typecheck` | Passed |
| `npm run build` | Passed; production Next build includes `/api/chat` and `/api/chat/slip` |
| `npm run test:ask` | 7 conversation/browser workflows passed (16.9 seconds) |
| `npm run test:analysis` | 15 existing NBA/NHL analysis browser tests passed (20.9 seconds) |

The Ask browser suite uses the actual application and real shared calculations against the already-downloaded November 2 fixture, with fixed clocks. It blocks outbound browser traffic. Provider tests mock only the language-model boundary. This is not a current pregame demonstration or prospective model validation.

Coverage includes game date/team, Brunson over 27.5, four-to-three-leg revision, persistent no-assists constraint, real DraftKings/FanDuel coverage, missing Pinnacle coverage, +9900 total-return versus +10000 profit targets, unknown-settlement EV withholding, joint remove-one-leg comparison, exact two-leg variants, current-slip reads, explicit add commands, reopening history, duplicate submissions, malformed/oversized requests, foreign conversation/card IDs, stale snapshots, provider timeouts, cancellation, unsafe Markdown, invalid/missing legs and retained results after tool failure.

Database migration `20261103161037_ask_conversations.sql` is installed on the existing HoopsEdge project. [rls-check.sql](rls-check.sql) passed against PostgreSQL using synthetic users/groups within a fully rolled-back transaction. It verifies owner access, cross-user and cross-group isolation, membership revocation, atomic rate admission, cached request receipts and denied receipt deletion. No fixture accounts or conversations remain from that check.

One local full-suite attempt overlapped the existing analysis suite and lost Playwright trace files because both cleaned the same output directory. The conversation assertions had passed; the final Ask run is performed sequentially. Do not run these suites concurrently in one checkout.

## Captured working conversations and screenshots

Complete structured receipts: [desktop](conversation-1440.json), [390px](conversation-390.json), [320px](conversation-320.json).

Example sequence: “Break down tonight’s Knicks game” → “Brunson over 27.5 points” → “Build a four-leg Knicks-player parlay” → “Make it three legs” → “No assists” → “Use DraftKings” → Add to slip → “Analyze my slip” → “Which leg hurts the hit chance most?”

The saved fixture returns BKN at NY on November 2, resolves Jalen Brunson by athlete ID, calculates the exact requested threshold and retains each historical result through revisions. Current-slip analysis uses the browser's latest supplied legs. Payout arithmetic produces $500 total return/+9900 or $505 total return/+10000 as requested, without presenting either target as an available sportsbook quote.

Observed server computation in a captured desktop sequence: game 10ms, exact player line 13ms, initial bounded four-leg search 75ms, revisions 36–42ms, current-slip analysis 7ms, joint risk comparison 7ms. These local fixture timings exclude network/deployment latency and are not provider benchmarks.

Screenshots: [desktop workspace](workspace-1440.png), [390px workspace](workspace-390.png), [320px workspace](workspace-320.png). Full-page captures: [desktop](chat-1440.png), [390px](chat-390.png), [320px](chat-320.png).

## Limits and release status

Validated recommendations remain disabled. There is no injury-scenario simulator, live news retrieval or verified full-ticket sportsbook adapter. Actual same-game payouts cannot be inferred from leg prices. Unknown reduced-leg settlement payouts keep hypothetical EV unavailable. Search is bounded, not globally optimal. Arbitrary user-selected timezones are not exposed; user-facing dates use America/New_York.

Current saved production data was still dated November 2 during the original reproduction. The rebuild refuses to substitute it for November 3 “tonight.” Closed-game recorded analysis is available, but fresh pregame ticket creation requires eligible application data. No odds credits were spent to manufacture a demo.

Implementation commit: `68daee39a29cb455a01c87d2cfd9009940c296b5`; current-main integration: `314ac60aee9a6a628d01d166275c3d5cb2c6e465` (main `5ca6215`). PR: [#24](https://github.com/Boat1x/hoopsedge/pull/24). Preview: [Ask preview](https://hoopsedge-git-codex-ask-rebuild-procuremate.vercel.app/ask). Vercel deployment `dpl_EW2AUtCLAYgNgJoBjaqpvqcQMDrz` reached READY for the integrated branch. The browser reached the expected application login page; signed-in preview acceptance awaits a user login on this separate origin. No production app deployment has been made from this PR. The additive chat migration is already installed, as described above. CI and signed-in preview must pass before release. Local/fixture success alone does not establish production acceptance.
