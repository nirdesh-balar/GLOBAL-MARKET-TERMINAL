from datetime import date, datetime, timedelta, timezone
import asyncio
import pytest
from pydantic import ValidationError

from app.chart_intervals import aggregate, resolution, validate_interval
from app.history import HistoryService, response
from app.models import Workspace
from app.providers.base import History, ProviderError
from app.providers.hyperliquid import INTERVALS

CRYPTO = {'provider': 'hyperliquid', 'kind': 'crypto'}
NYSE = {'provider': 'yahoo', 'exchange': 'NYSE', 'kind': 'equity', 'calendar': 'XNYS',
        'symbol': 'IBM', 'timezone': 'America/New_York'}
NSE = {'provider': 'yahoo', 'exchange': 'NSE', 'kind': 'equity'}


def timestamp(value):
    return int(datetime.fromisoformat(value).replace(tzinfo=timezone.utc).timestamp())


def row(t, price=10, volume=0.1):
    return dict(time=t, open=price, high=price+3, low=price-1, close=price+2, volume=volume)


def bars(market, frame, rows, *, observed=1900000000, periods=None):
    history = History(rows, 'fixture', interval=resolution(market,frame), fetched_at=observed,
                      trading_periods=periods)
    return aggregate(history, market, frame, rows)


@pytest.mark.parametrize('market,expected', [
    (CRYPTO,['1m','3m','5m','5m','15m','2h','1h','1h','8h','12h','1d','3d','1d','1d','1d']),
    (NYSE,['2m','1m','5m','5m','15m','1h','1h','1h','1h','1h',None,None,'1d','1d','1d'])
])
def test_proposed_inventory(market,expected):
    for frame,source in zip('2m 3m 10m 20m 45m 2h 3h 6h 8h 12h 2d 3d 2w 3M 6M'.split(),expected,strict=True):
        if source:
            assert resolution(market,frame)==source
            if market == CRYPTO:
                assert source in INTERVALS
        else:
            with pytest.raises(ProviderError,match='trading-day anchor'):
                resolution(market,frame)


@pytest.mark.parametrize('frame',['0m','-2m','01m','2s','2ticks','90m','24h','7d','5w','5M','12M','2Y','2.5h','2 M'])
def test_invalid_custom(frame):
    with pytest.raises(ValueError): validate_interval(frame)


def test_preferences_and_restrictions():
    original = Workspace.model_validate({'panes':[]})
    saved = {**original.model_dump(),'custom_intervals':['3m','3M'],'favorite_intervals':['3M','1h']}
    assert Workspace.model_validate(saved).model_dump()==saved
    for invalid in (['3m','3m'], ['1h'], [f'{i}m' for i in range(16,33)]):
        with pytest.raises(ValidationError):
            Workspace.model_validate({**saved,'custom_intervals':invalid})
    with pytest.raises(ProviderError,match='calendar'):resolution(NSE,'2w')
    with pytest.raises(ProviderError,match='breaks'):resolution({'kind':'forex'},'10m')


def test_ohlcv_revisions_partial_delayed_snapshots_and_prefixes():
    rows=[row(i*300,p) for i,p in enumerate([12,11,9,13])]
    expected=[(12,15,10,13,0.2),(9,16,8,15,0.2)]
    view=bars(CRYPTO,'10m',rows)
    assert [tuple(r[k] for k in ('open','high','low','close','volume')) for r in view]==expected
    assert [r['complete'] for r in view]==[True,True]
    prefix=bars(CRYPTO,'10m',rows[:3])
    assert prefix[0]==view[0] and prefix[1]['partial']
    assert bars(CRYPTO,'10m',rows,observed=605)[1]['partial']
    corrected=[rows[0],row(300,18,None),rows[2],dict(rows[3],complete=False)]
    revised=bars(CRYPTO,'10m',corrected)
    assert revised[0]['close']==20 and revised[0]['volume'] is None and revised[1]['partial']
    before=bars(CRYPTO,'10m',rows[1:])
    assert before[0]['time']==0 and before[0]['partial'] and before[1]==view[1]
    assert bars(CRYPTO,'10m',[row(0,volume=0),row(300,volume=0)])[0]['volume']==0


@pytest.mark.parametrize('rows',[[row(0),row(0)], [row(300),row(0)], [row(30)], [row(0,volume=-1)],
                                 [dict(row(0),high=1)], [row(0,float('nan'))]])
def test_incompatible_rows(rows):
    with pytest.raises(ProviderError):bars(CRYPTO,'10m',rows)


def test_no_upsampling():
    with pytest.raises(ProviderError,match='resolution'):
        aggregate(History([row(0)],'fixture',interval='1h'), CRYPTO,'10m',[row(0)])


def test_sessions_dst_holiday_and_short_close():
    # Friday before and Monday after US DST, then Black Friday's shortened session.
    openings = ['2024-03-08T14:30','2024-03-11T13:30','2024-11-29T14:30']
    starts = list(map(timestamp,openings))
    rows=[row(t+i*3600) for t,h in zip(starts,[7,7,4]) for i in range(h)]
    result=bars(NYSE,'3h',rows)
    assert [r['time'] for r in result]==[t+i*10800 for t,n in zip(starts,[3,3,2]) for i in range(n)]
    assert all(r['complete'] for r in result)
    assert result[-1]['end_time']==timestamp('2024-11-29T18:00') and result[-1]['expected_count']==1
    with pytest.raises(ProviderError,match='outside'):
        bars(NYSE,'3h',[row(timestamp('2024-11-28T14:30'))])


def test_session_break_and_missing_slots():
    hk={'provider':'yahoo','calendar':'XHKG','exchange':'HKEX','kind':'equity'}
    first,second=map(timestamp,['2024-06-03T01:30','2024-06-03T05:00'])
    result=bars(hk,'3h',[row(first),row(first+7200),row(second),row(second+3600),row(second+7200)])
    assert [(r['time'],r['partial'],r['expected_count']) for r in result]==[(first,True,3),(second,False,3)]
    with pytest.raises(ProviderError,match='session boundaries'):bars(NSE,'10m',[row(first)])


def test_crypto_stable_utc_and_calendar():
    day=86400
    # Thursday epoch multi-weeks, and actual leap-year calendar quarters.
    for frame,span in [('2d',2),('2w',14)]:
        result=bars(CRYPTO,frame,[row(day*i) for i in range(1,span*2)])
        assert [(r['time'],r['complete']) for r in result]==[(0,False),(day*span,True)]
    start=timestamp('2024-01-01')
    result=bars(CRYPTO,'3M',[row(start+i*day) for i in range(92)])
    assert [(r['time'],r['expected_count'],r['partial']) for r in result]==[
        (start,91,False),(timestamp('2024-04-01'),91,True)]
    assert INTERVALS['1M']==30*day
    # Seven-hour bars stop at UTC midnight.
    hours=bars(CRYPTO,'7h',[row(i*3600) for i in range(25)])
    assert [r['expected_count'] for r in hours]==[7,7,7,3,7]


def test_exchange_week_and_month_calendar():
    # Ten weekdays in a fortnight, minus the Thanksgiving closure.
    start=date(2024,11,18)
    dates=[start+timedelta(days=i) for i in range(14)]
    rows=[row(timestamp(d.isoformat())) for d in dates if d.weekday()<5 and d!=date(2024,11,28)]
    result=bars(NYSE,'2w',rows)
    assert sum(r['sample_count'] for r in result)==9
    assert all(r['sample_count']<=r['expected_count'] for r in result)
    result=bars(NYSE,'3M',rows)
    assert result[0]['time']==timestamp('2024-10-01') and result[0]['partial']


def test_cache_ownership_and_range():
    t=timestamp('2024-11-29T14:30')
    class Provider:
        name='fixture'
        calls=[]
        def fetch(self,security,interval):
            self.calls.append(interval)
            return History([row(t+300*i) for i in range(42)],'fixture',interval=interval)
        def close(self):pass
    async def scenario():
        provider=Provider()
        service=HistoryService(provider,{'min_interval':0})
        try:
            first,second=await asyncio.gather(service.get(NYSE,'10m'),service.get(NYSE,'20m'))
            assert first['source_interval']==second['source_interval']=='5m'
            assert first['returned']==21 and second['returned']==11
            assert (await service.get(NYSE,'10m',start='2024-11-29'))['candles']==first['candles']
            assert provider.calls==['5m'] and service.metrics['provider_requests']==1
            with pytest.raises(ProviderError,match='manual'):
                await service.incremental(NYSE,'10m',automatic=True)
            assert provider.calls==['5m']
        finally: await service.close()
    asyncio.run(scenario())


def test_restore_unknown_pane_interval_keeps_original_storage(tmp_path):
    from app.database import Database
    from app.main import default_workspace, restore_workspace
    db=Database(tmp_path/'terminal.sqlite3')
    saved=default_workspace(db)
    saved['panes'][0]['timeframe']='11ticks'
    saved['panes'][1]['timeframe']='1Y'
    saved['custom_intervals']=['10m','11ticks']
    saved['favorite_intervals']=['1m','10m','11ticks']
    db.put('workspace',saved)
    restored=restore_workspace(db)
    assert restored['panes'][0]['recovered_interval']=='11ticks'
    assert restored['panes'][0]['timeframe']=='1d'
    assert restored['panes'][1]['timeframe']=='1Y'
    assert restored['unavailable_interval_preferences']==['11ticks']
    assert restored['custom_intervals']==['10m'] and restored['favorite_intervals']==['1m','10m']
    assert db.get('workspace')==saved


def test_benchmark_uses_display_interval_and_matches_primary_cache():
    from app.reference_context import build_context
    primary={**NYSE,'canonical_id':'yahoo:IBM:NYSE:equity'}
    target={**NYSE,'symbol':'SPY','canonical_id':'yahoo:SPY:NYSE:equity'}
    class Registry:
        def resolve(self,key):
            return {primary['canonical_id']:primary,target['canonical_id']:target}[key]
    class Provider:
        name='fixture'
        def fetch(self,security,interval):
            t=timestamp('2024-03-11T13:30')
            return History([row(t),row(t+300,12)],'fixture',interval=interval)
        def close(self): pass
    async def scenario():
        service=HistoryService(Provider(),{'min_interval':0})
        try:
            await service.get(target,'5m')
            result=await build_context(service,Registry(),primary['canonical_id'],'10m',[],
                                       target['canonical_id'],include_sessions=False)
            bars=result['benchmarks'][target['canonical_id']]['candles']
            assert len(bars)==1 and (bars[0]['open'],bars[0]['close'])==(10,14)
            assert service.metrics['provider_requests']==1
        finally: await service.close()
    asyncio.run(scenario())


@pytest.mark.parametrize('metadata',[{}, {'dataGranularity':'5m'}])
def test_yahoo_native_two_minute_requires_response_evidence(monkeypatch,metadata):
    from types import SimpleNamespace
    import yfinance
    from app.providers.yahoo import YahooFinanceProvider
    class Ticker:
        def __init__(self,symbol): self._price_history=SimpleNamespace(_history_metadata=metadata)
        def history(self,**kwargs):
            assert kwargs['interval']=='2m'
            return None
    monkeypatch.setattr(yfinance,'Ticker',Ticker)
    with pytest.raises(ProviderError,match='did not confirm'):
        YahooFinanceProvider().fetch({**NYSE,'native_id':'IBM','yahoo_symbol':'IBM'},'2m')
