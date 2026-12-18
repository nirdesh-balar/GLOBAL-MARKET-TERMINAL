"""Local maintainer inbox. No URL fetches, executable content or renderer write API."""
from contextlib import contextmanager
from datetime import date
import hashlib
import hmac
import json
import os
import stat
from types import SimpleNamespace
from urllib.parse import urlsplit

from fastapi import HTTPException

from . import nifty, nifty_delivery

RECEIPT = 'nifty.private.v1'
INBOX = 'private-membership'
UPDATE = 'update.v1'
DOMAIN = b'GMT private membership v1\0'


@contextmanager
def inbox(db):
    # The trust anchor is provisioned separately in a private local profile.
    # Other platforms retain normal delivery until an ACL adapter is available.
    if os.name != 'posix':
        yield None
        return
    try:
        fd = os.open(db.path.parent / INBOX, os.O_RDONLY | os.O_NOFOLLOW | os.O_DIRECTORY)
    except FileNotFoundError:
        yield None
        return
    try:
        info = os.fstat(fd)
        if info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise ValueError
        yield fd
    finally:
        os.close(fd)


def generation(db):
    """Cheap change hint for the existing health poll, never used as authorization."""
    try:
        with inbox(db) as fd:
            if fd is None:
                return None
            info = os.stat(UPDATE, dir_fd=fd, follow_symlinks=False)
            return hashlib.sha256(f'{info.st_ino}:{info.st_ctime_ns}'.encode()).hexdigest()
    except (ValueError, OSError):
        return None


def read_private(fd, name, limit):
    child = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
    with os.fdopen(child, 'rb') as stream:
        info = os.fstat(child)
        if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_uid != os.getuid()
                or info.st_mode & 0o077 or not 0 < info.st_size <= limit):
            raise ValueError
        data = stream.read(limit + 1)
        if len(data) != info.st_size:
            raise ValueError
        return data


def receive(db, today):
    try:
        with inbox(db) as fd:
            if fd is None:
                return None
            try:
                file = read_private(fd, UPDATE, nifty_delivery.MAX_BYTES)
            except FileNotFoundError:
                return None
            key = read_private(fd, 'local.key', 32)
        tag, body = file[:32], file[32:]
        if len(key) != 32 or not hmac.compare_digest(tag, hmac.digest(key, DOMAIN + body, 'sha256')):
            raise ValueError
        data = json.loads(body.decode('utf-8'), object_pairs_hook=nifty_delivery.unique)
        if (not isinstance(data, dict) or set(data) != {'sequence', 'reviewed', 'indices'}
                or type(data['sequence']) is not int or not 0 < data['sequence'] < 2**53
                or not isinstance(data['indices'], dict) or not data['indices']
                or not data['indices'].keys() <= nifty.NAMES.keys()):
            raise ValueError
        day = data['reviewed']
        if date.fromisoformat(day).isoformat() != day or day > today:
            raise ValueError
        checksum = hashlib.sha256(body).hexdigest()
        batches = {}
        for k, row in data['indices'].items():
            # A private publication can cover a subset of lists, never a partial list.
            if row['verified'] != day or row['count'] != nifty.FIXED.get(k, row['count']):
                raise ValueError
            source = row['source']
            if not isinstance(source, str) or len(source) > 350:
                raise ValueError
            # References are inert text. This policy cannot enable delivery or a download.
            reference = SimpleNamespace(label='Private maintainer review',
                                        additional_host=urlsplit(source).hostname, sources={k: source})
            batches[k] = nifty_delivery.reviewed_snapshot(k, row, reference, day, checksum,
                                                         notice=row['effective'] > day)
        return dict(sequence=data['sequence'], reviewed=day, checksum=checksum), batches
    except (OSError, ValueError, TypeError, KeyError, RecursionError, HTTPException):
        raise HTTPException(422, 'Private index update rejected. Saved lists retained.') from None


def stage(c, cache, update, registry, today):
    receipt, batches = update
    prior = nifty.read(c, RECEIPT)
    if prior == receipt:
        return
    nifty.require(receipt['sequence'] > prior.get('sequence', 0)
                  and receipt['reviewed'] >= prior.get('reviewed', ''), 'Stale private update.')
    lookup = nifty.directory(c)
    for k, batch in batches.items():
        meta = cache.setdefault(k, {})
        current = meta.get('current')
        pending = meta.get('pending')
        for previous in (current, pending):
            if previous:
                nifty.require(batch['published'] >= previous.get('verified', '')
                              and batch['effective'] >= previous['effective']
                              and (batch['effective'] != previous['effective']
                                   or (batch['symbols'] == previous['symbols']
                                       and batch.get('non_eq') == previous.get('non_eq'))),
                              'Conflicting private membership.')
        # Future symbols may not exist in the trading directory until their effective date.
        if batch['effective'] > today:
            nifty.require(not pending or pending['effective'] == batch['effective'],
                          'Already scheduled a different change.')
            meta['pending'] = batch
        else:
            nifty.resolve(batch, lookup, registry, importing=True)
            meta.pop('pending', None)
            meta['current'] = batch
    nifty.write(c, RECEIPT, receipt)


def journal(c, index_id, meta, stamp):
    applied = meta['applied']
    c.execute('''CREATE TABLE IF NOT EXISTS nifty_membership_journal(
        id INTEGER PRIMARY KEY, index_id TEXT NOT NULL, applied_at TEXT NOT NULL,
        effective TEXT NOT NULL, verified TEXT, reference TEXT, checksum TEXT NOT NULL,
        changes TEXT NOT NULL)''')
    c.execute('INSERT INTO nifty_membership_journal VALUES(NULL,?,?,?,?,?,?,?)',
              (index_id, stamp, applied['effective'], applied.get('verified'),
               applied.get('reference', applied['source']), applied['hash'], json.dumps(meta['changes'])))
