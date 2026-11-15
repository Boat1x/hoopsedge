# Slide parlay advisor

`/advisor` is the shared NBA, NHL, NFL and UFC research workspace. Home and each sport link to it; bottom navigation remains Home / My picks / Research / You. The iPhone shell treats the workspace as Research.

## User flow

Choose sports and a date, explore event facts and recorded market contracts, then set a target or explicit price range. Keep or exclude selections, select a sportsbook, and choose two to eight legs. The builder retains choices per signed-in viewer and scope on this device. It never restores an old priced search as current. Slide Picks shows supported two-way model winner leans or an explicit pass with reasons.

Target presets use a visible ±15% band around decimal odds. The range can be edited. Conversational requests use a deterministic parser for supported constraints; unsupported or ambiguous changes ask a question without changing existing constraints. The language model explains the server packet and cannot supply prices or alter probability estimates. Claims require evidence references and a second supported-claim check; unavailable/rejected explanation generation falls back to deterministic evidence.

## Evidence and calculation boundaries

- Adapters read existing publications, free schedule/stat feeds and retained captures. No additional paid Odds API calls or model promotion.
- NBA records retain prediction-run and quote-snapshot identity. The raw simulation forecast is distinct from sportsbook-blended probabilities.
- NHL player thresholds without an actual book contract are research only. Historical dates use available schedules and retained captures, without reconstructing historical predictions.
- NFL provides official schedules, prior form, descriptive scoring estimates and recorded prices. There is no fitted win/cover/total probability model; Slide Picks passes rather than inventing probabilities.
- UFC's default date scope is the next announced card. Historical dates are explicit. A captured forecast remains paired with its captured quote; a newer forecast is never substituted into old-price value calculations.
- Prices must have canonical book identity, valid event/market contracts, original source timestamps, and an age under 20 minutes. Searches close two minutes before the earliest event cutoff. A stale price remains visible for research but cannot fill a current target.
- Every candidate uses one book and one leg per event. The displayed combined price is a product of recorded singles, not a verified full-ticket sportsbook quote. No joint probability, ticket EV, staking strategy or profitability claim is computed.
- Search visits at most 100,000 states. Results disclose whether this bound was reached; bounded search cannot establish a global optimum or exhaustive absence of alternatives.
- Requested payout does not change model probabilities or Slide Picks. No model is represented as free of bias or prospectively profitable.

## Private saves and API

`GET /api/advisor?sports=NBA,NHL&date=YYYY-MM-DD` returns current research. `POST /api/advisor` accepts constraints and an optional question/focused selection, then re-reads sources, interprets intent, searches and explains. Both require group membership. Mutations also require same origin, bounded bodies and the existing analysis concurrency/rate limits.

Responses above 1 MiB stream JSON in 64 KiB byte chunks with private, no-store headers and no Content-Length. The client still reads the complete JSON envelope; market evidence is not truncated to fit a buffered function response. This matters for full NBA publications: the retained November 15 dataset produced a 7,120,916-byte advisor response.

`/api/advisor/tickets` reads, saves and deletes private research copies. The save API reconstructs the exact ticket from current server inputs, rechecks each quote after search and refuses changes/expiration. The database independently rejects invalid arithmetic, malformed snapshots and expiration during insertion. Owner RLS and group membership isolate copies; timestamps are assigned by the database and updates are disallowed. Saves retry idempotently per owner.

Account records and device copies are private personal notes, not signed source attestations. They are never consumed by the search, explanation evidence, model training, outcome grading or performance record. Direct authenticated writes can only affect one's own private notes. A device fallback remains explicitly labeled and historical. Share creates text for the user; no wager placement or sportsbook transfer occurs.

## Operations and acceptance

The additive `advisor_tickets` migration must precede deployment of account saves. No publisher cadence, paid request ceiling or activation window is changed. Scheduled captures may be outside the 20-minute window; the builder then explains the shortage instead of claiming a current price. Research remains available independently of price eligibility.

NBA schedule/statistics reads await fresh free-feed evidence when Next's cached receipt is over three minutes old. Concurrent refreshes share an in-flight request, with at most one retry for transient transport failures. Original evidence timestamps remain intact; only failed recovery falls back to the saved schedule.

Tests cover adapters and source reconstruction, model identity, exact target arithmetic, one-event/book constraints, bounded search, negation/ambiguity, scoped explanations, account/API isolation, PostgreSQL policies, stale-save races, device drafts, expiration and out-of-order UI responses. The local fictional fixture is guarded by the existing DEMO switch, disabled on Vercel; it is never a production fallback.
