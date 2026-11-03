# Eastern slate selection and independent schedule

The Board, Ask and layout previously selected the latest published slate and
called it Today. A failed or empty later run therefore left yesterday under
today's heading. The slip also discarded local storage when that date changed.

The application now defaults to the current America/New_York calendar day.
The proxy supplies one request clock/date context; valid explicit `?d=YYYY-MM-DD`
navigation remains fixed. Calendar arithmetic and current-instant conversion
are separate. Board, Picks, Ask, games, ticket APIs, chat tools, navigation and
slip settings use exact dates. Latest-slate reads remain only for a labeled
history link or an explicit latest/saved-slate research request.

NBA Today views refresh saved application data on client mount, focus, visibility return and
every visible minute. The mount check covers resume/midnight events arriving
before hydration installs browser listeners. This does not run on NHL or unrelated account pages.
React router refresh preserves client conversation and slip state. There are
no model, odds, ESPN or historical-download calls in this path. Run cache keys
include NBA, selected date and quote snapshot. Source quote and material-input
timestamps are unchanged.

## Schedule provenance and limitations

`public.schedule_days` is independent of `slates`, predictions and the forward
ledger. Its primary key is `(sport, schedule_date)`. Only authenticated group
members may read it; client roles cannot write it. No existing table, policy,
RPC, immutable decision, model artifact or pilot configuration was altered.

The initial November 1–30 schedule was imported **offline** from the existing
`nba_schedule_2027.parquet` season artifact. SHA-256:
`6c4a7130d844c2b0f4c1bbeb5e74b43a6d873b069d4578873b5a3a86697e38ec`.
The normalized evidence is [schedule-november-2026.json](evidence/schedule-november-2026.json):
30 days, 215 matchups; November 2 has 15, November 3 has zero and November 4 has 14.
These are saved schedule observations, **not** new live provider checks or
prospective forecasts. Original source-update and receipt timestamps were not
preserved in that artifact and remain null. Database persistence time is labeled
as persistence, never source freshness. The reviewed coverage is the known
November regular-season schedule; absence outside it is not evidence of no games.

`scripts/export_schedule_snapshot.py` reads only a local parquet artifact and
requires an explicit reviewed date interval. It normalizes UTC starts to Eastern
dates, validates canonical identities and writes hashed JSON for import into the
same table. Keep the input and JSON as evidence when importing subsequent already
authorized collections. No automated importer or new source collection has been
scheduled; changed/postponed games require an updated permitted source artifact.
Beyond imported coverage, the app says **Schedule has not been synced**. A failed
database read or malformed schedule says **Schedule unavailable**. Neither means
no games. Source-access/cadence approval is needed only if future work requires
new collection beyond the existing authorized operation.

Games join by canonical ID and exact selected date. The complete saved schedule
is retained when analysis is partial. Missing forecasts produce schedule-only
cards, not fake predictions. Old analysis is available through dated links;
current odds unavailability is separate from analysis availability.

## Conversation and slip behavior

Each new chat user turn stores its resolved date. Tonight resolves to Eastern
today unless an explicit calendar selection is active. Follow-ups retain the
historical turn's date; an explicit date in a question takes precedence over
latest-slate wording. Educational and hypothetical responses remain available.
Action-time exact-market, run/snapshot, compatibility and cutoff checks remain.

A stored slip is restored once with its original date and legs. Navigating to
another day retains it and blocks pricing or additions across dates. Its dated
label and explicit **Start a new slip** action make the transition deliberate.
An unrelated day's prices, metadata and simulation packs cannot relabel it.

## Validation and release evidence

Deterministic unit/API coverage includes UTC/Eastern disagreement, midnight,
both DST transitions, tonight resolution, historical follow-ups, exact joins,
empty versus failed schedules, focus/visibility return, retained slips and
new publication identities without state loss. Browser coverage exercises
desktop/mobile empty/pending/partial/unavailable/history states, Ask tonight,
slip retention and an actual route refresh across a controlled Eastern midnight.
Fixtures are explicitly labeled and never enabled on Vercel.

Local results before release: 296 web tests; typecheck and production build;
15 analysis/NHL browser cases; 7 Ask browser cases; 3 date browser cases;
36 comparison browser cases; 3 offline schedule-export tests.
The CI `date-browser` job publishes screenshots/traces in
`eastern-date-fixture-evidence`. The release evidence bundle separately identifies
actual deployed screenshots and fixture screenshots and records the exact CI
and deployment identities.

Implementation is isolated from the pinned pilot checkout at
`689a4ce49f8e88930c2c90695bf96ba8f5b150de`. It builds on the Ask follow-up in PR #25;
the application's code commit need not equal the prediction/model commit.
The pilot's tasks, credentials, schedules, execution claims, budget, evaluation
policy, simulation format and publication identities are unchanged.

No additional paid odds requests, historical downloads, model dispatches,
recommendation activation, stake advice or automated wagering are part of this
change. Deployment and fixture success do not establish prospective forecasting
performance or profitability.

Fixture screenshots (not production):

- [Today / no games — desktop](evidence/slate-date-fixtures/today-empty-1440.png), [mobile](evidence/slate-date-fixtures/today-empty-390.png)
- [Schedule pending — desktop](evidence/slate-date-fixtures/pending-1440.png), [mobile](evidence/slate-date-fixtures/pending-390.png)
- [History / partial coverage — desktop](evidence/slate-date-fixtures/history-partial-1440.png), [mobile](evidence/slate-date-fixtures/history-partial-390.png)
