from concurrent.futures import ThreadPoolExecutor
import json
from datetime import datetime, timedelta
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.main import create_app, restore_workspace
from app.nifty import BACKUP, CACHE, IST, NAMES
from fixtures import FixtureProvider, legacy_watchlists
from nifty_fixture import install

TOKEN = 'nifty-fixture-' + 'x'*40
PATH = '/api/watchlists/nifty'


def csv_data(indices):
    return 'Company Name,Industry,Symbol,Series,ISIN Code\n' + ''.join(
        f'Test {i},Test,LAB{i:04},EQ,INLAB{i:07}\n' for i in indices)


@pytest.fixture
def lab(tmp_path):
    app=create_app(tmp_path,TOKEN,FixtureProvider(count=100))
    db=app.state.db
    install(db)
    with TestClient(app,headers={'Authorization':'Bearer '+TOKEN}) as client:
        def get():
            return client.get('/workspace').json()
        def send(action, status=200, **values):
            values.setdefault('revision',db.get('workspace',{}).get('watchlist_revision',0))
            response=client.post(PATH,json=dict(action=action,**values))
            assert response.status_code==status, response.text[:200]
            return response.json()
        def supply(index='nifty-50', n=50, **values):
            args=dict(id=index,source='Local fixture',effective='2025-01-01',count=n,confirm=True,content=csv_data(range(n)))
            return send('import',**{**args,**values})
        def mutate(action,**kw):
            response=client.post('/api/watchlists/mutate',json=dict(action=action,revision=get()['watchlist_revision'],**kw))
            assert response.status_code==200,response.text[:150]
            return response.json()
        yield SimpleNamespace(**locals())


def test_verified_rr_and_be_roundtrip_and_atomic_rejection(lab, tmp_path):
    from app.instruments import parse_directory
    from app.nifty import Operation, parse, directory, resolve
    from app.market_router import MarketDataRouter

    rows = [
        ('BAGMANE', 'RR', 'INE2OVN25015', 'BAGMANE-RR.NS'),
        ('BIRET', 'RR', 'INE0FDU25010', 'BIRET-RR.NS'),
        ('EMBASSY', 'RR', 'INE041025011', 'EMBASSY-RR.NS'),
        ('STLTECH', 'BE', 'INE089C01029', 'STLTECH.NS'),
        ('MOTHERSON', 'EQ', 'INE775A01035', 'MOTHERSON.NS'),
        ('MSUMI', 'EQ', 'INE0FS801015', 'MSUMI.NS'),
    ]
    # Isolated test list, not an assertion of index membership.
    data = 'Symbol,Series,ISIN Code,Yahoo Symbol\n' + ''.join(','.join(r)+'\n' for r in rows)
    raw = 'SYMBOL,SERIES,ISIN NUMBER,NAME OF COMPANY\n' + ''.join(
        f'{s},{series},{isin},Test {s}\n' for s,series,isin,_ in rows[3:])
    with lab.db.connect() as c:
        for i, row in enumerate(parse_directory(raw.encode(), 'MAINBOARD')):
            c.execute('DELETE FROM securities WHERE base_symbol=?', (f'LAB{i:04}',))
            c.execute('INSERT INTO securities VALUES(:token,:symbol,:base_symbol,:name,:company_name,'
                      ':isin,:series,:board,:yahoo_symbol)', row)
    def supply(content, status=200):
        return lab.supply('nifty-it', len(rows), content=content, status=status)
    supply(data)
    before = lab.get()
    assert lab.client.put('/workspace', json=before).status_code == 200
    restarted = create_app(tmp_path, TOKEN, FixtureProvider(count=100))
    reg = restarted.state.registry
    saved = restore_workspace(restarted.state.db, reg)
    items = next(w['items'] for w in saved['watchlists'] if w['id']=='nifty-it')
    selection = restarted.state.screener.selection(SimpleNamespace(mode='watchlist', watchlist='nifty-it'))
    assert len(items) == len(selection) == len(rows)
    for (symbol, series, isin, ticker), item, security in zip(rows, items, selection):
        assert item['canonical_id'] == f'yahoo:{ticker}:NSE:equity'
        assert item['instrument_id'] == f'equity:{isin}:{series}'
        assert (security['base_symbol'], security['isin'], security['series']) == (symbol, isin, series)
        assert security['native_id'] == ticker and MarketDataRouter.validate(security) == 'yahoo'
        assert security['board'] == ('REIT' if series=='RR' else 'MAINBOARD')
        for key in ('token','instrument_id','canonical_id','symbol'):
            assert reg.resolve(item[key])['canonical_id'] == item['canonical_id']
    publication = 'Company Name,' + data.splitlines(True)[0] + ''.join(
        'Test issuer,' + line for line in data.splitlines(True)[1:])
    batch = parse(Operation(action='import', id='nifty-it', source='Test publication', revision=before['watchlist_revision'],
                            effective='2026-12-16', count=len(rows), content=publication, confirm=True),
                  publication=True)
    with lab.db.connect() as c:
        assert list(resolve(batch, directory(c), reg, importing=True).values()) == items
    snapshot = lab.db.get(CACHE)
    assert 'non_eq' not in str(lab.send('preview')['indices'])
    for old,new in [('BIRET-RR.NS','BIRET.NS'), ('BIRET,RR','BIRET,RT'),
                    ('EMBASSY,RR','EMBASSY,EQ'), ('INE2OVN25015','INE2OVN25016'),
                    ('STLTECH,BE','STLTECH,EQ'), ('MSUMI,EQ','MSUMI,BE'),
                    ('MOTHERSON,EQ','MSUMI,EQ')]:
        assert old in data
        supply(data.replace(old,new), 422)
    assert lab.db.get(CACHE) == snapshot
    assert lab.get()['watchlists'] == saved['watchlists']
    with lab.db.connect() as c:
        c.execute("UPDATE securities SET base_symbol='BAGMANE' WHERE base_symbol='LAB0010'")
    assert reg.resolve(items[0]['canonical_id']) is None
    supply(data, 422)
    assert lab.db.get(CACHE) == snapshot


def test_fresh_order_and_full_500_restart(lab,tmp_path):
    w=lab.get()
    names=['Nifty 50','Nifty 500','Nifty Auto','Nifty IT','Nifty Bank','Nifty Metal','Nifty Infrastructure',
           'Nifty FMCG','Nifty Pharma','Nifty Next 50','Nifty Private Bank','Nifty Midcap 50','Nifty Realty','Nifty Healthcare','Nifty Media']
    assert [r['name'] for r in w['watchlists']]==names and w['active_watchlist']=='nifty-50'
    assert not any(r['items'] for r in w['watchlists'])
    lab.supply()
    lab.supply('nifty-500',500)
    saved=lab.get()
    assert lab.client.put('/workspace',json=saved).status_code==200
    restarted=create_app(tmp_path,TOKEN,FixtureProvider(count=100))
    restored=restore_workspace(restarted.state.db,restarted.state.registry)
    items=restored['watchlists'][1]['items']
    assert items==saved['watchlists'][1]['items'] and len(set(r['canonical_id'] for r in items))==500
    assert restored['watchlists'][0]['items']==items[:50]
    assert lab.app.state.screener.selection(SimpleNamespace(mode='watchlist',watchlist='nifty-500'))[-1]['base_symbol']=='LAB0499'


@pytest.mark.parametrize('bad',[
    dict(content=''),dict(content=csv_data(range(49))),dict(content=csv_data([0]*50)),
    dict(content=csv_data(range(50)).replace('LAB0000,EQ','LAB0001,EQ')),
    dict(content=csv_data(range(50)).replace(',EQ,',',SM,')),dict(effective='2024-01-01'),
    dict(content=csv_data(range(1,51))),dict(count=49),dict(confirm=False),dict(source='https://invalid'),
    dict(content=csv_data(range(50)).replace('INLAB0000000','INLAB9999999')),
    dict(content='symbol,isin,isin,series\n'),dict(content=csv_data(range(51)))])
def test_reject_preserves_previous_snapshot(lab,bad):
    lab.supply()
    saved=lab.db.get('workspace'),lab.db.get(CACHE)
    lab.supply(status=422,**bad)
    assert saved==(lab.db.get('workspace'),lab.db.get(CACHE))


def test_disabled_scheduled_membership_manual_and_automatic_update(lab,monkeypatch):
    import app.nifty as nifty
    lab.supply()
    lab.mutate('rename',id='nifty-50',name='My index')
    lab.send('auto',id='nifty-50',enabled=False)
    later=datetime.now(IST)+timedelta(days=2)
    lab.supply(content=csv_data(range(1,51)),effective=later.date().isoformat())
    assert lab.get()['watchlists'][0]['items'][0]['symbol']=='LAB0000-EQ'
    monkeypatch.setattr(nifty,'datetime',SimpleNamespace(now=lambda tz:later))
    assert lab.send('background')['watchlists'][0]['items'][0]['symbol']=='LAB0000-EQ'
    changed=lab.send('refresh',id='nifty-50')
    assert changed['indices'][0]['changes']==dict(added=['LAB0050-EQ'],removed=['LAB0000-EQ'],renamed=[])
    lab.send('auto',id='nifty-50',enabled=True)
    with lab.db.connect() as c:
        c.execute("UPDATE securities SET symbol='NEW-EQ',base_symbol='NEW',yahoo_symbol='NEW.NS',name='New Co' WHERE base_symbol='LAB0001'")
    changed=lab.send('background')
    assert changed['watchlists'][0]['name']=='My index'
    assert changed['indices'][0]['changes']['renamed']==[dict(before='LAB0001-EQ',after='NEW-EQ',name='New Co')]
    assert changed['watchlists'][0]['items'][0]['canonical_id']=='yahoo:NEW.NS:NSE:equity'


def test_duplicate_custom_delete_and_restore(lab):
    lab.supply()
    dupe=lab.mutate('duplicate',id='nifty-50',name='Independent')['watchlists'][-1]
    lab.mutate('delete',id='nifty-50',confirm=True)
    lab.send('background')
    assert not any(r['id']=='nifty-50' for r in lab.get()['watchlists'])
    lab.supply(effective='2025-01-02',content=csv_data(range(1,51)))
    assert not any(r['id']=='nifty-50' for r in lab.get()['watchlists'])
    state=lab.send('preview')
    restored=lab.send('restore',confirm=True,fingerprint=state['migration']['fingerprint'])
    assert restored['watchlists'][-1]==dupe
    assert restored['watchlists'][0]['items']!=dupe['items']


def test_concurrent_revision_and_atomic_membership(lab):
    lab.supply()
    before=lab.get()
    def update(i):
        return lab.client.post(PATH,json=dict(action='import',id='nifty-50',source='Local',confirm=True,
            effective='2025-02-02',count=50,revision=before['watchlist_revision'],content=csv_data(range(i,i+50)))).status_code
    with ThreadPoolExecutor(2) as pool:
        assert sorted(pool.map(update,[1,2]))==[200,409]
    assert lab.client.put('/workspace',json=before).status_code==409
    changed=lab.get()
    changed['watchlists'][0]['items'].pop()
    assert lab.client.put('/workspace',json=changed).status_code==422
    assert len(lab.get()['watchlists'][0]['items'])==50


def test_legacy_backup_replacement_and_rollback(lab):
    legacy_watchlists(lab.app)
    lab.mutate('create',name='My picks')
    initial=lab.get()
    def apply(action,status=200,**kw):
        preview=lab.send('preview')['migration']
        return lab.send(action,status=status,fingerprint=preview['fingerprint'],**kw)
    apply('migrate',422,confirm=True)
    assert lab.db.get(BACKUP) is None
    for k in NAMES:
        lab.supply(k,{'nifty-500':500,'nifty-next-50':50,'nifty-50':50,'nifty-midcap-50':50}.get(k,7))
    apply('migrate',409,confirm=False)
    original=lab.db.get('workspace')
    apply('migrate',confirm=True)
    saved=lab.get()
    assert len(saved['watchlists'])==16 and saved['watchlists'][-1]==initial['watchlists'][-1]
    assert saved['panes']==initial['panes'] and json.loads(lab.db.get(BACKUP)['export'])['watchlists']==original['watchlists']
    verified = lab.db.get(BACKUP)
    lab.db.put(BACKUP,{**verified,'export':'{}'})
    apply('rollback',422,confirm=True)
    assert lab.get()==saved
    lab.db.put(BACKUP,verified)
    lab.mutate('create',name='Created later')
    changed=lab.get()
    changed['layout']=4
    assert lab.client.put('/workspace',json=changed).status_code==200
    apply('rollback',confirm=True)
    rolled=lab.get()
    assert rolled['layout']==4 and rolled['watchlists'][:-1]==initial['watchlists']
    assert rolled['watchlists'][-1]['name']=='Created later'
    apply('migrate',409,confirm=True)


def test_thousand_reorder_and_duplicate(lab):
    lab.supply('nifty-auto',1000)
    result=lab.mutate('duplicate',id='nifty-auto',name='Large custom')
    items=result['watchlists'][-1]['items']
    assert len(items)==1000
    keys=[r['canonical_id'] for r in reversed(items)]
    lab.mutate('reorder',id=result['active_watchlist'],order=keys,manual_order=True)
    assert [r['canonical_id'] for r in lab.get()['watchlists'][-1]['items']]==keys


def test_restore_placeholder_requires_explicit_action(lab):
    lab.mutate('delete',id='nifty-bank',confirm=True)
    lab.send('background')
    assert len(lab.get()['watchlists']) == 14
    token = lab.send('preview')['migration']['fingerprint']
    lab.send('restore',status=409,fingerprint=token)
    lab.send('restore',confirm=True,fingerprint=token)
    assert lab.get()['watchlists'][4]['id'] == 'nifty-bank'
    lab.send('auto',id='nifty-bank',enabled=True)
    lab.send('refresh',status=422,id='nifty-bank')


def test_reduced_publication_requires_second_confirmation(lab):
    lab.supply('nifty-auto',12)
    update = dict(index='nifty-auto',n=9,effective='2025-02-01')
    lab.supply(**update,status=422)
    assert len(lab.get()['watchlists'][2]['items']) == 12
    lab.supply(**update,confirm_reduction=True)
    assert len(lab.get()['watchlists'][2]['items']) == 9


def test_offline_cache_and_recovery_after_invalid_directory(lab):
    lab.supply()
    saved=lab.db.get('workspace'),lab.db.get(CACHE)
    original=lab.db.get('catalogue')
    lab.db.put('catalogue',{**original,'urls':{}})
    lab.send('background',status=422)
    assert len(lab.get()['watchlists'][0]['items'])==50
    lab.db.put('catalogue',original)
    with lab.db.connect() as c:
        c.execute("UPDATE securities SET yahoo_symbol='WRONG.NS' WHERE base_symbol='LAB0003'")
    lab.send('background',status=422)
    assert (lab.db.get('workspace'),lab.db.get(CACHE))==saved
    install(lab.db)
    assert lab.send('background')['watchlists']==saved[0]['watchlists']


def test_custom_csv_thousand_hide_groups_and_restart(lab):
    from test_watchlists import commit
    data='symbol,exchange\n'+''.join(f'LAB{i:04},NSE\n' for i in range(1000))
    result=commit(lab.client,data)
    assert result.status_code==200 and result.json()['summary']['imported']==1000
    state=lab.get()
    active=state['active_watchlist']
    state['hidden_symbols'][active]=[r['canonical_id'] for r in state['watchlists'][-1]['items']]
    state['sidebar']['groups'][active]=['stocks']
    assert lab.client.put('/workspace',json=state).status_code==200
    lab.supply()
    final=lab.get()
    assert final['hidden_symbols'][active]==state['hidden_symbols'][active]
    assert final['sidebar']['groups'][active]==['stocks']
    assert final['watchlists'][-1]==state['watchlists'][-1]


def test_newer_effective_date_wins_after_resume(lab,monkeypatch):
    import app.nifty as nifty
    later=datetime.now(IST)+timedelta(days=3)
    lab.supply()
    lab.supply(content=csv_data(range(1,51)),effective=(later-timedelta(days=1)).date().isoformat())
    monkeypatch.setattr(nifty,'datetime',SimpleNamespace(now=lambda tz:later))
    lab.supply(content=csv_data(range(2,52)),effective=later.date().isoformat())
    result=lab.send('background')
    assert not result['indices'][0]['pending']
    assert result['watchlists'][0]['items'][0]['symbol']=='LAB0002-EQ'



def test_owner_profile_copy_replaces_numbered_lists_once_and_rolls_back(lab,tmp_path):
    import sqlite3
    from app.nifty import FIXED
    legacy_watchlists(lab.app)
    for i in range(1,6):
        lab.mutate('create',name=f'Nifty {i}')
    for key in NAMES:
        lab.supply(key,FIXED.get(key,7))
    original=lab.get()
    assert len(original['watchlists'])==15
    sample=next(r for r in original['watchlists'] if r['id']=='stocks')['items'][0]
    last=original['watchlists'][-1]
    last['items']=[sample]
    original['sidebar']['groups'][last['id']]=['stocks']
    original['hidden_symbols'][last['id']]=[sample['canonical_id']]
    original['active_watchlist']=last['id']
    lab.db.put('workspace',original)
    lab.db.set_flag(sample['canonical_id'],'orange',sample['symbol'],sample['name'],sample['exchange'],'yahoo',sample['kind'])
    flags=lab.db.get_flags()
    copy=tmp_path/'replacement'
    copy.mkdir()
    with lab.db.connect() as source, sqlite3.connect(copy/lab.db.path.name) as target:
        source.backup(target)
    app=create_app(copy,TOKEN,FixtureProvider(count=100))
    with TestClient(app,headers={'Authorization':'Bearer '+TOKEN}) as client:
        def get():
            return client.get('/workspace').json()
        def op(action,status=200,**values):
            response=client.post(PATH,json=dict(action=action,revision=get()['watchlist_revision'],**values))
            assert response.status_code==status, response.text[:150]
            return response.json()
        before=get()
        assert op('preview')['migration']['retain']==5
        review=op('preview',include_numbered=True)['migration']
        assert [r['name'] for r in review['replace']]==[r['name'] for r in before['watchlists']]
        assert review['retain']==0
        op('migrate',confirm=True,include_numbered=True,fingerprint=review['fingerprint'])
        after=get()
        assert [(r['id'],r['name']) for r in after['watchlists']]==list(NAMES.items())
        assert after['active_watchlist']=='nifty-50' and len(after['watchlists'][1]['items'])==500
        assert app.state.db.get_flags()==flags
        assert all(after[k]==before[k] for k in before if k not in
                   {'watchlists','watchlist','active_watchlist','hidden_symbols','sidebar','watchlist_revision'})
        assert {**after['sidebar'],'groups':before['sidebar']['groups']}==before['sidebar']
        saved=app.state.db.get(BACKUP)
        assert json.loads(saved['export'])['watchlists']==before['watchlists']
        assert json.loads(saved['workspace'])==original
        assert restore_workspace(app.state.db,app.state.registry)['watchlists']==after['watchlists']
        op('migrate',409,confirm=True,fingerprint=op('preview')['migration']['fingerprint'])
        op('rollback',confirm=True,fingerprint=op('preview')['migration']['fingerprint'])
        restored=get()
        for k in ('watchlists','watchlist','active_watchlist','hidden_symbols','sidebar'):
            assert restored[k]==before[k]
        assert app.state.db.get_flags()==flags
    assert lab.db.get(BACKUP) is None and lab.db.get('workspace')==original


def test_viewport_quotes_are_scoped_deduplicated_and_bounded(lab,monkeypatch):
    import asyncio
    from app.providers.base import ProviderError
    rows=lab.supply('nifty-500',500)['watchlists'][1]['items']
    wanted=[r['canonical_id'] for r in rows[-8:]]
    seen=[]
    running=peak=0
    async def quote(security,**kwargs):
        nonlocal running,peak
        seen.append(security['base_symbol'])
        running+=1
        peak=max(peak,running)
        await asyncio.sleep(0)
        running-=1
        raise ProviderError('Fixture only','missing')
    q=lab.app.state.quotes
    monkeypatch.setattr(q.history,'quote',quote)
    def start(ids):
        return lab.client.post('/api/quotes/snapshot',json=dict(watchlist='nifty-500',viewport=ids))
    async def complete():
        await q.legacy.task
    assert start(wanted*33).status_code==422
    assert start(wanted+[wanted[0],'yahoo:UNLISTED.NS:NSE:equity']).status_code==200
    lab.client.portal.call(complete)
    assert sorted(seen)==[f'LAB{i:04}' for i in range(492,500)]
    assert peak==2 and running==0
    assert start([]).status_code==200
    lab.client.portal.call(complete)
    assert len(seen)==8


# Publication tests deliberately use only an in-memory transport and synthetic
# identities. They do not attest to distribution rights or live index coverage.
def publication(first=0, day='2025-01-01'):
    import hashlib
    indices = {}
    for i, (key, name) in enumerate(NAMES.items()):
        count = {'nifty-50':50,'nifty-500':500}.get(key, 5+i)
        content = csv_data(range(first, first+count))
        indices[key] = dict(name=name, count=count, effective=day, csv=content,
                            source='https://www.niftyindices.com/indices',
                            sha256=hashlib.sha256(content.encode()).hexdigest())
    return dict(version=1, date=day, indices=indices)


def publication_bytes(doc):
    return json.dumps(doc).encode()


def policy(doc):
    import hashlib
    from datetime import date
    from app.nifty_delivery import Grant
    return Grant('test-scope', date.max, {k:r['source'] for k,r in doc['indices'].items()},
                 hashlib.sha256(publication_bytes(doc)).hexdigest(),
                 'https://www.niftyindices.com/indices')


def test_delivery_unlicensed_no_network_or_replacement(lab, monkeypatch):
    from app import nifty_delivery as delivery
    async def reject(*args):
        pytest.fail('No consent for downloads')
    monkeypatch.setattr(delivery,'download',reject)
    legacy_watchlists(lab.app)
    initial = lab.get()
    assert not lab.send('check',manual=True)['enabled']
    assert lab.send('background')['watchlists'] == initial['watchlists']
    assert lab.db.get(BACKUP) is None and lab.db.get(CACHE) is None

    # A dedicated review copy can stage all names independently of membership.
    from app.nifty import stage_default_metadata, write
    raw = lab.db.get('workspace')
    w = lab.get()
    with lab.db.connect() as c:
        c.execute('BEGIN IMMEDIATE')
        stage_default_metadata(c, raw, w, {row['id'] for row in w['watchlists']})
        write(c, 'workspace', w)
    review = lab.get()
    assert [row['id'] for row in review['watchlists']] == list(NAMES)
    assert review['active_watchlist'] == 'nifty-50' and not any(row['items'] for row in review['watchlists'])
    assert lab.db.get(CACHE) is None
    lab.mutate('rename', id='nifty-it', name='Technology')
    lab.mutate('delete', id='nifty-media', confirm=True)
    lab.send('background')
    saved = lab.get()['watchlists']
    assert len(saved) == 14 and all(row['id'] != 'nifty-media' for row in saved)
    assert next(row for row in saved if row['id'] == 'nifty-it')['name'] == 'Technology'
    lab.send('rollback', confirm=True, fingerprint=lab.send('preview')['migration']['fingerprint'])
    assert lab.get()['watchlists'] == initial['watchlists']


def test_offline_start_and_idempotent_recovery(tmp_path, monkeypatch):
    from app import nifty_delivery as delivery
    from app import main
    doc = publication()
    folder = tmp_path/'resources'
    folder.mkdir()
    (folder/delivery.RESOURCE).write_bytes(publication_bytes(doc))
    monkeypatch.setattr(main.sys,'_MEIPASS',str(tmp_path),raising=False)
    monkeypatch.setattr(delivery,'APPROVED',policy(doc))
    monkeypatch.setattr(main,'bootstrap',lambda db,resources:install(db))
    monkeypatch.setenv('IMT_OFFLINE','1')
    def read():
        app = create_app(tmp_path/'profile',TOKEN)
        with TestClient(app,headers={'Authorization':'Bearer '+TOKEN}) as client:
            assert not app.state.nifty.bundle_error
            return client.get('/workspace').json(),app.state.db
    first,db = read()
    assert first['active_watchlist']=='nifty-50'
    assert [r['id'] for r in first['watchlists']]==list(NAMES)
    for row in first['watchlists']:
        assert len(row['items'])==doc['indices'][row['id']]['count']
        assert row['items'][0]['canonical_id']=='yahoo:LAB0000.NS:NSE:equity'
    assert first==read()[0]
    missing = db.get('workspace')
    missing['watchlists'][1]['items']=[]
    db.put('workspace',missing)
    recovered,_ = read()
    assert recovered['watchlists']==first['watchlists']
    assert recovered==read()[0]


def test_published_counts_and_checksum(lab, tmp_path, monkeypatch):
    import hashlib
    from app import nifty_delivery as delivery
    from app import instruments
    from fastapi import HTTPException
    doc = publication()
    row = doc['indices']['nifty-50']
    row.update(count=51,csv=csv_data(range(51)))
    row['sha256']=hashlib.sha256(row['csv'].encode()).hexdigest()
    grant = policy(doc)
    monkeypatch.setattr(delivery,'APPROVED',grant)
    monkeypatch.setattr(instruments,'bootstrap',lambda db,resources:install(db))
    path = tmp_path/delivery.RESOURCE
    path.write_bytes(publication_bytes(doc))
    report = delivery.verify_resources(tmp_path)
    assert len(report)==15 and report['nifty-50']['count']==51 and report['nifty-500']['count']==500
    path.write_bytes(path.read_bytes()+b' ')
    with pytest.raises(HTTPException):
        delivery.verify_resources(tmp_path)


@pytest.mark.parametrize('fault',['missing','wrong source','checksum','truncated','duplicate','malformed','invalid id','empty'])
def test_atomic_publication_rejection(lab,fault):
    import hashlib
    from app import nifty_delivery as delivery
    from fastapi import HTTPException
    doc=publication()
    grant=policy(doc)
    lab.app.state.nifty.install(delivery.decode(publication_bytes(doc),grant))
    previous = [lab.db.get(k) for k in ('workspace',CACHE,delivery.SYNC)]
    bad=publication(1,'2025-02-01')
    last=bad['indices']['nifty-media']
    if fault=='missing':
        del bad['indices']['nifty-it']
    if fault=='wrong source':
        last['source']='https://invalid.example'
    if fault=='truncated':
        last['count']+=1
    if fault=='duplicate':
        last['csv']=csv_data([1]*last['count'])
    if fault=='empty':
        last['csv']=''
    if fault=='invalid id':
        last['csv']=last['csv'].replace('LAB0002','LAB0999')
    last['sha256']=hashlib.sha256(last['csv'].encode()).hexdigest()
    if fault=='checksum':
        last['sha256']='0'*64
    with pytest.raises((ValueError,HTTPException)):
        data=b'{' if fault=='malformed' else publication_bytes(bad)
        lab.app.state.nifty.install(delivery.decode(data,grant))
    assert previous==[lab.db.get(k) for k in ('workspace',CACHE,delivery.SYNC)]


def test_online_publish_update_timeout_and_recovery(lab,monkeypatch):
    import httpx
    from app import nifty_delivery as delivery
    original=delivery.download
    service=lab.app.state.nifty
    doc=publication()
    service.grant=policy(doc)
    calls=[]
    def response(request):
        calls.append(request.url)
        if len(calls)==2:
            raise httpx.ReadTimeout('test timeout')
        return httpx.Response(200,json=doc)
    async def fetch(grant):
        return await original(grant, httpx.MockTransport(response))
    monkeypatch.setattr(delivery,'download',fetch)
    monkeypatch.delenv('IMT_OFFLINE',raising=False)
    before=lab.app.state.history.provider.calls
    assert not lab.send('check')['failed']
    initial=lab.send('background')
    assert len(initial['watchlists'][1]['items'])==500
    assert initial['delivery']['last']
    lab.send('check')
    assert len(calls)==1
    service.last_attempt=0
    assert lab.send('check',manual=True)['failed']
    assert lab.get()['watchlists']==initial['watchlists']
    assert lab.send('check',manual=True)['failed'] and len(calls)==2
    lab.mutate('rename',id='nifty-50',name='Keep name')
    lab.mutate('delete',id='nifty-it',confirm=True)
    lab.send('auto',id='nifty-media',enabled=False)
    doc=publication(1,'2025-02-01')
    service.last_attempt=0
    assert not lab.send('check',manual=True)['failed']
    current=lab.send('background')
    assert current['watchlists'][0]['name']=='Keep name'
    assert current['watchlists'][-1]==initial['watchlists'][-1]
    assert all(r['id']!='nifty-it' for r in current['watchlists'])
    assert current['indices'][0]['changes']['added']==['LAB0050-EQ']
    assert current['indices'][0]['changes']['removed']==['LAB0000-EQ']
    assert lab.app.state.history.provider.calls==before
    assert len(calls)==3
    assert lab.db.get(CACHE)['nifty-50']['current']['details']['INLAB0000001']['industry']=='TEST'


def test_automatic_upgrade_keeps_custom_and_conflicting_lists(lab):
    from app import nifty_delivery as delivery
    legacy_watchlists(lab.app)
    for name in ['Nifty 1','Nifty 50','Nifty 50 (custom 1)','Independent']:
        lab.mutate('create',name=name)
    before=lab.get()
    original=before['watchlists'][-4:]
    doc=publication()
    batches=delivery.decode(publication_bytes(doc),policy(doc))
    service=lab.app.state.nifty
    service.install(batches)
    after=lab.get()
    assert [r['id'] for r in after['watchlists'][:15]]==list(NAMES)
    assert after['active_watchlist']=='nifty-50'
    custom=after['watchlists'][-4:]
    assert [r['id'] for r in custom]==[r['id'] for r in original]
    assert [r['name'] for r in custom]==['Nifty 1','Nifty 50 (custom 2)','Nifty 50 (custom 1)','Independent']
    assert after['panes']==before['panes']
    assert json.loads(lab.db.get(BACKUP)['export'])['version']==2
    service.install(batches)
    assert lab.get()==after
    lab.send('rollback',confirm=True,fingerprint=lab.send('preview')['migration']['fingerprint'])
    assert lab.get()['watchlists']==before['watchlists']
    service.install(batches)
    assert lab.get()['watchlists']==before['watchlists']


def test_automatic_upgrade_rollback_on_error(lab,monkeypatch):
    from app import nifty, nifty_delivery as delivery
    legacy_watchlists(lab.app)
    before=lab.db.get('workspace')
    doc=publication()
    batches=delivery.decode(publication_bytes(doc),policy(doc))
    real=nifty.write
    def fail(c,key,value):
        real(c,key,value)
        if key==CACHE:
            raise RuntimeError('fixture failure after workspace write')
    monkeypatch.setattr(nifty,'write',fail)
    with pytest.raises(RuntimeError):
        lab.app.state.nifty.install(batches)
    assert lab.db.get('workspace')==before
    assert all(lab.db.get(k) is None for k in [BACKUP,CACHE,delivery.SYNC])


def test_quote_membership_uses_only_selected_list_and_current_directory(lab, monkeypatch):
    from app.markets import entry
    import app.main as main

    db, quotes = lab.db, lab.app.state.quotes
    assert quotes.items('nifty-50') == []
    lab.supply('nifty-500', 500)
    original = lab.get()
    indexed = original['watchlists'][1]['items']
    custom = [entry(lab.app.state.registry.resolve(f'LAB{i:04}')) for i in range(1000)]
    original['watchlists'].append(dict(id='local', name='Local', items=custom))
    db.put('workspace', original)
    expected = lab.get()['watchlists'][-1]['items']
    monkeypatch.setattr(main, 'restore_workspace', lambda *a, **kw: pytest.fail('full restore'))
    monkeypatch.setattr(main, 'normalize_workspace', lambda *a, **kw: pytest.fail('full normalization'))
    assert quotes.items('nifty-500') == indexed
    assert quotes.items('local') == expected
    with db.connect() as c:
        c.execute("UPDATE securities SET name='New name' WHERE base_symbol='LAB0000'")
        c.execute("DELETE FROM securities WHERE base_symbol='LAB0001'")
    original['watchlists'][-1]['name'] = 'Renamed'
    db.put('workspace', original)
    updated = quotes.items('local')
    assert updated[0]['name'] == 'New name' and updated[1]['token'] == '0'
    assert quotes.items('nifty-500') == indexed
    original['watchlists'].pop()
    db.put('workspace', original)
    assert lab.client.get('/api/quotes/status?watchlist=local').status_code == 404


def test_quote_status_does_not_block_concurrent_workspace_put(lab, monkeypatch):
    from threading import Event

    workspace = lab.get()
    quotes = lab.app.state.quotes
    started, release = Event(), Event()
    read = quotes.membership

    def held(key):
        started.set()
        assert release.wait(5)
        return read(key)

    monkeypatch.setattr(quotes, 'membership', held)
    with ThreadPoolExecutor(max_workers=1) as pool:
        request = pool.submit(lab.client.get, '/api/quotes/status?watchlist=nifty-50')
        try:
            assert started.wait(5)
            workspace['sidebar']['sort'] = 'symbol_desc'
            result = lab.client.put('/workspace', json=workspace)
            assert result.status_code == 200 and result.json()['saved']
            assert lab.db.get('workspace')['sidebar']['sort'] == 'symbol_desc'
            assert not request.done()
        finally:
            release.set()
        assert request.result().json()['accepted']


def test_workspace_validation_reuses_only_identity_reads(lab, monkeypatch):
    from app.markets import entry
    from app.registry import InstrumentRegistry
    from contextlib import contextmanager
    from contextvars import ContextVar
    from threading import Event

    db, registry = lab.db, lab.app.state.registry
    # The measured PUT follows initial profile creation and default normalization.
    assert lab.client.put('/workspace', json=lab.get()).status_code == 200
    workspace = lab.get()
    rows = [entry(registry.resolve(f'LAB{i:04}')) for i in range(1000)]
    sizes = [50, 80, 94, 100, 1000]
    for n in sizes:
        workspace['watchlists'].append(dict(id=f'custom-{n}', name=f'Local {n}', items=rows[:n]))
    calls, opens = [], []
    lookup, connect = InstrumentRegistry.resolve, db.connect

    # TestClient propagates the caller's context through ASGI and the sync
    # endpoint's worker thread. Lifespan tasks keep their own context.
    measuring = ContextVar('measured_workspace_put', default=False)
    reading, release = Event(), Event()

    def measured_put():
        token = measuring.set(True)
        try:
            return lab.client.put('/workspace', json=workspace)
        finally:
            measuring.reset(token)

    def counted(self, key):
        if measuring.get():
            calls.append(key)
            if len(calls) == 1:
                reading.set()
                assert release.wait(5)
        return lookup(self, key)

    @contextmanager
    def counted_connection():
        with connect() as c:
            if measuring.get():
                transaction = []
                opens.append(transaction)

                def trace(sql):
                    if sql in ('PRAGMA query_only=ON', 'BEGIN', 'BEGIN IMMEDIATE'):
                        transaction.append(sql)

                c.set_trace_callback(trace)
            yield c

    with ThreadPoolExecutor(max_workers=1) as pool, monkeypatch.context() as patch:
        patch.setattr(InstrumentRegistry, 'resolve', counted)
        patch.setattr(db, 'connect', counted_connection)
        request = pool.submit(measured_put)
        try:
            # Exercise the same DB and resolver outside the PUT while its
            # identity snapshot is open, independent of alert polling cadence.
            assert reading.wait(5)
            lab.app.state.alerts.store.settings()
            lab.app.state.alerts.store.list()
            assert registry.resolve(rows[0]['canonical_id'])
        finally:
            release.set()
        result = request.result()
    assert result.status_code == 200 and result.json()['saved'] is True
    assert len(opens) == 2  # one read snapshot, one guarded write
    assert opens == [['PRAGMA query_only=ON', 'BEGIN'], ['BEGIN IMMEDIATE']]
    assert calls.count(rows[0]['canonical_id']) == 1
    assert all(calls.count(r['canonical_id']) == 1 for r in rows)
    assert lab.client.put('/workspace', json=workspace).status_code == 409
    persisted = db.get('workspace')
    assert persisted['watchlist_revision'] == result.json()['watchlist_revision']
    assert [[item['canonical_id'] for item in w['items']] for w in persisted['watchlists'][-len(sizes):]] == [
        [item['canonical_id'] for item in rows[:n]] for n in sizes]
    saved = lab.get()
    repeated = saved['watchlists'][-1]['items'][0]
    repeated['token'] = rows[1]['token']
    assert lab.client.put('/workspace', json=saved).status_code == 422
    assert db.get('workspace')['watchlists'][-1]['items'][0]['token'] == rows[0]['token']


def test_status_rechecks_generation_after_membership_read(lab, monkeypatch):
    from threading import Event
    quotes = lab.app.state.quotes
    client = lab.client.post('/api/quotes/client').json()['client']
    owner = dict(client=client, generation=1)
    assert lab.client.put('/api/quotes/selection', json=dict(
        watchlist='nifty-50', timeframe='1d', ownership=owner)).json()['accepted']
    started, release = Event(), Event()
    read = quotes.membership

    def held(key):
        started.set()
        assert release.wait(5)
        return read(key)

    monkeypatch.setattr(quotes, 'membership', held)
    with ThreadPoolExecutor(max_workers=1) as pool:
        request = pool.submit(lab.client.get, '/api/quotes/status', params=dict(watchlist='nifty-50', **owner))
        try:
            assert started.wait(5)
            assert lab.client.request('DELETE', '/api/quotes/selection', json=owner).json()['cancelled']
        finally:
            release.set()
        assert request.result().json() == {'accepted': False}


def test_concurrent_membership_checks_share_publication_and_one_commit(lab, monkeypatch):
    from threading import Barrier
    from app import nifty_delivery as delivery
    doc = publication()
    service = lab.app.state.nifty
    service.grant = policy(doc)
    monkeypatch.delenv('IMT_OFFLINE', raising=False)
    calls = []

    async def fetch(grant):
        calls.append(grant)
        return delivery.decode(publication_bytes(doc), grant)

    monkeypatch.setattr(delivery, 'download', fetch)
    start = Barrier(2, timeout=5)

    def request(action):
        start.wait()
        return lab.client.post(PATH, json=dict(action=action, revision=0, manual=True))

    with ThreadPoolExecutor(2) as pool:
        checks = list(pool.map(request, ['check']*2))
        assert all(r.status_code == 200 and r.json()['outcome'] == 'pending' for r in checks)
        assert calls == [service.grant]
        assert lab.db.get(delivery.SYNC) is None
        results = list(pool.map(request, ['background']*2))
    assert sorted(r.status_code for r in results) == [200, 409]
    assert service.pending is None
    assert lab.send('check', manual=True)['outcome'] == 'cooldown'
    assert lab.send('check')['outcome'] == 'current'
    assert lab.get()['watchlist_revision'] == 1
    for row in lab.get()['watchlists']:
        expected = doc['indices'][row['id']]
        assert [x['symbol'] for x in row['items']] == [
            f'LAB{i:04}-EQ' for i in range(expected['count'])]
        assert lab.db.get(CACHE)[row['id']]['applied']['hash'] == expected['sha256']


def test_paused_applied_membership_and_offline_due_time(lab, monkeypatch):
    from app import nifty_delivery as delivery
    doc = publication()
    service = lab.app.state.nifty
    service.grant = policy(doc)
    service.install(delivery.decode(publication_bytes(doc), service.grant, bundled=True))
    first = lab.send('auto', id='nifty-50', enabled=False)
    before = first['indices'][0]
    newer = publication(1, '2025-02-01')
    service.install(delivery.decode(publication_bytes(newer), service.grant))
    after = lab.send('preview')['indices'][0]
    assert after['current']['hash'] != before['current']['hash']
    assert after['applied'] == before['applied'] and after['updated'] == before['updated']
    assert lab.get()['watchlists'][0] == first['watchlists'][0]
    synced = lab.send('refresh', id='nifty-50')
    assert synced['indices'][0]['applied']['hash'] == after['current']['hash']
    assert synced['watchlists'][0]['items'][0]['symbol'] == 'LAB0001-EQ'
    state = lab.db.get(delivery.SYNC)
    state['checked'] = datetime.now(IST).timestamp() - 23*3600
    lab.db.put(delivery.SYNC, state)
    monkeypatch.setenv('IMT_OFFLINE', '1')
    status = lab.send('check', manual=True)
    assert status['outcome'] == 'offline' and 0 < status['next_check_ms'] <= 3600000
    assert status['last'] is None and lab.db.get(delivery.SYNC) == state
    assert lab.send('background')['watchlists'] == synced['watchlists']


def test_pending_delivery_loses_authorization_before_commit(lab):
    from app import nifty_delivery as delivery
    doc = publication()
    service = lab.app.state.nifty
    service.grant = policy(doc)
    lab.supply()
    previous = [lab.db.get(k) for k in ('workspace', CACHE, delivery.SYNC)]
    service.pending = delivery.decode(publication_bytes(doc), service.grant)
    service.grant = None
    lab.send('background', status=422)
    assert service.pending is None
    assert lab.send('check', manual=True)['outcome'] == 'disabled'
    assert previous == [lab.db.get(k) for k in ('workspace', CACHE, delivery.SYNC)]


def test_reviewed_first_launch_all_indices_and_silent_reconstitution(lab, monkeypatch):
    from app import nifty, nifty_delivery as delivery
    from nifty_fixture import reviewed_fixture
    raw, grant = reviewed_fixture()
    batches = delivery.decode(raw, grant, bundled=True)
    plan = delivery.planned_changes(batches['nifty-media'])
    assert set(plan['added'].values()) == {'LAB0080','LAB0081'}
    assert set(plan['removed'].values()) == {'LAB0079'}
    assert not plan['renamed']
    before = lab.app.state.nifty.install(batches)
    assert before['active_watchlist'] == 'nifty-50'
    assert [r['id'] for r in before['watchlists']] == list(NAMES)
    for row, index in zip(before['watchlists'], before['indices']):
        source = json.loads(raw)['indices'][row['id']]
        assert [r['symbol'] for r in row['items']] == [m['symbol']+'-EQ' for m in source['members']]
        assert index['applied']['verified'] == source['verified']
        assert index['applied']['reference'] == source['source']
        assert index['applied']['effective'] == source['effective']
    assert lab.app.state.nifty.install(batches) is None
    lab.mutate('duplicate', id='nifty-media', name='Personal copy')
    previous = lab.get()
    assert lab.send('background')['watchlists'] == previous['watchlists']
    tomorrow = datetime.now(IST)+timedelta(days=1)
    monkeypatch.setattr(nifty, 'datetime', SimpleNamespace(now=lambda tz:tomorrow))
    changed = lab.send('background')
    assert changed['indices'][-1]['changes'] == dict(
        added=['LAB0080-EQ','LAB0081-EQ'], removed=['LAB0079-EQ'], renamed=[])
    assert changed['watchlist_revision'] == previous['watchlist_revision']+1
    assert lab.send('background')['watchlist_revision'] == changed['watchlist_revision']
    after = lab.get()
    assert next(w for w in after['watchlists'] if w['name']=='Personal copy')['items'] == before['watchlists'][-1]['items']
    for k in previous.keys()-{'watchlist_revision','watchlists'}:
        assert previous[k] == after[k], k


def test_reviewed_rename_requires_effective_date_and_directory(lab, monkeypatch):
    from fastapi import HTTPException
    from app import nifty, nifty_delivery as delivery
    from nifty_fixture import reviewed_fixture
    import dataclasses, hashlib
    raw, grant = reviewed_fixture()
    doc = json.loads(raw)
    notice = doc['indices']['nifty-media']['next']
    # The same ISIN is already in the index under its old symbol.
    for snapshot in (doc['indices']['nifty-media'], notice):
        snapshot['members'][78].update(symbol='LAB0998', isin='INLAB0000998')
    notice['members'][78]['symbol'] = 'RENAMED'
    raw = publication_bytes(doc)
    grant = dataclasses.replace(grant, bundle_sha256=hashlib.sha256(raw).hexdigest())
    with pytest.raises(HTTPException):
        delivery.decode(raw, grant)
    batch = delivery.decode(raw, grant, bundled=True)
    assert delivery.planned_changes(batch['nifty-media'])['renamed'] == {'INLAB0000998':['LAB0998','RENAMED']}
    lab.app.state.nifty.install(batch)
    saved = [lab.db.get(k) for k in ('workspace', CACHE, delivery.SYNC)]
    tomorrow = datetime.now(IST)+timedelta(days=1)
    monkeypatch.setattr(nifty,'datetime',SimpleNamespace(now=lambda tz:tomorrow))
    lab.send('background',status=422)
    assert saved == [lab.db.get(k) for k in ('workspace', CACHE, delivery.SYNC)]
    with lab.db.connect() as c:
        c.execute("UPDATE securities SET symbol='RENAMED-EQ',base_symbol='RENAMED',yahoo_symbol='RENAMED.NS' WHERE base_symbol='LAB0998'")
    result = lab.send('background')
    assert result['watchlists'][-1]['items'][78]['canonical_id']=='yahoo:RENAMED.NS:NSE:equity'
    rename, = result['indices'][-1]['changes']['renamed']
    assert (rename['before'], rename['after']) == ('LAB0998-EQ','RENAMED-EQ')


def test_reviewed_integrity_and_identity_rejection(lab):
    import dataclasses, hashlib
    from fastapi import HTTPException
    from app import nifty_delivery as delivery
    from nifty_fixture import reviewed_fixture
    raw, grant = reviewed_fixture()
    lab.app.state.nifty.install(delivery.decode(raw, grant, bundled=True))
    saved = [lab.db.get(k) for k in ('workspace', CACHE, delivery.SYNC)]
    with pytest.raises(HTTPException):
        delivery.decode(raw+b' ', grant, bundled=True)
    for field, invalid in [('source','https://unknown.invalid/'), ('verified','2999-01-01'),
                           ('count',49), ('members',[dict(symbol='A',isin='INLAB0000000',
                                                         company='A',series='EQ')]*50)]:
        doc = json.loads(raw)
        doc['indices']['nifty-50'][field] = invalid
        data = publication_bytes(doc)
        pin = dataclasses.replace(grant, bundle_sha256=hashlib.sha256(data).hexdigest())
        with pytest.raises(HTTPException):
            delivery.decode(data, pin, bundled=True)
    assert saved == [lab.db.get(k) for k in ('workspace', CACHE, delivery.SYNC)]


def test_reviewed_existing_profile_waits_for_background_activation(lab, tmp_path):
    from app import nifty_delivery as delivery
    from nifty_fixture import reviewed_fixture
    lab.supply()
    saved = lab.get()
    raw, grant = reviewed_fixture()
    (tmp_path/delivery.RESOURCE).write_bytes(raw)
    service = lab.app.state.nifty.service
    service.delivery = delivery.Delivery(service, tmp_path, grant)
    assert lab.get() == saved
    assert service.delivery.pending_bundle is not None
    lab.send('preview')
    assert lab.get() == saved
    lab.send('background', revision=0, status=409)
    assert service.delivery.pending_bundle is not None
    result = lab.send('background')
    assert result['indices'][0]['applied']['verified'] == '2025-01-02'
    assert service.delivery.pending_bundle is None
    assert result['delivery']['last'] is None
    service.delivery = delivery.Delivery(service, tmp_path, grant)
    assert service.delivery.pending_bundle is None
    assert lab.send('background')['watchlist_revision'] == result['watchlist_revision']


def test_private_inbox_authenticated_partial_release_and_journal(lab, tmp_path):
    from app.nifty_private import RECEIPT
    from nifty_fixture import private_fixture, reviewed_fixture
    indices = json.loads(reviewed_fixture()[0])['indices']
    indices['nifty-media'].pop('next')
    first = {'nifty-50':indices['nifty-50']}
    path = private_fixture(tmp_path, first)
    result = lab.send('background')
    assert [len(w['items']) for w in result['watchlists']] == [50]+[0]*14
    assert lab.send('background')['watchlist_revision'] == result['watchlist_revision']
    lab.mutate('duplicate', id='nifty-50', name='Private copy')
    from test_alerts import definition
    from test_drawing_stage1 import drawing
    store = lab.app.state.alerts.store
    alert = store.save(definition(enabled=False))
    workspace = lab.get()
    pane = workspace['panes'][0]
    pane['drawing_sets'][pane['canonical_id']+'/1d'] = [drawing('triangle')]
    workspace['sidebar']['sort'] = 'symbol_desc'
    assert lab.client.put('/workspace', json=workspace).status_code == 200
    before = lab.get()
    original = path.read_bytes()
    path.write_bytes(original + b' ')
    lab.send('background', status=422)
    assert lab.get() == before
    private_fixture(tmp_path, indices, 2)
    lab.send('background')
    after = lab.get()
    assert [len(r['items']) for r in after['watchlists'][:15]] == [r['count'] for r in indices.values()]
    assert after['watchlists'][-1] == before['watchlists'][-1]
    assert before['panes'][0]['drawing_sets'] and before['sidebar']['sort'] == 'symbol_desc'
    for key in before.keys() - {'watchlists', 'watchlist_revision'}:
        assert after[key] == before[key], key
    assert store.get(alert['id']) == alert
    path.write_bytes(original)
    lab.send('background', status=422)
    assert lab.get() == after and lab.db.get(RECEIPT)['sequence'] == 2
    with lab.db.connect() as c:
        assert c.execute('SELECT count(*) FROM nifty_membership_journal').fetchone()[0] == 15


def test_private_inbox_identity_failure_atomic_and_paused(lab, tmp_path):
    from app.nifty_private import RECEIPT
    from nifty_fixture import private_fixture, reviewed_fixture
    doc = json.loads(reviewed_fixture()[0])['indices']
    rows = {k:doc[k] for k in ('nifty-50','nifty-next-50')}
    before = lab.get()
    rows['nifty-next-50']['members'][0]['symbol'] = 'UNKNOWN'
    private_fixture(tmp_path, rows)
    lab.send('background', status=422)
    assert lab.get() == before and not lab.db.get(RECEIPT)
    rows['nifty-next-50']['members'][0]['symbol'] = 'LAB0000'
    rows['nifty-50']['members'].pop()
    rows['nifty-50']['count'] -= 1
    private_fixture(tmp_path, rows)
    lab.send('background', status=422)
    assert not lab.db.get(RECEIPT)
    path = private_fixture(tmp_path, {'nifty-next-50':rows['nifty-next-50']})
    path.chmod(0o644)
    lab.send('background', status=422)
    path.chmod(0o600)
    lab.send('auto', id='nifty-next-50', enabled=False)
    assert not lab.send('background')['watchlists'][9]['items']
    lab.send('auto', id='nifty-next-50', enabled=True)
    assert len(lab.send('background')['watchlists'][9]['items']) == 50


def test_private_inbox_effective_date_rename_and_offline_history(lab, tmp_path, monkeypatch):
    from app import nifty
    from nifty_fixture import private_fixture, reviewed_fixture
    snapshot = json.loads(reviewed_fixture()[0])['indices']['nifty-media']
    future = snapshot.pop('next')
    private_fixture(tmp_path, {'nifty-media':snapshot})
    original = lab.send('background')
    future['members'][0]['symbol'] = 'NEWLAB'
    path = private_fixture(tmp_path, {'nifty-media':future}, 2)
    staged = lab.send('background')
    assert staged['watchlists'] == original['watchlists']
    tomorrow = datetime.now(IST)+timedelta(days=1)
    monkeypatch.setattr(nifty, 'datetime', SimpleNamespace(now=lambda tz:tomorrow))
    lab.send('background', status=422)
    assert lab.db.get(CACHE)['nifty-media']['pending']['count'] == 81
    with lab.db.connect() as c:
        c.execute("UPDATE securities SET symbol='NEWLAB-EQ',base_symbol='NEWLAB',yahoo_symbol='NEWLAB.NS' WHERE base_symbol='LAB0000'")
    result = lab.send('background')
    assert result['watchlists'][-1]['items'][0]['symbol'] == 'NEWLAB-EQ'
    path.rename(path.with_name('archived'))
    assert lab.send('background')['watchlist_revision'] == result['watchlist_revision']
    with lab.db.connect() as c:
        rows = c.execute('SELECT changes FROM nifty_membership_journal ORDER BY id').fetchall()
        assert len(rows) == 2
        change = json.loads(rows[-1][0])
        assert change['added'] == ['LAB0080-EQ','LAB0081-EQ']
        assert change['removed'] == ['LAB0079-EQ']
        assert [(r['before'], r['after']) for r in change['renamed']] == [('LAB0000-EQ','NEWLAB-EQ')]
