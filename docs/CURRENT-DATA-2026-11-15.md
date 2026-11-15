# Current forecasts and recorded prices — November 15

The morning NBA run computed nine games and 2,678 contracts, but the original
five-minute material attestation expired before archival/publication. The
publication guard correctly refused it. The active checkout now contains the
previous pricing/capture optimizations plus one bounded free postcompute
scoreboard/injury recheck per authorized model execution. Actual response
receipts are archived; changed/missing inputs remain ineligible. Forecast
weights, freshness limits and prospective-validation status are unchanged.

The user's November 15 request authorizes one new 15:00 Eastern repair slot,
with its own immutable claim. This is not a retry or recovery of the morning
attempt. The dated extra slot does not recur. All existing 100/run, 300/day and
4,000 remaining-credit safeguards still apply; activation ends December 7.

## Independent current prices

`/api/publisher/markets` is a scoped-token worker endpoint. It reads free current
schedules and captures NBA winner/totals, NHL winner, and NFL winner/spread/total
markets. Collection uses fifteen-minute buckets within ninety minutes of the
next game, otherwise hourly within twelve hours. A five-minute Mac heartbeat
does not itself imply a paid request. No page view triggers provider collection.

The collector reserves at most 96 credits per Eastern day inside the existing
shared 300/day budget and 4,000 reserve. An uncertain attempt is retained, never
refunded/retried. A lost or invalid provider receipt halts collection. Expired
activation, cutoff, midnight and bucket boundaries are checked again immediately
before paid dispatch. Budget exhaustion is reported as degraded coverage.

Original responses and quota receipts are retained before model-independent
capture publication. Readers rebuild exact two-sided markets from that evidence;
they reject changed orientation/start times, conflicting or future prices, and
stale contracts. Fresh source quotes can support the advisor's same-book ticket
arithmetic without a model publication. They never refresh a model timestamp,
establish model compatibility/EV, or claim a sportsbook's full-ticket price.

NBA board and game details and NHL board expose these separate quotes. Older NBA
player-prop quotes still require their original model/capture identity and expire
normally; the new low-cost collector does not continuously refresh player props.
Forecasts remain research estimates, not validated profitability claims.

## Operations

The stable publisher checkout is `~/.local/share/slide/publisher`. Update it only
while holding `publisher.lock`, `ufc-forward.lock` and `market-refresh.lock`.
Never delete attempt markers or immutable remote claims. Install the new worker
from its clean committed checkout with:

```sh
.venv/bin/python scripts/install_mac_market_refresh.py --checkout "$HOME/.local/share/slide/publisher"
```

The installer performs a read-only health request first. Logs/health receipts
live under `~/.local/state/slide/market-refresh*`; the Mac must remain awake,
online and signed in. Existing UFC forward/shadow behavior is unchanged.

NHL historical evaluation excludes the new price-only schema and fails closed
on malformed model history. NBA model health selects only `daily-analysis`
reports, so successful price collection cannot hide failed forecast publication.

## Verification

Before release: 311 Python tests and 872 web tests passed; TypeScript passed.
New tests cover immutable execution identity, real receipt provenance, changed
inputs, quote matching, model-independent ticket construction, shared caps,
concurrent ticks, lost responses, delayed-I/O bucket changes, RLS and mixed NHL
evaluation history. Existing UFC market-watch tests passed.

Hosted migration admits the new capture schema without changing client access:
authenticated users retain SELECT and cannot INSERT. Existing security advisor
findings predate this change; no auth/RLS privileges were broadened.

Deployment and live acceptance receipts are retained in
`reports/research/current-data/` (generated evidence, not committed).

## Live matching correction

The first live capture retained 160 NBA, 153 NFL and 66 NHL paired market offers
using six provider credits. NBA/NHL bookmaker starts were consistently ten
minutes after the public schedule (for example Lakers at Phoenix: 21:10Z versus
21:00Z). An exact timestamp join therefore withheld otherwise matched quotes.
NBA/NHL now allow at most fifteen minutes on the same Eastern date with matching
home/away identities and reject ambiguous provider/schedule matches. NFL remains
an exact kickoff join. Derived eligibility always uses the earlier start; the
original provider timestamp stays in source evidence. Personal-pick quote
cutoffs survive client-side aging and cannot extend availability.

## Archived NBA publication recovery

The 15:00 Eastern execution computed nine games and 2,484 contracts. Its real
postcompute checks found seven unchanged games and two without sufficient
injury coverage, but PostgreSQL canceled the atomic publication at its inherited
eight-second timeout while inserting contracts. No partial slate was committed.
A forced-rollback benchmark of the same ingest completed in 641 ms; this does
not prove an intrinsically slow insert or rule out transient production cost.

The publication RPC alone receives a bounded thirty-second ceiling. Small JSON
work sets are extracted once, and freshness/cutoff checks run again after writes
so a delayed transaction cannot commit expired evidence. Role/global timeouts,
access policies, and five-minute material/twenty-minute quote limits stay intact.

`recover_archived_forecast.py` provides one explicitly referenced, artifact-only
recovery per failed execution. It verifies the original manifest and forward
receipt, obtains one new free scoreboard/injury batch, retains exact prediction
outputs and simulation bytes, and archives a separate linked compatibility
record. Original prices are omitted from this recovery; current game prices
continue to use their independent capture identity. No paid request or model
recomputation is made, and original failed execution records are preserved.

This recovery restores game and player projections and winner research. It does
not restore expired player-prop contracts in the advisor. Those require a
successful scheduled model/odds run; current game quote collection does not
pretend to refresh props or establish a validated model edge.

Recovery release verification: 331 Python tests, 890 web tests (including 13
publication transaction regressions), and TypeScript passed. Independent review
confirmed original artifact preservation and quote separation, and caught an
eligible-game cutoff gap that is now covered by a delayed-write rollback test.
