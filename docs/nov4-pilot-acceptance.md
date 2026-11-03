# November 4 operational acceptance

The non-spending November 3 preflight found the enabled JACOB/Novas tasks,
encrypted credentials, runtime, copied data and original artifacts ready. It
did not observe a November 4 run. Exact initial observations and archive copies
are in the [preflight release](https://github.com/Boat1x/hoopsedge/releases/tag/nov4-pilot-preflight-2026-11-03).

## Baseline freeze correction

The operational checkout remains at
`689a4ce49f8e88930c2c90695bf96ba8f5b150de`. During preflight main advanced to
`665ff36d016452fbe552a04ecdf050909a94c94d` (PR #22 UI changes). The old fallback
checked out the scheduled event commit, so it could run a different code identity
from the approved host baseline. This was a verified baseline-selection defect,
not a reason to pull new work into the operational checkout or undo the UI work.

The dispatcher now selects the immutable baseline only for scheduled slots
`2026-11-04T15:41:00Z`, `2026-11-04T22:17:00Z` and `2026-11-04T23:41:00Z`.
Other dates and manual dispatch retain their event commit and existing approval
gates. No cron, slot, paid budget, provider cadence or settlement rule changes.

Checkout must match the selected full SHA before the worker runs. The existing
worker reads `GITHUB_SHA` as code provenance, so its child environment receives
the checked-out baseline SHA. The real dispatcher/event SHA is separately saved
with the code SHA and intended slot in
`reports/executions/dispatcher-<run>-<attempt>.json`, included in the existing
Actions artifact. GitHub's own run metadata also preserves the dispatcher SHA;
the OIDC identity is unchanged. Prediction/model archives and the worker's
`source_verified` event therefore identify the actual frozen code, without
pretending the dispatcher workflow is the same revision.

Nine offline tests execute the actual workflow source-selection function and
worker launch fragment. They cover all three exact slots, the previous and next
days, the inactive DST counterpart, manual dispatch, distinct dispatcher/model
identities, and a wrong checkout stopping before a worker invocation. The worker
is a test stub: no model fit, source request, GitHub write or publication occurs.

This is a dispatcher correctness correction. The pilot model/simulator baseline,
data artifacts, active paper policy, local readiness identity and host task XML
remain unchanged. Later normal daily runs may use their own code version; they
must not relabel prior prediction records.

## Acceptance remains future work

At the November 3 preflight, all three tasks were Ready and unexecuted; their
canonical execution IDs had no claims. The clock was within the existing one
second limit, AC was online, AC sleep was already disabled and Novas was logged
in. These are point-in-time checks, not a guarantee that the machine stays ready.

The 14 existing forward objects are unchanged from their recorded hashes. Two
old November 2 captures contain 30 compatibility observations, 1,020 rejected raw
quotes (374 also marked spreads-excluded), and zero eligible snapshot forecasts,
primary singles, pending or settled observations. All 15 games in each old run
had started before decision. Each also had three missing required injury-coverage
observations. They are not November 4 commissioning evidence.

Real on-time execution, one live owner per slot, eligible publication, live
production interaction, forecast-to-settlement and observed expiry are **Not
yet observable**. Use the exact per-slot and record-integrity checks in the
preflight report. Do not report a future stage complete or infer a latency
percentile from three slots.

The ordinary already-authorized GitHub daily workflow remains the post-pilot
settlement path: update trusted results, settle recorded bets, and evaluate/append
forward paper settlement events. Do not extend the host tasks into November 5.
An earlier stage failure can delay paper evaluation; it remains pending until
the authorized evaluator actually appends trusted outcomes.

No paid odds or free quota probe was made during this acceptance work. Extra
material polling, postcompute material requests, paid refresh, recommendations,
stake advice, automated wagering and challenger promotion remain disabled.
