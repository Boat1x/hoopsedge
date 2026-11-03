# Pregame commissioning evidence — 2026-11-03 UTC

## Acceptance status

**Not yet commissioned for real prospective forecasting.** The current forward/v1
store contains zero eligible snapshot forecasts, zero primary single decisions,
zero pending observations and zero settled observations. Neither a qualifying
pregame publication nor a forecast-to-settlement cycle has been demonstrated.
“No settled prospective observations yet” is the correct result; no performance
score or profitability claim follows from these tests.

Main was fetched before editing and was exactly
`d5b6e8ca514adde46836cac49e5903f79e8a8aeb`. Its Vercel commit status points to
[READY production deployment](https://vercel.com/procuremate/hoopsedge/3uEBmR9U7AxiJgWXKw1KG2g5kEqN),
which served `hoopsedge.vercel.app`. This is deployment evidence, not forecasting
acceptance. Final fix commit, CI, migration deployment and screenshots are attached
to the [commissioning release](https://github.com/Boat1x/hoopsedge/releases/tag/commissioning-2026-11-03).

Machine-readable evidence: [commissioning-2026-11-03.json](evidence/commissioning-2026-11-03.json).
This contains original timestamps, game statuses, capture/manifest/archive hashes,
source rejection counts and complete forward-report references. It contains no keys.

## Exact runs and records inspected

| Full scheduled run | Due, Eastern Nov 2 | GitHub created, UTC Nov 3 | Trigger delay | Slate job start | Finished |
| --- | --- | --- | --- | --- | --- |
| [41572426643](https://github.com/Boat1x/hoopsedge/actions/runs/41572426643) | 17:17 EST / 22:17 UTC | 03:28:40 | 5h 11m 40s | 03:28:50 | 03:32:44 |
| [41575484114](https://github.com/Boat1x/hoopsedge/actions/runs/41575484114) | 18:41 EST / 23:41 UTC | 04:00:08 | 4h 19m 08s | 04:00:16 | 04:03:54 |

Both ran main d5b6e8c successfully. Price/simulation steps took approximately
128 and 123 seconds. Runner pickup after workflow creation took 10 and 8 seconds;
the hours of delay preceded job execution. The cron/DST gate used the intended
trigger instant correctly, including across UTC midnight. Gate-only runs
[41569131809](https://github.com/Boat1x/hoopsedge/actions/runs/41569131809) and
[41573717739](https://github.com/Boat1x/hoopsedge/actions/runs/41573717739) correctly
skipped the EDT alternatives (16:17 and 17:41 EST). No cron expression, timezone,
paid frequency or dispatcher was changed.

GitHub [documents possible schedule delays](https://docs.github.com/en/actions/how-tos/troubleshoot-workflows#scheduled-workflows-running-at-unexpected-times).
The observed delay is an operational availability problem, even though rejecting
these late runs was correct. These logs do not establish GitHub's internal cause.
An earlier-time trigger alone would not guarantee punctual execution.

Downloaded the two existing Actions artifacts `slate-2026-11-02-<run_id>` and
read the corresponding private `data-odds-snapshots` tree
`a6a60a0fe71b8dac911827c2a441c76569af31ef`. The tree was complete, not truncated.
Both sets of prediction/rejection chunks matched their durable store bytes.
Every one of the 49 hashed source/model artifacts in each bundle verified,
including fitted_models.pkl, decision_features.parquet, run_inputs.json,
calibration/configuration, raw odds, source receipts and both simulation packs.
The scheduled logs also contain their successful frozen replay. A reproducible
post-start calculation does not qualify as a prospective prediction.

| Run | Capture ID | Durable raw archive | Supabase run / actual publication |
| --- | --- | --- | --- |
| 41572426643 | `3da5c30d337a920a0e8398333c3c8cb485b06d555c044b4f7596502a5110686d` | `raw/2026-11-02-41572426643-1.tar.gz` | 10 / 03:32:28.220439 UTC |
| 41575484114 | `5d67c0827005c8ba57de72ead787f2dd5ee5b7f7f9daba3e571ec4c20275dd2a` | `raw/2026-11-02-41575484114-1.tar.gz` | 11 / 04:03:39.150334 UTC |

Captures live under `forward/v1/captures/<capture_id>/` on that same private
branch. Receipts were stored at 03:32:22 and 04:03:33 UTC, before their actual
Supabase publications. Production `runs` rows match the archived prediction,
quote-snapshot and capture IDs exactly. Candidate counts were zero.

Reports inspected:
- `forward/v1/reports/2026-11-02/a72253bb0ef2c9194449996c62692a1dea75d5b866ab7cf401eb37f2f747ac45.json.gz`
- `forward/v1/reports/2026-11-02/d39e64928d0a73d3a95a9fdb6861b7816f0c341f52bd954563ccca7d277bf3ae.json.gz`

The legacy pregame publication, Supabase run 5 at 22:58:39.679430 UTC Nov 2,
contained 4,743 candidates from 9de0225 / workflow 41541363688. It has no
prediction_run_id, quote_snapshot_id or forward receipt in the publication ledger.
It is historical research, not an eligible v2 prospective cohort. No records were
backdated or retroactively added. Earlier run 4 likewise lacks those identities.

## Counts and rejection reasons

| Run | Eligible snapshots / primary singles / pending / settled | Game status | Raw rejected quotes | Spreads among those rows |
| --- | --- | --- | --- | --- |
| 41572426643 | 0 / 0 / 0 / 0 | 8 final, 6 in progress, 1 end period | 590 | 216 |
| 41575484114 | 0 / 0 / 0 / 0 | 10 final, 5 in progress | 430 | 158 |
| Cumulative store | 0 / 0 / 0 / 0 | 30 compatibility observations, not forecasts | 1,020 | 374 |

All 15 tips were already past in both runs. There were no eligible pregame markets
at decision time; this was not an empty provider response. All 590/430 raw quotes
had timestamps younger than 20 minutes, but they were post-start prices and must
not price a pregame simulation. The raw archive's fallback rejection code is
`not_normalized_by_live_parser`, with `spreads_excluded` on overlapping rows.
The game/time evidence explains that broad rejection code; reason totals are not
mutually exclusive. No new paid requests are needed to resolve it.

Each run separately had 12 unchanged input fingerprints and three unavailable
required injury-coverage checks: BKN at NY (401909910), MIL at MIN (401909915),
MIA at LAL (401909921). The injury response did not explicitly cover both teams.
This is not evidence of healthy players or unchanged injuries. No material-change
status, artifact-integrity failure, archive/publication failure or normal paper
selection/deduplication exclusion explains the zero primary count in these runs.
The last report's selection exclusions are empty because there were no singles
to select, not because every raw quote was eligible.

No settlement events exist in the inspected forward/v1 tree. Pending games are
kept pending by the existing evaluator. Fixture tests cover missing outcomes,
push/DNP exceptions, matched probability rows and append-only corrections; those
are code checks, not live settlement evidence. Policy `forward-paper-v2` remains
unchanged: first eligible decision per game/book/player/stat/side, even across
line changes/model versions; immutable later snapshots remain audit observations.
No one-sided no-vig baseline is invented. Singles and unquoted parlay research
remain separate. Without an executable ticket quote and supported settlement
rules, there are no executable parlay returns.

## Measured availability

| Run | Scoreboard receipt | Injury receipt / source timestamp | Verification expires | Seconds remaining at actual publication |
| --- | --- | --- | --- | --- |
| 41572426643 | 03:29:59.717463 | 03:29:59.929252 / 03:29:53 | 03:34:59.717463 | 151.497024 |
| 41575484114 | 04:01:16.219376 | 04:01:16.574981 / 04:01:07 | 04:06:16.219376 | 157.069042 |

All times above are UTC Nov 3. Scoreboard source timestamps were absent and stay
null. Receipt time is not a claimed source update. Verification expires at the
earlier required receipt + 300 seconds, independently of quote source time.
The pipeline used 148.5 and 142.9 seconds of that window before publication.
Actual pregame price availability was **zero seconds** because all games had
already started. Raw quote source ranges were 03:18:40–03:30:12 and
03:54:27–04:01:29; their 20-minute lifetimes cannot reopen closed games.

For a future qualifying offer, usable time ends at the earliest of material
verification expiry, source quote time + 20 minutes, or tip minus two minutes.
A material change or required-source failure closes current-price eligibility
sooner. A publication/receipt timestamp never restarts any of these clocks.

Deterministic browser fixtures exercise current verified research, just before
verification expiry, expired verification with research/slip exploration still
available, old quotes and pre-tip closure. Known input changes block the affected
selection while keeping recorded projections visible. Exact quote clicks recheck
the corrected current clock; labels refresh on the existing ten-second UI timer.
That display-tick lag is disclosed; it is not an extension of eligibility. Fixture
captures are labeled `fixture-*`. Production captures use the real clock and
are labeled `production-*`; no production pregame screen is claimed.

## Narrow commissioning fixes

1. Skip featured odds calls and even the free event-map read when no games can
   be priced; retain normal model/archival/settlement duties for closed slates.
   An entirely empty verified scoreboard gets `no_games.json`, an archived raw
   response and normal forward evaluation. It does not create a fake forecast or
   fail the workflow looking for a nonexistent slate. Cron times remain intact.
2. Repeat full-slate price/material/cutoff checks after archival and under the
   existing database publication lock. Closed recalculations cannot replace the
   last recorded pregame board. One closed priced game cannot hide behind another
   open game. Expired/new future-dated prices fail closed.
3. Make the five-minute boundary exclusive consistently in Python, SQL and client.
4. Gate `--monitor-only` on a separate dated source-permission approval, scoped
   to one or two named game IDs for one <=90-minute pilot at 180-second intervals.
   Committed approval is null. No paid client is constructed. Existing create-only
   archive claims/cache deduplicate concurrent/restarted workers. Ambiguous batches
   are not retried; cache hits preserve receipts; affected-game observations merge
   without erasing other games' status. Previously observed changes remain invalid
   until a new compatible prediction is produced.
5. Capture usable carried quotes during monitoring in the same forward/v1 record,
   verifying the exact original source, receipt, line and frozen-distribution
   probabilities. Never reset the quote time or overwrite the carried display.
   Missing raw provenance blocks publication. Repeated monitoring does not add
   independent primary bets. Preserve original model and separate decision-code
   identity. The currently implemented monitor requires carried quotes' original
   raw evidence in the restored prediction bundle; a later paid-refresh quote
   whose source exists only in another bundle fails closed pending restoration.
6. Extend the existing offline verifier with `--directory`, `--report` and
   `--require-eligible`; an integrity check explicitly does not assert a verified
   pregame display. CLI logging now states that recommendations are disabled.

Tests: Python suite (144 passing at this checkpoint), web unit suite (131),
typecheck, production build and ten analysis browser tests passed locally. The
SQL regression transaction passed and rolled back all fixture rows. CI and the
final revision's actual results are attached to the release. No assertion was
weakened: an old odds fixture now supplies its required pregame status.

## One bounded activation proposal — NOT approved or scheduled

[Official schedule](https://www.nba.com/games?date=2026-11-04): Nov 3 has no games;
Nov 4 Hawks–Wizards and 76ers–Pistons start at 19:00 EST.
Propose one material-only pilot for those two matchups on **Nov 4, 17:30–19:00
EST (22:30–00:00 UTC)**, stopping each game at its 18:58 EST cutoff. Bind their
exact ESPN IDs from the already-authorized scheduled scoreboard before activation;
no guessed IDs, automatic substitutions or rolling daily approval.

One decision must approve that scope, an operator/dispatcher and a documented
permitted basis for the increased ESPN scoreboard/injury access. Public/free
availability alone is insufficient. If permission or explicit team coverage
cannot be established, the pilot does not activate. Paid refresh remains disabled.

- Cadence: one batch every 180 seconds from the actual prior request start, at
  most 30 batches / 60 source GETs total, shared across both games. Each batch uses
  one existing scoreboard and one league injury request, without provider retries.
  It does not double the source count per game. Requests stop outside the window,
  with no eligible approved games, on missing approval, or uncertain cache claims.
- Runtime: a single bounded operator process on an already-authorized host, with
  the trusted prediction archive and current processed inputs. Do not use the
  observed delayed GitHub cron as a three-minute dispatcher. A new automated host
  or account is not provisioned here. Existing immutable GitHub storage remains
  the cache/claim/archive/forward store; storage and REST access need capacity.
- Authentication: existing registered ingest token plus repository-scoped GitHub
  credentials in a secret store. Daily-workflow OIDC trusts only daily.yml on main;
  it cannot authenticate a new monitor workflow without a separately reviewed
  trust change. No credential or permission expansion was performed.
- Failure: archive each observed failure/change, publish affected-game invalidation,
  and keep the previous accurately aged snapshot if recording/publication fails.
  No response means unavailable, never unchanged. At five minutes without fresh
  verified receipts, current EV/quote selection expires. No automatic retry of an
  ambiguous batch, no fake fresh timestamp, and no automatic recommendation switch.
- Publication: restore and verify the current run's artifacts; if a normal full
  run replaces it, re-anchor to that new immutable archive. Every observation uses
  the existing receipt-before-publication path; primary decision keys stay fixed.
  A monitoring tick cannot reopen a cutoff game. Archive/ingest latency must fit
  the remaining two-minute margin between polls and verification expiry.
- Quote limitation: this pilot maintains input verification only. Saved odds still
  expire after 20 minutes. It cannot provide continuously current price EV between
  the three existing daily runs. A 15-minute odds refresh alone also cannot cover
  the five-minute material requirement.

No paid activation is included. The earlier 1,080-credit illustration remains
only two games × three markets × six calls × 30 days. Caps remain proposed:
1,500/explicit period, 50/Eastern day and 4,000 reserve plus scheduled headroom.
No current balance is inferred from archived headers. A separate future paid
approval would need dates, two exact daily games, three core markets, current
quota reconciliation and scheduled headroom; none is approved by this report.

## Remaining acceptance checks (future evidence required)

The next existing daily slots on Nov 3 are off-day processing, not opportunities
to force a forecast. On the next actual game day, inspect the normal run, without
an extra paid dispatch:

1. Download its existing artifact and verify its receipt/hash against forward/v1.
   Run `python scripts/verify_slate.py YYYY-MM-DD --directory EXTRACTED_ARCHIVE
   --report SEPARATE_REPORT.json --require-eligible`. A zero result fails this
   acceptance check even when the scheduled job and replay are green.
2. Require at least one genuinely pregame decision AND archive receipt, matching
   exact fresh quotes, compatible required inputs and complete frozen artifacts.
   Verify the published database identities/pack hashes and displayed probabilities
   against that record while the actual eligibility window is still open. Exercise
   research selection/persistent slip; archive screenshots with the real UTC time.
3. After trusted final box scores arrive through the normal update, require the
   original decision to remain byte-identical and receive a versioned settlement
   event. Keep unresolved/unsupported results pending or explicit exceptions.
   Check matched model/market/blended rows and deduplication, then report sample
   sizes, stratification and dependence-aware uncertainty under unchanged v2.

Neither future check was observed or marked complete. No background monitor is
running. Changes to files covered by the model recipe also require a new normal
full prediction run; old archives are not silently made compatible with new code.
This task initiated **zero paid provider requests, zero historical
provider downloads, zero monitor source polls and zero additional full-slate
runs**. The two pre-existing authorized scheduled runs used three credits each;
that waste is the request guard fixed here. Recommendations, stakes, automated
wagering and paid refresh remain disabled.
