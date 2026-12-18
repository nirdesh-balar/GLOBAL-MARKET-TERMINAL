"""Licensed, complete NSE Indices publications. No public website fallback."""
import asyncio
from dataclasses import dataclass
from datetime import date, datetime
from hashlib import sha256
import json
from pathlib import Path
import os
import re
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException

from . import nifty

RESOURCE = 'nifty-membership.v1.json'
SYNC = 'nifty.sync.v1'
MAX_BYTES = 4_000_000


@dataclass(frozen=True)
class Grant:
    # Release-controlled policy. Never populate from preferences, the feed or IPC.
    agreement: str
    until: date
    sources: dict[str, str]
    bundle_sha256: str | None = None  # only when offline redistribution is authorized
    feed: str | None = None  # only when automated retrieval is authorized
    hours: int = 24
    # Extra reviewed HTTPS origin for an independently licensed publication.
    additional_host: str | None = None
    label: str = 'NSE Indices'

    def valid(self):
        return (bool(self.agreement.strip()) and self.until >= datetime.now(nifty.IST).date()
                and 1 <= self.hours <= 168 and set(self.sources) == set(nifty.NAMES)
                and all(permitted(url, self.additional_host) for url in self.sources.values())
                and (self.feed is None or permitted(self.feed, self.additional_host)))


# No distribution or automated acquisition rights are currently on file.
APPROVED: Grant | None = None


def permitted(url, additional_host):
    u = urlsplit(url)
    return (u.scheme == 'https' and u.hostname and u.netloc == u.hostname
            and u.hostname in {'www.niftyindices.com', 'niftyindices.com', additional_host}
            and u.path.startswith('/') and not u.query and not u.fragment
            and not re.search(r'[\s\\]', url))


def unique(pairs):
    data = dict(pairs)
    if len(data) != len(pairs):
        raise ValueError('Duplicate publication key')
    return data


def decode(data, grant, *, bundled=False):
    """Validate the reviewed delivery envelope, before opening a write transaction."""
    check = nifty.require
    check(grant and grant.valid(), 'Constituent authorization unavailable.')
    check(0 < len(data) <= MAX_BYTES, 'Invalid constituent publication size.')
    checksum = sha256(data).hexdigest()
    if bundled:
        check(checksum == grant.bundle_sha256, 'Unapproved offline snapshot.')
    doc = json.loads(data.decode('utf-8'), object_pairs_hook=unique)
    check(isinstance(doc, dict) and set(doc) == {'version','date','indices'} and
          type(doc['version']) is int and doc['version'] == 1, 'Unknown publication format.')
    today = datetime.now(nifty.IST)
    check(date.fromisoformat(doc['date']).isoformat() == doc['date'] <= today.date().isoformat(),
          'Invalid or future publication.')
    rows = doc['indices']
    check(isinstance(rows, dict) and set(rows) == set(nifty.NAMES), 'Incomplete index coverage.')
    batches = {}
    for key, name in nifty.NAMES.items():
        row = rows[key]
        check(isinstance(row, dict) and set(row) == {'name','source','count','effective','sha256','csv'}
              and row['source'] == grant.sources[key] and row['name'] == name,
              'Wrong constituent source or index.')
        effective = doc['date'] if row['effective'] is None else row['effective']
        check(date.fromisoformat(effective) <= today.date(), 'Index is not effective yet.')
        op = nifty.Operation(action='import', id=key, revision=0, source=grant.label,
                             effective=effective, confirm=True, count=row['count'], content=row['csv'])
        # Independently published counts govern the licensed delivery, including
        # exceptional reconstitutions. Manual CSV imports keep their own constraints.
        batch = nifty.parse(op, publication=True)
        check(batch['hash'] == row['sha256'], 'Constituent checksum mismatch.')
        batch.update(url=row['source'], published=doc['date'], effective_known=bool(row['effective']),
                     acquired=today.isoformat(timespec='seconds'), publication=checksum)
        batches[key] = batch
    return batches


def bundled(resources, grant):
    nifty.require(grant and grant.valid() and grant.bundle_sha256, 'No licensed offline dataset.')
    path = resources / RESOURCE
    nifty.require(not path.is_symlink() and path.is_file() and path.stat().st_size <= MAX_BYTES,
                  'Missing or oversized offline dataset.')
    return decode(path.read_bytes(), grant, bundled=True)


async def download(grant, transport=None):
    nifty.require(grant and grant.valid() and grant.feed, 'No authorized synchronization feed.')
    async with asyncio.timeout(15):
        async with httpx.AsyncClient(timeout=5, follow_redirects=False, transport=transport) as client:
            async with client.stream('GET', grant.feed, headers={'Accept':'application/json',
                                                                 'Accept-Encoding':'identity'}) as response:
                nifty.require(response.status_code == 200 and
                              response.headers.get('content-type','').split(';')[0].strip() == 'application/json'
                              and response.headers.get('content-encoding','identity') == 'identity',
                              'Unexpected constituent response.')
                data = bytearray()
                async for chunk in response.aiter_bytes(65536):
                    nifty.require(len(data)+len(chunk) <= MAX_BYTES, 'Oversized constituent response.')
                    data.extend(chunk)
    return decode(bytes(data), grant)


class Delivery:
    """One download at a time, independent of workspace writes and quote requests."""
    def __init__(self, service, resources, grant):
        self.service, self.grant = service, grant
        self.pending = None
        self.busy = False
        self.failed = False
        self.last_attempt = 0
        self.bundle_error = False
        if grant and grant.bundle_sha256:
            try:
                batches = bundled(resources, grant)
                last = service.db.get(SYNC, {}).get('date', '')
                if not last or last <= batches['nifty-50']['published']:
                    self.install(batches)
            except (ValueError, TypeError, KeyError, OSError, HTTPException, RecursionError):
                self.bundle_error = True

    def install(self, batches):
        revision = self.service.db.get('workspace', {}).get('watchlist_revision', 0)
        return nifty.operate(self.service, nifty.Operation(action='background', revision=revision),
                             publication=batches, offline=True)

    def enabled(self):
        return bool(self.grant and self.grant.valid() and self.grant.feed)

    def status(self):
        persisted = self.service.db.get(SYNC, {})
        return dict(enabled=self.enabled(), hours=self.grant.hours if self.enabled() else 24,
                    last=persisted.get('last'), date=persisted.get('date'),
                    failed=self.failed, bundle_error=self.bundle_error)

    async def fetch(self, manual=False):
        if not self.enabled() or os.environ.get('IMT_OFFLINE') == '1' or self.busy or self.pending is not None:
            return self.status()
        now = datetime.now(nifty.IST).timestamp()
        saved = self.service.db.get(SYNC, {})
        workspace = self.service.db.get('workspace', {})
        cache = self.service.db.get(nifty.CACHE, {})
        if self.service.db.get(nifty.BACKUP, {}).get('state') == 'restored':
            return self.status()
        ids = {r['id'] for r in workspace.get('watchlists', [])}
        if workspace and not nifty.replacement_ids(workspace) and not any(
                cache.get(k, {}).get('auto', True) for k in ids.intersection(nifty.NAMES)):
            return self.status()
        if now-self.last_attempt < 60 or (not manual and
                now-saved.get('checked', 0) < self.grant.hours*3600):
            return self.status()
        self.last_attempt, self.busy = now, True
        try:
            self.pending = await download(self.grant)
            self.failed = False
        except (httpx.HTTPError, TimeoutError, ValueError, TypeError, KeyError, OSError, HTTPException, RecursionError):
            self.failed = True
        finally:
            self.busy = False
        return self.status()


def verify_resources(resources: Path):
    """Offline release gate. Validate all rows against the exact staged directory."""
    from tempfile import TemporaryDirectory
    from .database import Database
    from .instruments import bootstrap
    from .registry import InstrumentRegistry
    batches = bundled(resources, APPROVED)
    with TemporaryDirectory() as tmp:
        db = Database(Path(tmp)/'directory.sqlite3')
        bootstrap(db, resources)
        registry = InstrumentRegistry(db, resources)
        with db.connect() as c:
            lookup = nifty.directory(c)
            for batch in batches.values():
                nifty.resolve(batch, lookup, registry, importing=True)
    return {k:dict(count=b['count'], date=b['published'], sha256=b['hash'],
                   source=b['url']) for k,b in batches.items()}


if __name__ == '__main__':
    import sys
    folder = Path(sys.argv[1]) if len(sys.argv) == 2 else Path(__file__).resolve().parents[1]/'resources'
    print(json.dumps(verify_resources(folder), indent=2))
