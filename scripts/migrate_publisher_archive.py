"""One-time operator migration. Copies immutable evidence; never run by launchd.

Uses the operator's existing GitHub session only for read-only archive retrieval.
Original forward receipts retain their original repository commit timestamps.
"""
import base64
import json
import os
from pathlib import Path
import subprocess
from hoopsedge.data.publisher_store import SupabaseLedger
os.environ['HOOPSEDGE_INGEST_TOKEN']=(Path.home()/'.config/slide/publisher-token').read_text().strip()
repo='Boat1x/hoopsedge';branch='data-odds-snapshots'
tree=json.loads(subprocess.check_output(['gh','api',f'repos/{repo}/git/trees/{branch}?recursive=1']))
if tree.get('truncated'):raise RuntimeError('Incomplete archive tree')
store=SupabaseLedger(repo,branch,0)
paths=[x['path']for x in tree['tree']if x['type']=='blob'and(x['path'].startswith('forward/v1/')or x['path'].startswith('budgets/'))]
for path in paths:
    meta=json.loads(subprocess.check_output(['gh','api',f'repos/{repo}/contents/{path}?ref={branch}']))
    if meta['encoding']!='base64':raise RuntimeError('Archive object requires explicit large-file migration')
    blob=base64.b64decode(meta['content']);prior,_=store.read(path)
    if prior is not None:
        if prior!=blob:raise RuntimeError('Migration content conflict')
        continue
    response=store.write(path,blob);response.raise_for_status()
print(f'Migrated {len(paths)} immutable forward/budget objects. Original receipts preserved.')
