"""Scoped Supabase publisher transport; no repository or database key on the host."""
from __future__ import annotations
import base64
import hashlib
import os
import httpx
from .credit_ledger import GitHubLedger

URL = 'https://lzjcijgbukodogmlszrc.supabase.co/functions/v1/publisher'


class PublisherClient:
    def __init__(self):
        token = os.environ.get('HOOPSEDGE_INGEST_TOKEN', '')
        if not token: raise RuntimeError('Scoped publisher token required')
        self.client = httpx.Client(timeout=60, headers={'x-hoopsedge-token': token})
        self.url = os.environ.get('HOOPSEDGE_PUBLISHER_URL', URL)

    def request(self, action, **payload):
        return self.client.post(self.url, json={'action': action, **payload})

    def call(self, action, **payload):
        r = self.request(action, **payload)
        if r.status_code >= 400: raise RuntimeError(f'Publisher {action} failed ({r.status_code})')
        return r.json()


class SupabaseLedger(GitHubLedger):
    """CAS budget updates and create-only evidence, sharing the original interface."""
    def __init__(self, repo, branch, budget, *, scope='pilot', daily_cap=None):
        import re
        if not re.fullmatch(r'[a-z0-9-]{1,64}', scope): raise ValueError('Invalid scope')
        self.transport = PublisherClient()
        self.budget, self.daily_cap = budget, daily_cap
        self.budget_path = f'budgets/{scope}.json'
        self.raw_prefix = 'raw' if scope == 'pilot' else f'raw/{scope}'

    def read(self, path):
        data = self.transport.call('read', path=path)['data']
        return (base64.b64decode(data['content'], validate=True), data['revision']) if data else (None, None)

    def write(self, path, data, sha=None):
        r = self.transport.request('write', path=path, content=base64.b64encode(data).decode(), revision=sha)
        if r.status_code == 200:
            value = r.json()['data']
            return httpx.Response(201 if sha is None else 200, json={'commit': {'committer': {'date': value['created_at']}}}, request=r.request)
        return r

    def paths(self, prefix):
        return {x['path']: x['sha'] for x in self.transport.call('list', path=prefix+'/')['data']}

    def created_at(self, path):
        data = self.transport.call('read', path=path)['data']
        if not data: raise RuntimeError('Missing immutable record')
        return data['created_at']

    def archive_bundle(self, blob):
        sha = hashlib.sha256(blob).hexdigest()
        result = self.transport.call('archive_upload', name=sha+'.tar.gz')
        # Upload directly to private Storage, outside the function body limit.
        try:
            response = httpx.put(result['signedUrl'], content=blob, headers={'content-type': 'application/gzip'}, timeout=180)
        except httpx.HTTPError:
            raise RuntimeError('Private archive upload transport failed') from None
        if response.status_code >= 400:
            raise RuntimeError(f'Private archive upload failed ({response.status_code})')
        return {'url': f'supabase://ledger/{result["path"]}', 'sha256': sha, 'bytes': len(blob)}


def durable_ledger(*args, **kwargs):
    from . import credit_ledger
    cls = SupabaseLedger if os.environ.get('HOOPSEDGE_LEDGER') == 'supabase' else credit_ledger.GitHubLedger
    return cls(*args, **kwargs)
