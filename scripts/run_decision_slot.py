"""Bounded direct worker; existing daily cron and an approved host share claims.

No daemon, scheduler registration or automatic retry. --health only reads stored
observations, including slots whose workers never started. New host execution is
disabled by config/execution.json. All child commands are existing pipeline steps.
"""
import argparse
import json
import os
import platform
import shutil
import subprocess
import sys
from pathlib import Path
from uuid import uuid4
from hoopsedge.config import PATHS
from hoopsedge.data.publisher_store import durable_ledger
from hoopsedge.live.execution import Execution, authorize, timestamp
from hoopsedge.live.forward import utcnow
from hoopsedge.live.records import canonical, digest


def verified_code_commit(root, origin):
    """Native execution must record committed source, never an inherited CI SHA."""
    if origin == 'github-schedule':
        sha = os.environ.get('GITHUB_SHA', '')
    else:
        sha = subprocess.run(['git', 'rev-parse', 'HEAD'], cwd=root, capture_output=True, text=True, check=True).stdout.strip()
        dirty = subprocess.run(['git', 'status', '--porcelain', '--untracked-files=no'], cwd=root,
                               capture_output=True, text=True, check=True).stdout.strip()
        if dirty: raise ValueError('Native worker requires clean committed tracked source and configuration')
        if os.environ.get('GITHUB_SHA') and os.environ['GITHUB_SHA'] != sha:
            raise ValueError('Inherited GITHUB_SHA differs from native checkout')
    if len(sha) != 40 or any(c not in '0123456789abcdef' for c in sha):
        raise ValueError('Verified full code commit required')
    return sha


def run(args, *, ledger=None, command=None, clock=utcnow):
    recovery = bool(getattr(args, 'recover_unsent', False))
    if args.health and recovery:
        raise ValueError('Health is read-only and cannot perform recovery')
    config = json.loads((PATHS.root/'config/execution.json').read_text(encoding='utf-8-sig'))
    started = clock()
    identity = authorize(config, args.scheduled_for, args.origin, platform.node(), started) if not args.health else None
    code_commit = verified_code_commit(PATHS.root, args.origin) if not args.health else None
    ledger = ledger or durable_ledger(args.repo, 'data-odds-snapshots', 0, scope='daily-execution-v1')
    if recovery:
        if (args.origin != 'host' or os.environ.get('HOOPSEDGE_LEDGER') != 'supabase' or
            os.environ.get('HOOPSEDGE_ODDS_PROXY') != 'https://hoopsedge.vercel.app/api/publisher/odds'):
            raise ValueError('Manual unsent recovery is specific to the authenticated Mac proxy')
        from hoopsedge.live.recovery import prove_unsent_failure, RECOVERY
        prove_unsent_failure(ledger, args.scheduled_for)
    execution = Execution(ledger, args.scheduled_for)
    if recovery: execution.key += '/recovery-unsent-v1'

    directory = PATHS.reports/'executions'/execution.key.removeprefix('executions/')
    directory.mkdir(parents=True, exist_ok=True)
    def health():
        value = execution.health(clock(), config['publication_deadline_seconds'])
        blob = canonical(value)
        (directory/'health.json').write_bytes(blob)
        if not args.health:
            ledger.archive(f'{execution.key}/health/{digest(blob)}.json', blob)
        if os.environ.get("HOOPSEDGE_LEDGER") == "supabase":
            from hoopsedge.data.publisher_store import PublisherClient
            PublisherClient().call("report", kind="publisher", sport="nba", report=value)
        print(json.dumps(value))
        return value
    if args.health: return health()
    owner = f"{os.environ.get('GITHUB_RUN_ID', platform.node())}-{os.environ.get('GITHUB_RUN_ATTEMPT', '1')}-{uuid4().hex}"
    dispatched_at = args.dispatched_at or started
    if args.origin == 'github-schedule' and not args.dispatched_at:
        response = ledger.client.get(f"https://api.github.com/repos/{args.repo}/actions/runs/{os.environ['GITHUB_RUN_ID']}")
        response.raise_for_status()
        run_metadata = response.json()
        if run_metadata.get('event') != 'schedule': raise ValueError('Scheduled event metadata required')
        dispatched_at = run_metadata['created_at']
    if timestamp(dispatched_at) > timestamp(started): raise ValueError('Dispatch timestamp is in the future')
    if not execution.claim(owner, dispatched_at, started):
        return health()
    execution.event(owner, 'source_verified', started, code_commit=code_commit)
    date = identity['slate']
    previous_environment = {key: os.environ.get(key) for key in ("HOOPSEDGE_REPORTS", "GITHUB_RUN_ID", "GITHUB_REPOSITORY", "GITHUB_SHA", "HOOPSEDGE_EXECUTION_SLOT", "HOOPSEDGE_EXECUTION_RECOVERY")}
    previous_reports = PATHS.reports
    isolated = directory / 'artifacts'
    isolated.mkdir(exist_ok=False)  # never reuse a previous attempt's model files
    weights = previous_reports / 'blend_weights.json'
    if weights.exists(): shutil.copyfile(weights, isolated / 'blend_weights.json')
    os.environ['HOOPSEDGE_REPORTS'] = str(isolated.resolve())
    os.environ['GITHUB_SHA'] = code_commit
    os.environ['HOOPSEDGE_EXECUTION_SLOT'] = identity['scheduled_for']
    if recovery: os.environ['HOOPSEDGE_EXECUTION_RECOVERY'] = RECOVERY
    else: os.environ.pop('HOOPSEDGE_EXECUTION_RECOVERY', None)
    # Archive filenames remain unique on a native host too; never impersonate OIDC.
    if args.origin == 'host':
        os.environ['GITHUB_RUN_ID'] = owner
        os.environ['GITHUB_REPOSITORY'] = args.repo
    else:
        os.environ.setdefault('GITHUB_RUN_ID', owner)
        os.environ.setdefault('GITHUB_REPOSITORY', args.repo)
    command = command or (lambda argv: subprocess.run(argv, cwd=PATHS.root, check=True))
    def step(name, argv):
        execution.event(owner, name+'_started', clock())  # retained across ambiguous process failure
        command(argv)
        execution.event(owner, name+'_completed', clock())
    py = sys.executable
    cli = [py, '-m', 'hoopsedge.cli']
    try:
        step('update', cli+['update'])
        step('settlement', cli+['settle-remote', '--before', date])
        if os.environ.get('HOOPSEDGE_LEDGER') == 'supabase':
            try:
                step('cross_sport_capture', [py, 'scripts/publish_cross_sport.py', '--scheduled-for', identity['scheduled_for']])
            except Exception as error:
                # These sports own independent immutable claims and the same
                # durable quota. Their outage must not suppress NBA analysis;
                # the NBA client still enforces every shared budget halt/cap.
                execution.event(owner, 'cross_sport_capture_failed', clock(),
                    error_type=type(error).__name__, disposition='isolated; no automatic paid retry')
        if timestamp(clock()) >= timestamp(execution.health(clock())['deadline_at']):
            execution.event(owner, 'missed_deadline', clock(), reason='Service deadline missed; per-game cutoff remains authoritative')
        step('prediction', cli+['slate', '--date', date, '--no-log'])
        root = PATHS.reports/'slates'/date
        if (root/'slate.json').exists():
            meta = json.loads((root/'slate.json').read_text())
            execution.event(owner, 'prediction_completed_at', clock(),
                inputs_received_at=meta.get('inputs_received_at'), prediction_completed_at=meta.get('prediction_completed_at'))
            step('verify', [py, 'scripts/verify_slate.py', date])
            step('replay', [py, 'scripts/replay_forward.py', str(root), '--trust-local-model'])
        step('archive', [py, 'scripts/archive_slate.py', date])
        if (root/'slate.json').exists():
            step('forward', [py, 'scripts/forward_paper.py', 'publish', '--date', date])
            from hoopsedge.live.remote import publish
            result = publish(date)
            from hoopsedge.live.remote import check_publication_window, slate_payload
            eligible_games = check_publication_window(slate_payload(date)) if result.get('slate') else []
            compatible = bool(result.get('slate')) and any(meta.get('material_by_game', {}).get(g, {}).get('status') == 'verified_unchanged' and meta['material_by_game'][g].get('valid_until') and timestamp(meta['material_by_game'][g]['valid_until']) > timestamp(clock()) for g in eligible_games)
            execution.event(owner, 'published', clock(), compatible_pregame=compatible, result=result)
        step('evaluation', [py, 'scripts/forward_paper.py', 'evaluate', '--date', date])
    except Exception as error:
        execution.event(owner, 'failed', clock(), error_type=type(error).__name__, disposition='uncertain; no automatic paid retry')
        raise
    finally:
        try:
            health()
        finally:
            for key, value in previous_environment.items():
                if value is None: os.environ.pop(key, None)
                else: os.environ[key] = value


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--scheduled-for', required=True)
    p.add_argument('--dispatched-at')
    p.add_argument('--origin', choices=['github-schedule', 'host'], default='host')
    p.add_argument('--repo', default='Boat1x/hoopsedge')
    p.add_argument('--health', action='store_true')
    p.add_argument('--recover-unsent', action='store_true', help='Manual only: requires failed execution and proof of no proxy paid attempt')
    a = p.parse_args()
    if a.origin == 'github-schedule' and os.environ.get('GITHUB_EVENT_NAME') != 'schedule':
        p.error('The existing scheduled workflow is the only source of implicit execution authorization')
    run(a)
