"""Deterministic scanner regression vectors, isolated database and controlled history leases."""
import asyncio
import json
import time
from collections import Counter

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.alert_models import AlertDefinition
from app.database import Database
from app.providers.base import ProviderError
from app.scan_history import KEY, LIMIT, read_history, record_run
from app.screener_conditions import CATALOG, ScreenConfig, evaluate
from test_direct_history import app, client
from test_screener import SEC, hist, rows, wait_job

ROOT = '/api/screener'
EMA = dict(kind='EMA', period=2)
SMA = dict(kind='SMA', period=3)
PRICE = dict(kind='price')
LEVEL = dict(kind='number', value=10, currency='INR')


def comparison(op='cross_over', left=EMA, right=SMA, **kwargs):
    return dict(type='comparison', left=left, right=right, op=op, **kwargs)


def config(*children, op='and', **kwargs):
    return ScreenConfig(conditions=dict(type='group', op=op, children=list(children)), **kwargs)


def data(values):
    candles = rows(len(values))
    for candle, value in zip(candles, values):
        candle.update(open=value, high=value+1, low=value-1, close=value)
    return hist(candles)


@pytest.mark.parametrize('op,last,expected', [
    ('cross_over', 13, 'matched'), ('cross_under', 7, 'matched'),
    ('cross_under', 13, 'no_match'), ('cross_over', 10, 'no_match'),
    ('gt', 13, 'matched'), ('lt', 13, 'no_match'), ('gte', 10, 'matched'),
    ('lte', 10, 'matched'), ('eq', 10, 'matched'), ('neq', 7, 'matched'),
])
def test_equality_boundary_and_independent_ema_sma(op, last, expected):
    result = evaluate(data([10, 10, 10, last]), SEC, config(comparison(op)))
    assert result['status'] == expected
    detail, = result['details']
    assert detail['left'] == pytest.approx((2 * last + 10) / 3)
    assert detail['right'] == pytest.approx((last + 20) / 3)
    if op.startswith('cross'):
        assert detail['previous_left'] == detail['previous_right'] == 10


def test_missing_warmup_persistent_above_and_exact_currency():
    assert evaluate(data([10, 10, 13]), SEC, config(comparison()))['status'] == 'unknown'
    assert evaluate(data([10, 10, 10, 13, 30]), SEC, config(comparison()))['status'] == 'no_match'
    screen = config(comparison('cross_over', PRICE, LEVEL))
    assert evaluate(data([10, 11]), SEC, screen)['status'] == 'matched'
    assert evaluate({**data([10, 11]), 'currency':'USD'}, SEC, screen)['status'] == 'unknown'


@pytest.mark.parametrize('operand,expected', [
    (dict(kind='price',source='HL2'), 50),
    (dict(kind='WMA', period=3), (48+2*49+3*50)/6),
    (dict(kind='BB', period=3, output='lower'), 49-2*(2/3)**.5),
    (dict(kind='ATR', period=4), 2),
    (dict(kind='MACD', output='line'), 7),
    (dict(kind='MACD', output='signal'), 7),
    (dict(kind='MACD', output='histogram'), 0),
    (dict(kind='RSI', period=8), 100),
])
def test_independent_series_values(operand, expected):
    right = dict(kind='RSI', period=3) if operand['kind']=='RSI' else EMA
    result = evaluate(data(range(1,51)), SEC, config(comparison('gte', operand, right)))
    assert result['details'][0]['left'] == pytest.approx(expected, abs=1e-12)


@pytest.mark.parametrize('bad', [
    comparison('exec'), comparison(interval='1Y'), comparison(left=dict(kind='other')),
    comparison(left=LEVEL), comparison(left={**EMA,'period':True}),
    comparison(left={**EMA,'period':501}), comparison(right={**LEVEL,'value':'1'}),
    comparison(right={**LEVEL,'value':float('inf')}), comparison(right={**LEVEL,'currency':''}),
    comparison(left=dict(kind='RSI',period=3)), comparison(left={**PRICE,'code':'x'}),
    comparison(left=dict(kind='MACD',fast=26,slow=12)), comparison(left={**EMA,'source':'__class__'}),
])
def test_reject_bad_inputs(bad):
    with pytest.raises(ValidationError):
        config(bad)


def test_alert_contract_and_legacy_catalog_unchanged():
    assert len(CATALOG) == 59
    for leaf in [comparison(),dict(type='condition',kind='close_below',interval='1w')]:
        with pytest.raises(ValidationError):
            AlertDefinition(instrument='RELIANCE',conditions=config(leaf).conditions.model_dump())
    assert 'interval' not in ScreenConfig().model_dump()['conditions']['children'][0]


def test_nested_common_cutoff_never_uses_future_or_partial_bars():
    lower = comparison('lt', PRICE, LEVEL, interval='1h')
    daily = comparison('gt', PRICE, LEVEL)
    nested = dict(type='group', op='or', children=[lower,comparison(interval='1w')])
    daily_data = data([10, 11, 1])
    hourly = data([9, 999])
    cutoff = daily_data['candles'][2]['time']
    hourly['candles'][0]['time'] = cutoff - 3600
    hourly['candles'][1]['time'] = cutoff - 1
    screen = config(daily, nested, as_of=cutoff, completed=False)
    assert screen.intervals() == ['1d','1h','1w']
    result = evaluate(daily_data,SEC,screen,additional={'1h': hourly},unavailable={'1w':'No coverage'})
    assert result['status'] == 'matched'
    assert result['details'][1]['left'] == 9
    assert result['details'][2]['state'] == 'unknown'
    assert result['details'][2]['reason'] == 'No coverage'
    hourly['candles'][0]['partial'] = True
    assert evaluate(daily_data,SEC,screen,additional={'1h':hourly})['status'] == 'unknown'
    with pytest.raises(ValidationError):
        config(daily,nested,completed=False)
    with pytest.raises(ValidationError):
        config(daily,nested,comparison(interval='1M'))


def test_budget_rejection_precedes_provider_request(client,app):
    payload = config(comparison(interval='1h'),batch_size=51).model_dump()
    assert client.post(ROOT+'/jobs',json=payload).status_code == 422
    assert app.state.history.metrics['provider_requests'] == 0


def test_single_lease_per_interval_bounded_two_workers_and_missing_frame(app):
    async def scenario():
        engine = app.state.screener
        active,peak = 0,0
        requests = Counter()
        async def get(sec,frame,**kw):
            nonlocal active,peak
            assert kw == {'priority':2,'adjusted':False}
            requests[sec['canonical_id'],frame]+=1
            active+=1
            peak=max(active,peak)
            await asyncio.sleep(.005)
            active-=1
            if frame=='1h':
                raise ProviderError('Controlled gap','missing')
            return data([10,10,10,13])
        engine.history.get=get
        screen = config(comparison(),comparison(interval='1h'),comparison(interval='1h'),
                        op='or',mode='symbols',symbols=['RELIANCE','TCS','INFY'])
        job = engine.submit(screen)
        await engine.tasks[job['id']]
        assert len(requests)==6 and set(requests.values())=={1} and peak==2
        results=engine.get(job['id'])['results']
        assert len(results)==3
        assert all(r['status']=='matched' and r['details'][1]['state']=='unknown' for r in results)
        await engine.close()
    asyncio.run(scenario())


@pytest.mark.parametrize('when',['before_start','waiting','cooldown'])
def test_cancel_has_no_late_writes_or_extra_requests(app,when):
    async def scenario():
        engine=app.state.screener
        entered=asyncio.Event()
        calls=[]
        async def get(sec,frame,**kw):
            calls.append(frame)
            entered.set()
            if when=='cooldown':
                raise ProviderError('Rate','rate',60)
            await asyncio.Event().wait()
        engine.history.get=get
        screen=config(comparison(interval='1h'),mode='symbols',symbols=['RELIANCE','TCS','INFY'])
        job=engine.submit(screen)
        task=engine.tasks[job['id']]
        if when!='before_start':
            await asyncio.wait_for(entered.wait(),1)
        if when=='cooldown':
            while engine.get(job['id'])['state']!='cooldown':
                await asyncio.sleep(.001)
        engine.cancel(job['id'])
        await asyncio.wait_for(task,2)
        assert calls==([] if when=='before_start' else ['1d','1d'])
        assert engine.get(job['id'])['results']==[]
        run,=read_history(engine.db).runs
        assert run.state=='cancelled' and {r.status for r in run.outcomes}=={'cancelled'}
        await engine.close()
    asyncio.run(asyncio.wait_for(scenario(),4))


def test_presets_legacy_restart_local_outcomes_clear_and_retention(client,app):
    db=app.state.db
    before=client.get('/workspace').json()
    legacy=dict(id='old',name='Legacy',config=ScreenConfig().model_dump())
    db.put('screener_presets',[legacy])
    payload=config(comparison(),mode='symbols',symbols=['RELIANCE']).model_dump()
    saved=dict(version=1,presets=[legacy,dict(id='new',name='EMA',config=payload)])
    assert client.put(ROOT+'/presets',json=saved).status_code==200
    assert client.get(ROOT+'/presets').json()==saved
    submitted=client.post(ROOT+'/jobs',json=payload).json()
    wait_job(client,submitted['id'])
    run,=client.get(ROOT+'/history').json()['runs']
    reopened=Database(db.path)
    assert reopened.get(KEY)['runs']==[run]
    assert reopened.get('screener_presets')==saved
    row,=run['outcomes']
    assert set(row)=={'canonical_id','symbol','status'}
    assert row['canonical_id']==app.state.registry.resolve('RELIANCE')['canonical_id']
    assert all(key not in json.dumps(run) for key in ('"candles"','"fetched_at"','"details"'))
    for i in range(LIMIT+1):
        record_run(db,dict(id=f'{i:032x}',config=payload,results=[row],created_at=time.time()),[row],'completed',time.time())
    runs=client.get(ROOT+'/history').json()['runs']
    assert len(runs)==LIMIT and [int(r['id'],16) for r in runs]==list(range(LIMIT,0,-1))
    assert client.delete(ROOT+'/history').status_code==200
    assert client.get(ROOT+'/history').json()['runs']==[]
    assert client.get('/workspace').json()==before


def test_history_and_preset_unknown_formats_preserved(client,app):
    raw=dict(version=9,runs=[])
    app.state.db.put(KEY,raw)
    assert client.get(ROOT+'/history').status_code==409
    assert client.delete(ROOT+'/history').status_code==409
    assert app.state.db.get(KEY)==raw
    malformed=dict(version=1,presets=[{'foo':'bar'}])
    app.state.db.put('screener_presets',malformed)
    assert client.put(ROOT+'/presets',json=dict(version=1,presets=[])).status_code==409
    assert app.state.db.get('screener_presets')==malformed


def test_history_authenticated_only(app):
    with TestClient(app) as client:
        assert client.get(ROOT+'/history').status_code==401
        assert client.delete(ROOT+'/history').status_code==401


@pytest.mark.parametrize('kind', list(CATALOG))
def test_compact_job_cache_preserves_legacy_calculation_and_snapshot(kind):
    screen=config(dict(type='condition',kind=kind))
    values=hist(rows(400))
    expected=evaluate(values,SEC,screen,now=1900000000)
    assert evaluate(values,SEC,screen,now=1900000000,stopped=lambda:False)==expected


def test_hyperliquid_interval_uses_native_end_without_looking_ahead():
    sec={**SEC,'provider':'hyperliquid','kind':'crypto','timezone':'UTC','exchange':'HYPERLIQUID'}
    weekly=data([10,11,1])
    for index,row in enumerate(weekly['candles']):
        row.update(time=(index+1)*604800,end_time=(index+2)*604800-1)
    screen=config(comparison('cross_over',PRICE,LEVEL,interval='1w'),as_of=3*604800)
    result=evaluate(data([10]),sec,screen,additional={'1w':weekly})
    assert result['status']=='matched'
    assert result['details'][0]['candle_time']==2*604800


def test_unknown_history_never_blocks_scanning_or_overwrites_unrecognized_data(client,app):
    protected={'version':2,'runs':[]}
    app.state.db.put(KEY,protected)
    screen=config(comparison(),mode='symbols',symbols=['RELIANCE'])
    submitted=client.post(ROOT+'/jobs',json=screen.model_dump())
    result=wait_job(client,submitted.json()['id'])
    assert result['job']['state']=='completed'
    assert result['job']['counts']['successful']==1
    assert 'Could not save scan history' in result['job']['warning']
    assert app.state.db.get(KEY)==protected
