# NBA publication repair — November 15, 2026

The installed Mac worker generated nine NBA games and 2,678 priced markets on
November 15 but did not publish them. Its existing five-minute material-input
guard correctly rejected the run. No freshness, cutoff, price, budget, or
immutable-record safeguards were relaxed by this repair.

## Observed failures

The immutable execution record for the 10:41 AM Eastern slot
(`503032d47d13a7d603c026a00655b19a4933844ac698bc7d4cc8376ff1de028d`) records:

| Stage | UTC |
| --- | --- |
| Prediction process started | 15:43:21.259 |
| Input responses received | 15:43:25.452 |
| Simulation outputs completed | 15:45:44.109 |
| Decision recorded in slate metadata | 15:47:20.620 |
| Input verification expired | 15:48:24.905 |
| Prediction process completed | 15:50:58.791 |
| Offline verification completed | 15:51:41.724 |
| Replay completed | 15:51:47.958 |
| Source archive uploaded | 15:51:53.376 |
| Forward records uploaded | 15:52:09.298 |

The prior evening's worker also stopped before NBA prediction because the
independent cross-sport evaluation request timed out. A free NHL/UFC evaluation
failure propagated through `publish_cross_sport.py` into the NBA slot runner.

## Changes

- Price one player's prop from that player's draw column. Previously each quote
  recalculated points and rebounds for every player in the simulation. Apply the
  same column selection when exporting player fair lines and replaying frozen
  simulation packs.
- Cache parsed timestamps within one immutable forward capture. The original
  capture parsed the same quote and input times 81,536 times across 7,414 quotes.
- Isolate failed free cross-sport evaluations and record failures of the
  independent cross-sport process without suppressing NBA prediction. The shared
  durable odds budget still applies; no additional retry or provider call was
  introduced.

## Offline evidence

The retained November 15 source responses and full simulation packs were copied
to temporary directories and replayed without provider calls or database writes.

- Forward capture: 32.11 seconds before and 7.28 seconds after under Python
  profiling. All 30 generated forward files were byte-for-byte identical.
- Deriving 200 player props from 20,000 draws and 30 players: 0.658 seconds before,
  0.022 seconds after (29.9 times faster), with exactly equal values.
- Regression tests cover a timed-out evaluation continuing to the other sport,
  NBA continuing after an unrelated sport failure, all 19 player statistics,
  forward capture, publication, and immutable record protections.

These measurements establish preserved arithmetic and removal of redundant work.
They do not establish a successful current production publication or profitable
predictions. A fresh scheduled run must still meet the original publication
checks.

## Activating the worker repair

The installed worker lives at `~/.local/share/slide/publisher`, on clean `main`
at `d7293f66f00e96506a8d676c221996ad7200e9d6` when inspected. The November 15
11:17 AM Eastern read-only health check passed with a 0.250-second clock bound.
Launchd was idle with last exit code zero. The health response's
`odds_configured: false` describes the Supabase function; provider access is
configured separately on the Vercel proxy and was working in the morning run.

Runtime source verification requires a full committed SHA and clean tracked
source/configuration, not a particular branch name. Use the reviewed, tested
release commit after it lands on `origin/main`. Both `com.slide.publisher` and
`com.slide.ufc-forward` use this checkout, so acquire **both** of their locks
before updating it. The shadow worker uses a different checkout and is untouched.
There is no need to reinstall launchd or recreate the Python environment for
these source-only changes.

Deployment order: apply the reviewed database migrations, deploy the Supabase
publisher function and Vercel release, verify their health, then update the Mac
checkout. NFL requires its report migration, publisher store validation, odds
proxy allowlist, and research endpoint to be live before any paid capture. The
committed activation reference should record the November 15 NFL authorization
while retaining the existing host, December 7 expiry, cadence and caps.

The following commands are a procedure, not an activation record. Set the exact
reviewed merged release SHA first. Fetching does not change the running source.
The locked section fails rather than waiting for or terminating an active worker.

```sh
export SLIDE_RELEASE_COMMIT='<full reviewed 40-character release SHA>'
git -C "$HOME/.local/share/slide/publisher" fetch origin main
python3 <<'PY'
from contextlib import ExitStack
import fcntl
import os
from pathlib import Path
import re
import subprocess

root = Path.home() / '.local/share/slide/publisher'
target = os.environ['SLIDE_RELEASE_COMMIT']
if not re.fullmatch('[0-9a-f]{40}', target):
    raise SystemExit('Set the reviewed full release SHA first')
def git(*args):
    return subprocess.check_output(['git', *args], cwd=root, text=True).strip()
with ExitStack() as stack:
    for name in ('publisher.lock', 'ufc-forward.lock'):
        lock = stack.enter_context((Path.home()/'.local/state/slide'/name).open('a'))
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    if git('status', '--porcelain'):
        raise SystemExit('Installed checkout is not clean; investigate without resetting it')
    subprocess.run(['git', 'merge-base', '--is-ancestor', target, 'origin/main'], cwd=root, check=True)
    subprocess.run(['git', 'merge', '--ff-only', target], cwd=root, check=True)
    if git('rev-parse', 'HEAD') != target or git('status', '--porcelain'):
        raise SystemExit('Installed source did not match the clean reviewed release')
    print('Installed clean release:', target)
PY

/usr/bin/env -i HOME="$HOME" USER="$(id -un)" LOGNAME="$(id -un)" \
  PATH=/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin PYTHONUNBUFFERED=1 \
  "$HOME/.local/share/slide/publisher/.venv/bin/python" \
  "$HOME/.local/share/slide/publisher/scripts/mac_publisher.py" --health
/usr/bin/env -i HOME="$HOME" USER="$(id -un)" LOGNAME="$(id -un)" \
  PATH=/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin \
  "$HOME/.local/share/slide/publisher/.venv/bin/python" \
  "$HOME/.local/share/slide/publisher/scripts/mac_ufc_forward.py" --health
launchctl print "gui/$(id -u)/com.slide.publisher"
launchctl print "gui/$(id -u)/com.slide.ufc-forward"
```

A lock collision means a worker is active: wait for it to finish and repeat the
locked update, without killing it. A health command can return silently when its
lock is held; require an actual successful JSON response before calling health
verified. `mac_ufc_forward.py --health` writes a local health receipt but sends no
paid request. Never delete attempt files or immutable claims. Do not invoke
`--recover-unsent`: the November 15 morning slot already sent paid requests.
The next ordinary NBA slot after this investigation is 5:17 PM Eastern.

## One NFL-only capture in the existing morning slot

`publish_cross_sport.py --sport NFL` uses the same authorization, immutable
sport-specific claim, source archive, Python daily budget and Vercel proxy budget
as the ordinary publisher. Its default remains all sports. The selector also
filters evaluations, so NFL-only work neither captures nor evaluates NBA, NHL or
UFC. It requests only `h2h,spreads,totals`, at a worst-case three credits. There is
no alternate claim or retry path.

The November 15 read-only ledger inspection found:

- Morning slot: 52 credits reserved in both daily and proxy ledgers, below 100.
- Proxy Eastern day: 54 credits reserved, including two UFC heartbeat requests,
  below 300. Neither ledger was halted.
- Latest retained quota: 14,493 credits remaining at 10:46 AM Eastern. This is
  evidence only; a fresh free quota read is mandatory before a paid request.
- One old uncertain credit remains reserved. Do not clear or refund it.
- NHL and UFC morning claims, original sources and publication records exist.
  No NFL claim or capture exists for this slot.

After the tested release and all backend prerequisites are live, the following
scoped invocation can make that single new NFL request before **2:41 PM Eastern
on November 15**, the existing four-hour start limit. It acquires the ordinary
daily publisher lock, verifies clean source and server time, then applies a local
three-credit cap in addition to the unchanged shared caps and 4,000 reserve.
The independent UFC worker remains safe under the same server-side atomic budget.

```sh
/usr/bin/env -i HOME="$HOME" USER="$(id -un)" LOGNAME="$(id -un)" \
  PATH=/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin PYTHONUNBUFFERED=1 \
  PYTHONPATH="$HOME/.local/share/slide/publisher/src:$HOME/.local/share/slide/publisher/scripts" \
  HOOPSEDGE_HOME="$HOME/.local/share/slide/publisher" \
  HOOPSEDGE_LEDGER=supabase \
  HOOPSEDGE_ODDS_PROXY=https://hoopsedge.vercel.app/api/publisher/odds \
  GITHUB_REPOSITORY=Boat1x/hoopsedge \
  ODDS_API_MAX_CREDITS=3 ODDS_API_MIN_REMAINING=4000 \
  "$HOME/.local/share/slide/publisher/.venv/bin/python" <<'PY'
import fcntl
import os
from pathlib import Path
import time
from hoopsedge.data.publisher_store import PublisherClient
from hoopsedge.live.execution import timestamp
from run_decision_slot import verified_code_commit
from publish_cross_sport import run

root = Path(os.environ['HOOPSEDGE_HOME'])
with (Path.home()/'.local/state/slide/publisher.lock').open('a') as lock:
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    verified_code_commit(root, 'host')
    token = Path.home()/'.config/slide/publisher-token'
    if token.stat().st_mode & 0o077:
        raise SystemExit('Publisher credential must be private')
    os.environ['HOOPSEDGE_INGEST_TOKEN'] = token.read_text().strip()
    client = PublisherClient()
    bound = float('inf')
    for _ in range(3):
        started = time.time()
        health = client.call('health')
        ended = time.time()
        bound = min(bound, abs(timestamp(health['server_time']).timestamp()-(started+ended)/2)+(ended-started)/2)
        if bound <= 1:
            break
    if bound > 1:
        raise SystemExit('Clock verification failed; no source request sent')
    result = run('2026-11-15T10:41:00-05:00', sport='NFL')
    if len(result) != 1 or result[0].get('status') != 'captured':
        raise SystemExit('NFL was not captured; inspect retained records, do not retry')
PY
```

Verify the resulting NFL claim, source and published records, three-credit quota
reconciliation, and visible NFL source timestamp/prices in the authenticated
web/app board. Failure keeps the claim and any reservation; inspect the retained
source before deciding whether publication-only recovery is possible. Never run
the complete morning NBA worker to obtain this NFL capture. If the authorized
start window expires, leave the slot unchanged and wait for the next normal slot.

Selector regression tests use the real OddsAPI client with mocked transport and
durable local budgets: a prior 97-credit slot admits exactly three NFL credits;
a prior 98-credit slot blocks the paid request. Both success and refusal retain
the claim, and neither path touches another sport or its evaluations.
