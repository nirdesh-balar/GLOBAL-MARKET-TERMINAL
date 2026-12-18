"""Deterministic fictional NSE identities, only for isolated acceptance profiles."""
from app.instruments import install_files
from synthetic_directory import fixture_csv


def install(db):
    data = 'SYMBOL,NAME OF COMPANY,SERIES,ISIN NUMBER\n' + ''.join(
        f'LAB{i:04},Example {i},EQ,INLAB{i:07}\n' for i in range(1001))
    sme = ''.join(f'TESTSME{i:03},Private Test {i},SM,INDSM{i:07}\n' for i in range(100))
    def with_rows(board, extra):
        original = fixture_csv(board).decode().strip().splitlines()
        return ('\n'.join(original) + '\n' + extra).encode()
    install_files(db, {'MAINBOARD': with_rows('MAINBOARD', data.split('\n', 1)[1]),
                       'SME': with_rows('SME', sme)})
    db.put('catalogue', {**db.get('catalogue'), 'source': 'Fictional test directory'})


def reviewed_fixture():
    """Fictional, digest-pinned test resource. Never staged in application resources."""
    import hashlib
    import json
    from datetime import date, datetime, timedelta
    from app import nifty, nifty_delivery
    tomorrow = (datetime.now(nifty.IST).date()+timedelta(days=1)).isoformat()

    def snapshot(key, ids, effective):
        return dict(name=nifty.NAMES[key], count=len(ids), effective=effective,
                    source='https://fixture.invalid/'+key, verified='2025-01-02',
                    members=[dict(symbol=f'LAB{i:04}', series='EQ', isin=f'INLAB{i:07}',
                                  company=f'Example {i}') for i in ids])

    rows = {key:snapshot(key, range(nifty.FIXED.get(key, 80 if key=='nifty-media' else 10)),
                         '2025-01-01') for key in nifty.NAMES}
    rows['nifty-media']['next'] = snapshot('nifty-media', [*range(79), 80, 81], tomorrow)
    raw = json.dumps(dict(version=1, date='2025-01-02', indices=rows)).encode()
    grant = nifty_delivery.Grant('fictional-test-only', date.max,
        {k:r['source'] for k,r in rows.items()}, hashlib.sha256(raw).hexdigest(),
        additional_host='fixture.invalid', label='Fictional fixture')
    return raw, grant


def install_reviewed_fixture(app, profile):
    from datetime import datetime, timedelta
    from app import nifty, nifty_delivery
    if not app.state.db.get(nifty.CACHE):
        raw, grant = reviewed_fixture()
        app.state.nifty.install(nifty_delivery.decode(raw, grant, bundled=True))
        import json
        snapshot = json.loads(raw)['indices']['nifty-media']
        # Reorder and add one more fictional constituent after the date change.
        update = snapshot.pop('next')
        update['effective'] = (datetime.now(nifty.IST).date()+timedelta(days=2)).isoformat()
        update['members'].append(snapshot['members'][-1])
        update['count'] += 1
        private_fixture(profile, {'nifty-media':update}, publish=False)

    class ReviewDay(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime.now(tz) + timedelta(days=2 if (profile/'private-review-day').exists()
                                                else int((profile/'next-review-day').exists()))

    # Only this disposable fixture backend advances the membership calendar.
    nifty.datetime = ReviewDay


def private_fixture(profile, rows, sequence=1, *, publish=True):
    import hmac
    import json
    import secrets
    from app.nifty_private import DOMAIN, INBOX, UPDATE
    folder = profile / INBOX
    folder.mkdir(mode=0o700, exist_ok=True)
    key = folder / 'local.key'
    if not key.exists():
        key.write_bytes(secrets.token_bytes(32))
        key.chmod(0o600)
    data = json.dumps(dict(sequence=sequence, reviewed='2025-01-02', indices=rows)).encode()
    staging = folder / 'fixture.next'
    staging.write_bytes(hmac.digest(key.read_bytes(), DOMAIN + data, 'sha256') + data)
    staging.chmod(0o600)
    target = folder / UPDATE
    if publish:
        staging.replace(target)
    return target
