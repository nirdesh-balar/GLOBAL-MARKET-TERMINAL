"""Licensed, complete NSE Indices publications. No public website fallback."""
import asyncio
import csv
import io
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


def reviewed_snapshot(key, row, grant, published, checksum, *, notice=False):
    """Validate maintainer facts after the caller authenticates the publication."""
    check = nifty.require
    fields = {'name', 'source', 'verified', 'effective', 'count', 'members'}
    check(isinstance(row, dict) and set(row) == fields and row['name'] == nifty.NAMES[key],
          'Invalid maintained index.')
    check(isinstance(row['source'], str) and permitted(row['source'], grant.additional_host)
          and (notice or row['source'] == grant.sources[key]), 'Unapproved reference.')
    for field in ('effective', 'verified'):
        check(isinstance(row[field], str) and date.fromisoformat(row[field]).isoformat() == row[field],
              'Missing or invalid review date.')
    check(row['verified'] <= published and (notice or row['effective'] <= published),
          'Invalid review or baseline date.')
    check(isinstance(row['members'], list) and type(row['count']) is int
          and 0 < row['count'] == len(row['members']) <= 1000, 'Incomplete reviewed membership.')
    # Reuse the strict series, symbol, ISIN and duplicate validator. The data
    # source is structured JSON. No file picker or intermediate file is involved.
    text = io.StringIO()
    writer = csv.writer(text)
    writer.writerow(['Symbol', 'Series', 'ISIN Code', 'Company Name'])
    columns = ('symbol', 'series', 'isin', 'company')
    for member in row['members']:
        check(isinstance(member, dict) and set(member) == set(columns)
              and all(isinstance(member[c], str) and member[c].isprintable() for c in columns),
              'Invalid reviewed security.')
        writer.writerow([member[c] for c in columns])
    op = nifty.Operation(action='import', id=key, revision=0, source=grant.label,
                         effective=row['effective'], confirm=True, count=row['count'], content=text.getvalue())
    batch = nifty.parse(op, publication=True)
    batch.update(verified=row['verified'], url=row['source'], published=published,
                 effective_known=True, publication=checksum)
    return batch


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
    reviewed = any(isinstance(row, dict) and 'members' in row for row in rows.values())
    for key, name in nifty.NAMES.items():
        row = rows[key]
        if reviewed:
            check(bundled and isinstance(row, dict), 'Maintainer facts require a pinned bundle.')
            base = {field: value for field, value in row.items() if field != 'next'}
            batch = reviewed_snapshot(key, base, grant, doc['date'], checksum)
            if 'next' in row:
                change = reviewed_snapshot(key, row['next'], grant, doc['date'], checksum, notice=True)
                check(change['effective'] > batch['effective'], 'Unordered reconstitution.')
                if change['effective'] <= today.date().isoformat():
                    batch = change
                else:
                    batch['scheduled'] = change
            batches[key] = batch
            continue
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
        self.pending_bundle = None
        self.sync_lock = asyncio.Lock()
        self.failed = False
        self.last_attempt = 0
        self.bundle_error = False
        if grant and grant.bundle_sha256:
            try:
                batches = bundled(resources, grant)
                state = service.db.get(SYNC, {})
                incoming = batches['nifty-50']
                if state.get('date', '') <= incoming['published']:
                    # Seed a fresh profile immediately. On an existing populated
                    # profile, let the renderer coordinate activation with online
                    # state and queued workspace edits. An already installed
                    # resource uses its persisted, dated changes on reconnect.
                    populated = any(row['id'] in nifty.NAMES and row['items']
                                    for row in service.db.get('workspace', {}).get('watchlists', []))
                    if 'verified' in incoming and populated:
                        if (state.get('checksum') != incoming['publication'] and
                                not (state.get('date') == incoming['published'] and state.get('last'))):
                            self.pending_bundle = batches
                    else:
                        self.install(batches)
            except (ValueError, TypeError, KeyError, OSError, HTTPException, RecursionError):
                self.bundle_error = True

    def install(self, batches):
        revision = self.service.db.get('workspace', {}).get('watchlist_revision', 0)
        return nifty.operate(self.service, nifty.Operation(action='background', revision=revision),
                             publication=batches, offline=True)

    def enabled(self):
        return bool(self.grant and self.grant.valid() and self.grant.feed)

    def status(self, outcome=None):
        persisted = self.service.db.get(SYNC, {})
        enabled = self.enabled()
        hours = self.grant.hours if enabled else 24
        # A restart must not postpone an already scheduled subscription check.
        remaining = persisted.get('checked', 0) + hours*3600 - datetime.now(nifty.IST).timestamp()
        return dict(enabled=enabled, hours=hours, outcome=outcome,
                    next_check_ms=round(min(remaining, hours*3600)*1000) if enabled and remaining > 0 else None,
                    last=persisted.get('last'), date=persisted.get('date'),
                    failed=self.failed, bundle_error=self.bundle_error)

    async def fetch(self, manual=False):
        if not self.enabled():
            return self.status('disabled')
        if os.environ.get('IMT_OFFLINE') == '1':
            return self.status('offline')
        if self.pending is not None or self.pending_bundle is not None:
            return self.status('pending')
        now = datetime.now(nifty.IST).timestamp()
        saved = self.service.db.get(SYNC, {})
        workspace = self.service.db.get('workspace', {})
        cache = self.service.db.get(nifty.CACHE, {})
        if self.service.db.get(nifty.BACKUP, {}).get('state') == 'restored':
            return self.status('paused')
        ids = {r['id'] for r in workspace.get('watchlists', [])}
        if workspace and not nifty.replacement_ids(workspace) and not any(
                cache.get(k, {}).get('auto', True) for k in ids.intersection(nifty.NAMES)):
            return self.status('paused')
        if not manual and not self.failed and now-saved.get('checked', 0) < self.grant.hours*3600:
            return self.status('current')
        if now-self.last_attempt < 60:
            return self.status('cooldown')
        self.last_attempt = now
        try:
            self.pending = await download(self.grant)
            self.failed = False
        except (httpx.HTTPError, TimeoutError, ValueError, TypeError, KeyError, OSError, HTTPException, RecursionError):
            self.failed = True
        return self.status('failed' if self.failed else 'pending')


def planned_changes(batch):
    """Describe a reviewed notice by stable ISIN before shipping it."""
    following = batch.get('scheduled')
    if not following:
        return None
    before, after = batch['symbols'], following['symbols']
    return dict(effective=following['effective'], verified=following['verified'],
                reference=following['url'],
                added={i:after[i] for i in sorted(after.keys()-before.keys())},
                removed={i:before[i] for i in sorted(before.keys()-after.keys())},
                renamed={i:[before[i],after[i]] for i in sorted(before.keys() & after.keys())
                         if before[i] != after[i]})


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
                   verified=b.get('verified'), effective=b['effective'], planned=planned_changes(b),
                   source=b['url']) for k,b in batches.items()}


if __name__ == '__main__':
    import sys
    folder = Path(sys.argv[1]) if len(sys.argv) == 2 else Path(__file__).resolve().parents[1]/'resources'
    print(json.dumps(verify_resources(folder), indent=2))
