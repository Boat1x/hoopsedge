"""Operator-only refresh. No schedule or public refresh endpoint.

Committed paid budget is disabled. --monitor-only uses existing free sources.
"""
import argparse
import base64
import gzip
import json
from pathlib import Path
import pandas as pd
from hoopsedge.config import PATHS
from hoopsedge.data.credit_ledger import GitHubLedger
from hoopsedge.data.oddsapi import OddsAPI
from hoopsedge.live.forward_store import ForwardStore
from hoopsedge.live.material import collect, collect_shared, checked_monitor
from hoopsedge.live.refresh import checked_budget, refresh_snapshot, publication_payload, capture_refresh, archive_refresh
from hoopsedge.live.records import canonical, verify_record
from hoopsedge.live.remote import Ingest


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--prediction-record', type=Path, required=True)
    p.add_argument('--manifest-sha256', required=True, help='Anchor from the existing immutable runs ledger')
    p.add_argument('--monitor-only', action='store_true', help='Free source verification; no paid-feed client')
    p.add_argument('--publish', action='store_true')
    p.add_argument('--repo', default='Boat1x/hoopsedge')
    p.add_argument('--out', type=Path, required=True, help='New decision directory; retained for audit/recovery')
    args = p.parse_args()
    config = json.loads((PATHS.root / 'config/quote_refresh.json').read_text())
    if not args.monitor_only:
        checked_budget(config)  # BEFORE any network activity, including auth/quota
    else:
        checked_monitor(config, pd.Timestamp.now(tz='UTC'))
    verified = verify_record(args.prediction_record, args.manifest_sha256)
    inputs = json.loads((args.prediction_record / 'run_inputs.json').read_text())
    date = json.loads((args.prediction_record / 'slate.json').read_text())['date']
    ingest = Ingest()  # mandatory operator authentication, including dry capture
    base = ingest.call('refresh_base', slate_date=date, prediction_run_id=verified['prediction_run_id'])
    meta = base['slate']['meta']
    if meta.get('record_manifest', {}).get('sha256') != args.manifest_sha256:
        raise ValueError('Current publication does not reference this prediction manifest')
    parent_archive = meta['source_archive']
    ledger = GitHubLedger(args.repo, 'data-odds-snapshots', config['approved_credits'], scope=config['budget_id'], daily_cap=config['daily_cap'])
    collector = (lambda: collect_shared(inputs, PATHS.processed, config, ledger)) if args.monitor_only else (lambda: collect(inputs, PATHS.processed))
    snapshot = refresh_snapshot(args.prediction_record, collector, config,
                                None if args.monitor_only else OddsAPI(), ledger, monitor_only=args.monitor_only,
                                previous_checks=meta.get('material_by_game', {}))
    payload = publication_payload(base, snapshot, require_record=False)
    manifest = json.loads((args.prediction_record / verified['manifest_path']).read_text())
    payload['slate']['meta']['model_pack_hashes'] = {name.split('/')[-1].split('.')[0]: entry['sha256']
        for name, entry in manifest['artifacts'].items() if name.startswith('sims/') and name.endswith('.bin.gz')}
    capture_refresh(args.prediction_record, args.out, snapshot, payload, parent_archive)
    snapshot = archive_refresh(args.out, snapshot, ledger, args.repo, ForwardStore(args.repo))
    if args.publish:
        # Database rechecks time and expected run under its publication lock.
        at = pd.Timestamp.now(tz='UTC')
        for gid in snapshot['refreshed_games'] + snapshot['monitored_games']:
            check = snapshot['material_by_game'][gid]
            if check['status'] == 'verified_unchanged' and at >= pd.Timestamp(check['valid_until']):
                raise ValueError('Material verification expired during recording; not published')
        payload['slate']['meta'].update(forward_receipt=snapshot['forward_receipt'], refresh_archive=snapshot['archive'])
        candidates = gzip.compress(pd.DataFrame(payload['picks']).to_csv(index=False).encode(), mtime=0)
        ingest.call('slate', payload=payload, candidates_b64=base64.b64encode(candidates).decode())
    (args.out / 'result.json').write_bytes(canonical({'snapshot': snapshot['quote_snapshot_id'], 'forward_receipt': snapshot['forward_receipt'],
        'invalidated': snapshot['estimates_invalidated'], 'published': args.publish, 'reserved': ledger.reserved}))
    print(json.dumps({'snapshot': snapshot['quote_snapshot_id'], 'quotes': len(snapshot['quotes']), 'published': args.publish, 'reserved': ledger.reserved}))


if __name__ == '__main__':
    main()
