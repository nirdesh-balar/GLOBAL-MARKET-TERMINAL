from .profile_security import secure_profile
from .profile_paths import default_profile
import asyncio
import base64
import hmac
import math
import os
import sys
import time
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from typing import Literal
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware
from pydantic import BaseModel, Field
from .refresh import WatchlistRefresh, routes as refresh_routes
from .crypto_migration import MigrationService,routes as migration_routes
from .screener import Screener,routes as screener_routes
from .alerts import AlertEngine,routes as alert_routes
from .flags import routes as flag_routes
from .watchlists import Watchlists,routes as watchlist_routes,persist as persist_workspace,load as load_workspace,normalize_for_write,validate_workspace_deletions
from .database import Database
from . import nifty, nifty_delivery, nifty_private
from .instruments import bootstrap, refresh, refresh_startup, install_files
from .chart_intervals import ChartInterval, LEGACY, validate_interval
from .models import Workspace, WorkspaceSave, Watchlist, CacheConfig, GridPreferences, IndicatorRequest
from .registry import InstrumentRegistry
from .markets import MARKETS,entry
from .discovery import DiscoveryService
from .indicators import IndicatorCalculator
from .history import HistoryService
from .providers.base import ProviderError

DEFAULTS=['RELIANCE-EQ','TCS-EQ','INFY-EQ','HDFCBANK-EQ','ICICIBANK-EQ','SBIN-EQ','ITC-EQ','TMPV-EQ']

def default_workspace(db):
    fallback=db.search('',8)
    rows=[db.resolve(s) or (fallback[i%len(fallback)] if fallback else {'symbol':s,'token':'0'}) for i,s in enumerate(DEFAULTS)]
    return dict(layout=2,panes=[dict(id=str(i),symbol=r['symbol'],token=r['token'],timeframe='1d',chart_type='candles',indicators=['EMA20'],volume=False) for i,r in enumerate(rows)],watchlist=[dict(symbol=r['symbol'],token=r['token']) for r in rows])

def workspace_fib_levels(levels):
    # The renderer treats omitted style fields as inherited.
    return [{key: value for key, value in level.items() if value is not None} for level in levels]


def restore_workspace(db,registry=None,*,hydrate_grid=False):
    return normalize_workspace(db, registry, db.get('workspace'), hydrate_grid=hydrate_grid)

def restore_rows(db, resolve, all_rows):
    for row in all_rows:
        security=(resolve(row.get('canonical_id')) or resolve(row.get('token')) or resolve(row.get('instrument_id')) or resolve(row.get('symbol'))) if resolve else db.resolve(row['symbol']) or db.instrument(row['token'])
        if security:
            if not resolve:security=InstrumentRegistry.equity(None,security)
            original=row['symbol']
            original_mapping=row.get('native_mapping')
            row.update(entry(security))
            if original_mapping and security.get('provider')=='hyperliquid':row['native_mapping']=original_mapping
            row['symbol']=security['symbol'] if security['id'].startswith('equity:') and not db.resolve(original.removesuffix('.NS')) else original # Preserve saved symbols unless the official directory records a rename.
        else:row['token']='0'
        if 'timeframe' in row:
            try:
                validate_interval(row['timeframe'])
            except (ValueError, TypeError):
                row['recovered_interval'] = str(row['timeframe'])[:48]
                row['timeframe'] = '1d'


def quote_membership(db, registry, watchlist):
    saved = db.get('workspace')
    initialized = isinstance(saved, dict) and saved.get('watchlist_defaults_initialized')
    if not isinstance(saved, dict) or not saved:
        lists = nifty.defaults()
    elif not initialized:
        # Legacy defaults depend on the original profile and current directories.
        lists = normalize_workspace(db, registry, saved)['watchlists']
    else:
        lists = saved.get('watchlists') or []
    matches = [w for w in lists if w['id'] == watchlist]
    if not matches:
        raise HTTPException(404, 'Watchlist no longer exists.')
    if len(matches) > 1:
        raise HTTPException(422, 'Ambiguous Watchlist identity.')
    selected = matches[0]
    # Index membership is an atomic snapshot, including unavailable rows.
    if initialized and watchlist not in nifty.NAMES:
        with registry.workspace_reader() as (directory, resolve):
            restore_rows(directory, resolve, selected['items'])
    return Watchlist.model_validate(selected).model_dump()['items']


def normalize_workspace(db, registry, saved, *, hydrate_grid=False):
    if not isinstance(saved, dict) or not saved:
        saved = dict(default_workspace(db), watchlist=[], watchlists=nifty.defaults(),
                     active_watchlist='nifty-50', watchlist_defaults_initialized=True)
    defaults = default_workspace(db)
    if saved.get('layout') not in (1, 2, 4, 6, 8):
        saved['layout'] = 2
    raw_panes = saved.get('panes', []) if isinstance(saved.get('panes'), list) else []
    valid_ids = {str(x) for x in range(8)}
    existing = {}
    unassigned = []
    for p in raw_panes:
        if isinstance(p, dict):
            pid = str(p.get('id', ''))
            if pid in valid_ids and pid not in existing:
                existing[pid] = p
            else:
                unassigned.append(p)
    new_panes = []
    for i in range(8):
        sid = str(i)
        if sid in existing:
            new_panes.append(existing[sid])
        elif unassigned:
            p = unassigned.pop(0)
            p['id'] = sid
            new_panes.append(p)
        else:
            new_panes.append(defaults['panes'][i])
    saved['panes'] = new_panes
    initialize_lists = not saved.get('watchlist_defaults_initialized')
    if not isinstance(saved.get('watchlists'), list):
        saved['watchlists'] = []
    if initialize_lists and not saved['watchlists']:
        indices=registry.indices() if registry else []
        saved['watchlists']=[dict(id='indices',name='Indian Indices',items=[entry(r) for r in indices]),dict(id='stocks',name='Indian Stocks',items=defaults['watchlist']),dict(id='favourites',name='My Favourites',items=saved.get('watchlist',[]))]
        saved['active_watchlist']='stocks'
    # Complete the legacy default set before the first write in this schema.
    if registry and initialize_lists:
        for key,name in MARKETS:
            if any(w['id']==key or w.get('market')==key for w in saved['watchlists']):continue
            if len(saved['watchlists'])>=40:break
            from .market_router import selectable
            rows=[r for r in registry.globals() if r['category']==key and selectable(r)][:100] # Keep the original legacy seed size. Discovery exposes the full catalogue.
            saved['watchlists'].append(dict(id=key,name=name,market=key,items=[entry(r) for r in rows]))
        for w in saved['watchlists']:
            if w['id'] in dict(MARKETS):w.setdefault('market',w['id'] if w['id']!='favourites' else None)
    saved['watchlist_defaults_initialized'] = True
    # An index is an atomic, validated snapshot. Never rebind individual rows on GET.
    all_rows=saved['panes']+saved.get('watchlist',[])+[r for w in saved['watchlists'] if w['id'] not in nifty.NAMES for r in w['items']]
    restore_rows(db, registry.resolve if registry else None, all_rows)
    # Isolate incompatible preference IDs from a newer saved schema. Reading a
    # workspace never rewrites its on-disk record or drops unrelated panes.
    unavailable = list(saved.get('unavailable_interval_preferences', []))
    for key, limit in (('custom_intervals', 16), ('favorite_intervals', 26)):
        if key not in saved:
            continue
        accepted = []
        original = saved[key] if isinstance(saved[key], list) else [saved[key]]
        for value in original:
            try:
                validate_interval(value)
                registered = value in LEGACY or value in saved.get('custom_intervals', [])
                if key == 'favorite_intervals' and not registered:
                    raise ValueError('Unknown favorite')
                if value in accepted or key == 'custom_intervals' and value in LEGACY:
                    continue
                if len(accepted) >= limit:
                    raise ValueError('Too many interval preferences')
                accepted.append(value)
            except (ValueError, TypeError):
                label = value[:48] if isinstance(value, str) else '(invalid interval)'
                if label not in unavailable and len(unavailable) < 32:
                    unavailable.append(label)
        saved[key] = accepted
    saved['unavailable_interval_preferences'] = unavailable
    grid = GridPreferences.from_storage(saved.get('chart_grid', {}))
    saved['chart_grid'] = grid if grid is not None else GridPreferences()
    result=Workspace.model_validate(saved).model_dump()
    if registry and hydrate_grid:
        for card in result['chart_grid']['cards']:
            instrument = registry.resolve(card['canonical_id'])
            if instrument and instrument['canonical_id'] == card['canonical_id']:
                card['instrument'] = entry(instrument)
    for pane in result['panes']:
        for drawings in pane['drawing_sets'].values():
            for drawing in drawings:
                drawing['params']={k:v for k,v in drawing['params'].items() if v is not None}
                if 'levels' in drawing['params']:
                    drawing['params']['levels'] = workspace_fib_levels(drawing['params']['levels'])
    for preset in result.get('drawing_presets', []):
        fib = preset['appearance']['fib']
        if fib is not None:
            fib['levels'] = workspace_fib_levels(fib['levels'])
    return result

class FileData(BaseModel):
    name: str = Field(max_length=200)
    content: str = Field(max_length=86_000_000)
class ImportFiles(BaseModel):
    symbol: str | None = Field(default=None,max_length=60)
    files: list[FileData] = Field(min_length=1,max_length=40)

def decode_files(value):
    total=0;result=[]
    for file in value.files:
        try: content=base64.b64decode(file.content,validate=True)
        except ValueError: raise HTTPException(422,'Invalid file encoding') from None
        total+=len(content)
        if total>64_000_000: raise HTTPException(413,'Select up to 64 MB of official files at a time')
        result.append((file.name,content))
    return result

def create_app(data_dir=None,token=None,provider=None,hyperliquid_client=None,stream_connector=None):
    token=token or os.environ.get('IMT_TOKEN')
    if not token or len(token)<32: raise RuntimeError('A random local authentication token is required')
    directory=Path(data_dir or os.environ.get('IMT_DATA_DIR') or default_profile())
    secure_profile(directory)
    db=Database(directory/'terminal.sqlite3')
    resources=Path(getattr(sys,'_MEIPASS',Path(__file__).parent.parent))/'resources'
    bootstrap(db,resources)
    registry=InstrumentRegistry(db,resources)
    service=HistoryService(provider,db.get('history_preferences'))
    service.registry=registry
    if provider is None or hyperliquid_client is not None:
        from .providers.hyperliquid import HyperliquidClient,HyperliquidCatalogue,HyperliquidHistoricalProvider
        client=hyperliquid_client or HyperliquidClient(service.budget)
        catalogue=HyperliquidCatalogue(db,client)
        registry.hyperliquid=catalogue
        service.hyperliquid=HyperliquidHistoricalProvider(catalogue,client)
        service.router.hyperliquid=service.hyperliquid
    from .hyperliquid_stream import HyperliquidStreamManager,routes as stream_routes
    streams=HyperliquidStreamManager(service,registry,connector=stream_connector,enabled=provider is None or stream_connector is not None)
    service.streams=streams
    discovery=DiscoveryService(registry,service)
    screener=Screener(db,registry,service)
    alerts=AlertEngine(db,registry,service)
    quotes=WatchlistRefresh(db,registry,service,lambda:restore_workspace(db,registry),
                            membership=lambda key: quote_membership(db, registry, key))
    directory_lock=asyncio.Lock()
    @asynccontextmanager
    async def lifespan(app):
        task=asyncio.create_task(refresh_startup(db))
        alerts.start()
        try: yield
        finally:
            task.cancel()
            with suppress(asyncio.CancelledError): await task
            await alerts.close()
            await streams.close()
            await quotes.close()
            await screener.close()
            await discovery.close()
            await service.close()
    app=FastAPI(title='GLOBAL MARKET TERMINAL local service',lifespan=lifespan,docs_url=None,redoc_url=None,openapi_url=None)
    app.include_router(stream_routes(streams));app.state.streams=streams
    app.include_router(screener_routes(screener));app.state.screener=screener
    app.include_router(alert_routes(alerts));app.state.alerts=alerts
    app.include_router(flag_routes(db,registry))
    def restore_saved(saved):
        return normalize_workspace(db, registry, saved)

    lists = Watchlists(db,registry,restore_saved)
    app.include_router(watchlist_routes(lists))
    grant = nifty_delivery.APPROVED if provider is None else None
    lists.delivery = nifty_delivery.Delivery(lists, resources, grant)
    app.state.nifty = lists.delivery
    app.include_router(nifty.routes(lists))
    app.include_router(refresh_routes(quotes));app.state.quotes=quotes
    migration=MigrationService(db,registry,service);app.include_router(migration_routes(migration));app.state.migration=migration
    app.state.db=db;app.state.history=service;app.state.registry=registry;app.state.discovery=discovery
    app.add_middleware(TrustedHostMiddleware,allowed_hosts=['127.0.0.1','localhost','testserver'])
    @app.middleware('http')
    async def authorize(request:Request,call_next):
        if not hmac.compare_digest(request.headers.get('authorization',''),'Bearer '+token):
            return JSONResponse({'detail':'Local authentication required'},status_code=401)
        try: size=int(request.headers.get('content-length','0'))
        except ValueError: return JSONResponse({'detail':'Invalid content length'},status_code=400)
        if size>90_000_000: return JSONResponse({'detail':'Import is too large'},status_code=413)
        return await call_next(request)
    @app.exception_handler(ProviderError)
    async def provider_failure(request,error):
        code={'missing':404,'manual':409,'access':403,'range':422,'file':422,'busy':409,'rate':429,'pending':409,'policy':422}.get(error.kind,502)
        return JSONResponse({'detail':str(error),**error.structured()},status_code=code,
            headers={'Retry-After':str(error.retry_after)} if error.kind=='rate' else None)
    @app.get('/health')
    def health():
        return dict(status='ok',mode='DIRECT',nifty_delivery=lists.delivery.enabled(),
                    nifty_private_revision=nifty_private.generation(db),database='preferences only',instruments=db.count(),
            catalogue=db.get('catalogue',dict(source='Official NSE directory pending',updated=0,count=0,mainboard=0,sme=0)),
            catalogue_error=db.get('catalogue_error'),directory_loading=db.get('directory_loading',False),
            timezone='Asia/Kolkata',market_status='HISTORICAL',version='1.1.0-rc.12',api_version='1.0.0',provider=service.status())
    @app.get('/api/securities/search')
    @app.get('/instruments')
    def securities(q:str='',limit:int=60): return db.search(q,max(1,min(limit,200)))
    @app.get('/api/instruments/search')
    def search_instruments(q:str='',limit:int=60): return registry.search(q,max(1,min(limit,200)))
    @app.get('/api/instruments/discover')
    async def discover_instruments(q:str='',category:str='',exchange:str='',country:str='',limit:int=60,offset:int=0):
        return await discovery.search(q,category,exchange,country,max(1,min(limit,200)),max(0,min(offset,40000)))
    @app.get('/api/hyperliquid/catalogue')
    async def hyperliquid_catalogue(refresh:bool=False):
        catalogue=getattr(registry,'hyperliquid',None)
        if not catalogue:raise ProviderError('Hyperliquid metadata is unavailable in this offline profile.','pending')
        await catalogue.ensure(force=refresh)
        return catalogue.status()
    @app.get('/api/markets')
    def markets():return [dict(id=k,name=n) for k,n in MARKETS]
    @app.get('/api/indices')
    def indices(): return registry.indices()
    @app.post('/api/indicators/calculate')
    async def indicators(value:IndicatorRequest):
        return await asyncio.to_thread(IndicatorCalculator.calculate,[r.model_dump() for r in value.candles],[r.model_dump() for r in value.indicators],value.interval,value.timezone,dict(volume_unit=value.volume_unit,zero_volume_is_missing=value.zero_volume_is_missing),value.reference_context)
    @app.get('/api/studies/context')
    async def study_context(request:Request,symbol:str,interval:ChartInterval='1d',periods:str='1d',benchmark:str='',adjusted:bool=False,sessions:bool=True):
        from .reference_context import build_context
        if len(symbol)>300 or len(benchmark)>300 or len(periods)>20:raise HTTPException(422,'Reference request exceeds limits.')
        if benchmark=='yahoo:%5EINDIAVIX:NSE:index' and not registry.resolve(benchmark):await discovery.search('India VIX',category='indices')
        if set(periods.split(',') if periods else [])-{'1d','1w','1M'}:raise HTTPException(422,'Use daily, weekly or monthly reference periods.')
        task=asyncio.create_task(build_context(service,registry,symbol,interval,periods.split(',') if periods else [],benchmark,adjusted,sessions))
        try:
            while not task.done():
                if await request.is_disconnected():task.cancel();raise HTTPException(499,'Outdated reference request cancelled')
                await asyncio.wait({task},timeout=.1)
            return await task
        finally:
            if not task.done():
                task.cancel()
                with suppress(asyncio.CancelledError):await task
    @app.post('/api/securities/refresh')
    async def refresh_directory():
        if directory_lock.locked() or time.time()-db.get('refresh_attempt',0)<60:
            raise HTTPException(429,'Wait a minute before refreshing the NSE directory again.')
        db.put('refresh_attempt',time.time())
        async with directory_lock:
            db.put('directory_loading',True)
            try: result=await asyncio.to_thread(refresh,db)
            except Exception:
                db.put('catalogue_error','NSE directory download unavailable. Cached directory retained. Import both official CSV files in Settings.')
                raise HTTPException(503,db.get('catalogue_error')) from None
            finally: db.put('directory_loading',False)
        return result
    @app.post('/api/securities/import')
    async def import_directory(value:ImportFiles):
        files=decode_files(value)
        mapped={}
        for name,content in files:
            board='SME' if name.upper()=='SME_EQUITY_L.CSV' else 'MAINBOARD' if name.upper()=='EQUITY_L.CSV' else None
            if board is None: raise HTTPException(422,'Select official EQUITY_L.csv and SME_EQUITY_L.csv with their original filenames.')
            if board in mapped: raise HTTPException(422,'Select one mainboard and one SME directory file.')
            mapped[board]=content
        async with directory_lock:
            try: return await asyncio.to_thread(install_files,db,mapped)
            except (ValueError,UnicodeError) as e: raise HTTPException(422,str(e)) from None
    @app.get('/workspace')
    def workspace(): return restore_workspace(db,registry,hydrate_grid=True)
    @app.put('/workspace')
    def save_workspace(value:WorkspaceSave):
        with registry.workspace_reader() as (_, resolve):
            for row in [p.model_dump() for p in value.panes]+[r.model_dump() for r in value.watchlist]+[r.model_dump() for w in value.watchlists if w.id not in nifty.NAMES for r in w.items]:
                security=resolve(row.get('canonical_id')) or resolve(row.get('token')) or resolve(row.get('instrument_id')) or resolve(row.get('symbol'))
                if row['token']=='0': continue # Preserve unavailable old selections, visibly unavailable in chart.
                if security:
                    from .market_router import MarketDataRouter
                    MarketDataRouter.validate(row,allow_legacy=True)
                    if row.get('provider')!=security['provider'] or row.get('canonical_id') and row['canonical_id']!=security['canonical_id']:raise HTTPException(422,'Canonical provider identity cannot be changed by a preference save.')
                base_sym = security.get('base_symbol') if security else None
                allowed_symbols = {security['symbol'], security.get('yahoo_symbol'), security.get('base_symbol')} if security else set()
                allowed_symbols.discard(None)
                row_sym = row['symbol']
                symbol_valid = security and (row_sym in allowed_symbols or (base_sym and row_sym.split('-')[0] == base_sym))
                if not security or not symbol_valid or security['token']!=row['token'] or security['kind']!=row['kind']: raise HTTPException(422,'Instrument metadata changed. Search and select the instrument again.')
        with db.connect() as c:
            c.execute('BEGIN IMMEDIATE')
            raw=load_workspace(c)
            if value.watchlist_revision!=raw.get('watchlist_revision',0):raise HTTPException(409,'Watchlists changed. Reload the workspace before saving.')
            raw_grid=raw.get('chart_grid', {})
            old=normalize_for_write(raw,restore_saved)
            data=value.model_dump()
            validate_workspace_deletions(old,data)
            saved=persist_workspace(c,old,data,raw_grid=raw_grid)
        return {'saved':True,'watchlist_revision':saved['watchlist_revision']}
    @app.get('/api/provider/status')
    @app.get('/api/history/status')
    def status(): return service.status()
    @app.get('/api/performance')
    async def performance_status():
        # Sample counters directly. The regular history status also trims the cache.
        rest = service.hyperliquid.client.status() if hasattr(service, 'hyperliquid') else {}
        stream = streams.status()
        return dict(
            historyRequests=service.metrics['history_requests'],
            activeHistory=len(service.active_keys),
            queuedHistory=max(0, len(service.inflight)-len(service.active_keys)),
            historyConcurrency=service.config['concurrency'],
            historyCacheBytes=service.cache.bytes,
            yahooHistoryAttempts=service.metrics['provider_requests'],
            yahooCooldownSeconds=max(0, math.ceil(service.cooldown-time.monotonic())),
            hyperliquidRestRequests=rest.get('requests'),
            hyperliquidCandleRequests=rest.get('candle_requests'),
            hyperliquidCooldownSeconds=rest.get('cooldown_seconds'),
            hyperliquidWeightLimit=rest.get('weight_limit_per_minute'),
            streamState=stream['state'],
            streamConnections=stream['connection_count'],
            streamSubscriptions=stream['subscriptions'],
            streamConsumers=stream['consumers'],
            streamReconnects=stream['metrics']['reconnections'],
            historyError=bool(service.last_error),
            streamError=bool(stream['error']),
        )
    @app.get('/api/history')
    async def history(request:Request,symbol:str,interval:ChartInterval='1d',period:Literal['max']='max',start:str|None=None,end:str|None=None,
                      source:Literal['yahoo','nse','hyperliquid']='yahoo',refresh:bool=False,adjusted:bool=False,native_mapping:str='',priority:int=0):
        if priority not in (0,1):raise HTTPException(422,'Chart priority must be 0 or 1.')
        service.metrics['history_requests']+=1
        if symbol.startswith('hyperliquid:') and getattr(registry,'hyperliquid',None):await registry.hyperliquid.ensure()
        security=registry.resolve(symbol)
        if security and native_mapping and security.get('provider')=='hyperliquid':
            security={**security,'native_mapping':native_mapping}
        if not security: raise HTTPException(404,'Instrument unavailable. Search and select a current instrument; refresh the NSE directory if needed.')
        # Date validation is performed before creating any provider work.
        from datetime import datetime
        try:
            for d in (start,end):
                if d: datetime.strptime(d,'%Y-%m-%d')
        except ValueError: raise HTTPException(422,'Use dates in YYYY-MM-DD format.') from None
        work=asyncio.create_task(service.get(security,interval,start,end,source,refresh,adjusted,priority=priority))
        try:
            while not work.done():
                if await request.is_disconnected():
                    work.cancel()
                    raise HTTPException(499,'Outdated chart request cancelled')
                await asyncio.wait({work},timeout=0.1)
            # History already returns JSON-ready values, including the candle rows.
            return JSONResponse(await work)
        finally:
            if not work.done():
                work.cancel()
                with suppress(asyncio.CancelledError): await work
    @app.get('/api/history/refresh')
    async def incremental_history(request:Request,symbol:str,interval:ChartInterval='1d',start:str|None=None,end:str|None=None,adjusted:bool=False,automatic:bool=False,native_mapping:str=''):
        if symbol.startswith('hyperliquid:') and getattr(registry,'hyperliquid',None):await registry.hyperliquid.ensure()
        security=registry.resolve(symbol)
        if security and native_mapping and security.get('provider')=='hyperliquid':
            security={**security,'native_mapping':native_mapping}
        if not security:raise HTTPException(404,'Instrument identity is unavailable.')
        try:
            from datetime import datetime
            for value in (start,end):
                if value:datetime.strptime(value,'%Y-%m-%d')
            if start and end and start>end:raise ValueError()
        except ValueError:raise HTTPException(422,'Use an ordered date range in YYYY-MM-DD format.') from None
        service.metrics['history_requests']+=1
        work=asyncio.create_task(service.incremental(security,interval,start,end,adjusted,automatic))
        try:
            while not work.done():
                if await request.is_disconnected():
                    work.cancel();raise HTTPException(499,'Outdated chart refresh cancelled.')
                await asyncio.wait({work},timeout=0.1)
            return await work
        finally:
            if not work.done():
                work.cancel()
                with suppress(asyncio.CancelledError):await work
    @app.post('/api/nse/import')
    async def import_archive(value:ImportFiles):
        security=registry.resolve(value.symbol or '')
        if security and (security['kind']!='equity' or security['exchange']!='NSE'): raise HTTPException(422,'NSE equity bhavcopies do not contain index history.')
        if not security: raise HTTPException(404,'Select a current NSE equity before importing history.')
        return await service.import_nse(security,decode_files(value))
    @app.post('/api/cache/clear')
    def clear():
        service.clear()
        return {'cleared':True,'storage':'memory only'}
    @app.put('/api/history/preferences')
    def configure(value:CacheConfig):
        service.configure(value.model_dump());db.put('history_preferences',value.model_dump())
        return service.status()
    return app
