"""One public, read-only Hyperliquid socket per local application process."""
import asyncio,json,math,random,ssl,time
from collections import deque
from dataclasses import dataclass,field
import certifi
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed,ConnectionClosedOK
from websockets.protocol import CLOSED,OPEN
from fastapi import APIRouter
from pydantic import BaseModel,ConfigDict,Field
from .market_router import MarketDataRouter
from .providers.base import ProviderError
from .providers.hyperliquid import STREAM_INTERVALS as INTERVALS, normalize_candles
from .history import response
from .order_flow import BOOK_FEED, BOOK_STALE_SECONDS, FLOW_OWNER, TradeTape, decimal_text, market_decimal, normalize_book
WS_URL='wss://api.hyperliquid.xyz/ws'
SUSPEND_CLOSE_REASON='GMT suspended'

def subscription(feed,security,interval=''):
    if MarketDataRouter.validate(security)!='hyperliquid':raise ProviderError('Live feeds require verified Hyperliquid crypto.','policy')
    if feed=='candle' and interval in INTERVALS:return dict(type='candle',coin=security['native_id'],interval=interval)
    if feed in ('trades', BOOK_FEED) and not interval:return dict(type=feed,coin=security['native_id'])
    raise ProviderError('Only public candle, trade and order-book subscriptions are supported.','policy')
def wire(method,sub=None):
    if method=='ping' and sub is None:return {'method':'ping'}
    if method not in ('subscribe','unsubscribe') or not isinstance(sub,dict):raise ProviderError('Public subscription operation required.','policy')
    allowed={'type','coin','interval'} if sub.get('type')=='candle' else {'type','coin'} if sub.get('type') in ('trades', BOOK_FEED) else set()
    if not allowed or set(sub)!=allowed or not isinstance(sub.get('coin'),str) or not 0<len(sub['coin'])<=60 or sub.get('type')=='candle' and sub.get('interval') not in INTERVALS:raise ProviderError('Private or malformed subscription rejected.','policy')
    return dict(method=method,subscription=sub)
def feed_key(security,feed,interval=''):return security['canonical_id']+'|'+feed+'|'+interval

def normalize_trade(row,native,now_ms):
    if (not isinstance(row,dict) or row.get('coin')!=native or type(row.get('time')) is not int
            or not 0<row['time']<=now_ms+1000 or type(row.get('tid')) is not int or not 0<=row['tid']<2**53):
        raise ProviderError('Trade identity/timestamp rejected.','schema')
    price = market_decimal(row.get('px'))
    size = market_decimal(row.get('sz'),allow_zero=True)
    side = row.get('side')
    return dict(precision=min(10,max(0,-price.as_tuple().exponent)),price=float(price),
                time=row['time']/1000,time_ms=row['time'],tid=row['tid'],
                price_text=decimal_text(price),size_text=decimal_text(size),
                side=side if side in ('A','B') else None)


def trade_price(values,security,now):
    if not isinstance(values,list) or not 0<len(values)<=5000:raise ProviderError('Invalid public trades payload.','schema')
    now_ms = int(now*1000)
    return sorted((normalize_trade(row,security['native_id'],now_ms) for row in values),key=lambda row:row['time'])

CANDLE_REVISION_LIMIT = 64


@dataclass
class Feed:
    security:dict
    feed:str
    interval:str=''
    owners:set=field(default_factory=set)
    state:str='connecting'
    error:str|None=None
    received_at:float=0
    market_time:float|None=None
    candle:dict|None=None
    trades_count:int|None=None
    quote:dict|None=None
    book:dict|None=None
    tape:TradeTape|None=None
    version:int=0
    reset:dict|None=None
    reset_version:int=0
    reconciling:bool=False
    reconcile_at:float=0
    reconcile_task:object=None
    precision:int=0
    blocked:bool=False
    pending:dict|None=None
    pending_received_at:float=0
    previous_trades:int|None=None
    candle_revisions:dict=field(default_factory=dict)  # time -> (published version, candle)
    last_commit:float=0
    seen:deque=field(default_factory=lambda:deque(maxlen=256))
    def sub(self):return subscription(self.feed,self.security,self.interval)

class HyperliquidStreamManager:
    LIMIT=108
    def __init__(self,history,registry,connector=None,enabled=True,clock=time.time,jitter=random.random):
        self.history=history;self.registry=registry;self.enabled=enabled and hasattr(history,'hyperliquid');self.connector=connector or self.open_socket;self.clock=clock;self.jitter=jitter
        self.feeds={};self.task=None;self.socket=None;self.sent={};self.state='idle' if self.enabled else 'disabled';self.error=None;self.paused=False;self.closed=False;self.wake=asyncio.Event();self.changed=asyncio.Event();self.version=0;self.last_client=clock();self.last_message=0.;self.last_pong=0.;self.last_metadata_check=0.;self.plan_lock=asyncio.Lock();self.outgoing=deque();self.last_send=0.;self.generation=0;self.reconnect_floor=0
        self.suspend_close=None  # (connection generation, GMT started the close)
        self.client_consumers=[];self.alert_consumers=[];self.alert_allocation={};self.consumer_lock=asyncio.Lock();self.listeners=set()
        self.order_flow = dict(identity=None, state='inactive')
        self.metrics=dict(connections=0,reconnections=0,sent_subscribe=0,sent_unsubscribe=0,received=0,rejected=0,duplicates=0,out_of_order=0,candle_updates=0,candle_appends=0,trade_updates=0,reconciliations=0,coalesced=0)
    async def open_socket(self):
        return await connect(WS_URL,ssl=ssl.create_default_context(cafile=certifi.where()),open_timeout=20,close_timeout=5,ping_interval=None,max_size=2_000_000,max_queue=16,proxy=None)
    def publish(self,f=None):
        self.version+=1
        if f:f.version=self.version
        old=self.changed;self.changed=asyncio.Event();old.set()
    def status(self):
        return dict(enabled=self.enabled,state=self.state,error=self.error,connection_count=1 if self.socket else 0,subscriptions=len(self.feeds),limit=self.LIMIT,consumers=sum(len(f.owners) for f in self.feeds.values()),paused=self.paused,generation=self.generation,version=self.version,metrics=self.metrics.copy(),storage='bounded memory only',public_feeds=['candle','trades',BOOK_FEED],streaming=self.enabled,alert_feed_limit=32,alert_allocation=self.alert_allocation.copy(),order_flow=self.order_flow.copy())
    def healthy(self,security,interval):
        f=self.feeds.get(feed_key(security,'candle',interval));return bool(f and f.state=='live' and self.state=='connected' and not f.reconciling and self.clock()-f.received_at<75)
    def observe(self,key,kind,value):
        for fn in tuple(self.listeners):fn(key,kind,value)
    def allocate(self,clients,alerts):
        keys={(i['identity'],i['feed'],i.get('interval','')) for i in clients};extra=set();chosen=[];allocation={}
        for item in alerts:
            key=(item['identity'],item['feed'],item.get('interval',''))
            permitted=key in keys or key in extra or len(extra-keys)<32 and len(keys|extra)<self.LIMIT
            allocation[item['owner']]='stream' if permitted else 'bounded_rest'
            if permitted:chosen.append(item);extra.add(key)
        return clients+chosen,allocation
    def consumer_plan(self, clients, alerts):
        regular = [item for item in clients if item['owner'] != FLOW_OWNER]
        flow = [item for item in clients if item['owner'] == FLOW_OWNER]
        combined, allocation = self.allocate(regular, alerts)
        flow_status = dict(identity=None, state='inactive')
        if flow:
            keys = {(item['identity'], item['feed'], item.get('interval','')) for item in combined + flow}
            allowed = len(keys) <= self.LIMIT
            flow_status = dict(identity=flow[0]['identity'], state='active' if allowed else 'limited')
            if allowed:
                combined += flow
        return combined, allocation, flow_status

    async def plan(self,items):
        flow = [item for item in items if item['owner'] == FLOW_OWNER]
        if len(items)-len(flow)>self.LIMIT or any(i['owner'].startswith('alert:') for i in items):raise ProviderError('Interactive consumers cannot claim backend alert ownership.','limit')
        if (any(item['feed']==BOOK_FEED and item['owner']!=FLOW_OWNER for item in items)
                or any(item['feed'] not in ('trades', BOOK_FEED) or item.get('interval') for item in flow)
                or len({(item['identity'],item.get('native_mapping','')) for item in flow}) > 1
                or len(flow) != len({item['feed'] for item in flow})):
            raise ProviderError('Order Flow can observe one public market at a time.','policy')
        if len({(i['identity'],i.get('interval','')) for i in items if i['feed']=='candle'})>8:raise ProviderError('At most eight interactive chart feeds.','limit')
        async with self.consumer_lock:
            combined,allocation,flow_status=self.consumer_plan(items,self.alert_consumers)
            await self._apply_plan(combined)
            self.client_consumers=list(items);self.alert_allocation=allocation
            self.order_flow=flow_status
            return self.status()
    async def set_alerts(self,items):
        if self.closed:return
        async with self.consumer_lock:
            combined,allocation,flow_status=self.consumer_plan(self.client_consumers,items)
            await self._apply_plan(combined);self.alert_consumers=list(items);self.alert_allocation=allocation
            self.order_flow=flow_status
            return allocation.copy()
    async def _apply_plan(self,items):
        if not self.enabled:return self.status()
        async with self.plan_lock:
            if items:await self.registry.hyperliquid.ensure()
            proposed={};chart_owners=set();trade_owners=set()
            for item in items:
                sec=self.registry.resolve(item['identity'])
                if not sec:raise ProviderError('Select an officially verified crypto identity for streaming.','missing')
                sec=await self.registry.hyperliquid.validate({**sec,'native_mapping':item.get('native_mapping') or sec.get('native_mapping','')})
                sub=subscription(item['feed'],sec,item.get('interval',''));key=feed_key(sec,item['feed'],item.get('interval',''))
                if item['owner'] != FLOW_OWNER and not item['owner'].startswith('alert:'):(chart_owners if item['feed']=='candle' else trade_owners).add(item['owner'])
                if key not in proposed:proposed[key]=Feed(sec,item['feed'],item.get('interval',''))
                proposed[key].owners.add(item['owner'])
            if len(chart_owners)>8 or len(trade_owners)>1  or len(proposed)>self.LIMIT:raise ProviderError('Live limit: eight chart owners and one selected watchlist, up to 100 rows.','limit')
            native_feeds={}
            for key,f in proposed.items():
                native=json.dumps(f.sub(),sort_keys=True)
                if native in native_feeds and native_feeds[native]!=key:raise ProviderError('Official native feed identifier is ambiguous across canonical markets.','identity')
                native_feeds[native]=key
            for key,f in proposed.items():
                old=self.feeds.get(key)
                if old and old.security['native_mapping']==f.security['native_mapping']:
                    added=f.owners-old.owners;old.owners=f.owners;proposed[key]=old
                    if added and old.feed=='candle':self.queue_reconcile(key,old,force=False)
            for key,f in self.feeds.items():
                if key not in proposed and f.reconcile_task:f.reconcile_task.cancel()
            self.feeds=proposed
            for key,f in self.feeds.items():
                if f.feed == 'trades' and FLOW_OWNER in f.owners and f.tape is None:
                    f.tape = TradeTape(self.version + 1, int(self.clock()*1000))
                    self.publish(f)
                elif f.tape is not None and FLOW_OWNER not in f.owners:
                    f.tape = None
                    self.publish(f)
                if not f.version:
                    self.publish(f)
                    if f.feed=='candle':self.queue_reconcile(key,f,force=False)
            self.last_client=self.clock();self.publish();self.wake.set()
            if self.feeds and (self.task is None or self.task.done()):self.task=asyncio.create_task(self.run())
            return self.status()
    async def lifecycle(self,suspended):
        if suspended and not self.paused:
            for feed in self.feeds.values():
                if feed.tape is not None:
                    feed.tape.last_gap_ms = int(self.clock()*1000)
                    self.publish(feed)
        self.paused=suspended
        socket=self.socket
        start_close=False
        if suspended and socket is not None:
            if self.suspend_close is None:
                start_close=socket.protocol.state is OPEN
                self.suspend_close=(self.generation,start_close)
            if self.state=='connected':self.state='suspended'
        self.publish();self.wake.set()
        if start_close:await socket.close(reason=SUSPEND_CLOSE_REASON)
    async def events(self,cursor=0,wait=20):
        self.last_client=self.clock()
        if cursor>=self.version:
            event=self.changed
            try:await asyncio.wait_for(event.wait(),min(20,max(0,wait)))
            except TimeoutError:pass
        if wait>0:await asyncio.sleep(.2)
        for key,f in list(self.feeds.items()):
            if f.pending:
                raw=f.pending;f.pending=None;self.apply_candle(key,f,raw,flush=True,observed_at=f.pending_received_at)
        now=self.clock();now_ms=int(now*1000);feeds=[]
        for key,f in self.feeds.items():
            if f.tape is not None and f.tape.trim(now_ms):
                self.publish(f)
            if f.version<=cursor and cursor>0:continue
            state=f.state
            if state=='live' and now-f.received_at>=(BOOK_STALE_SECONDS if f.feed==BOOK_FEED else 75):state='stale'
            row=dict(key=key,identity=f.security['canonical_id'],feed=f.feed,interval=f.interval,state=state,error=f.error,received_at=f.received_at,market_time=f.market_time,precision=f.precision,refs=len(f.owners),version=f.version,generation=self.generation,native_mapping=f.security['native_mapping'])
            if f.quote:row['quote']=dict(f.quote)
            if f.reset and f.reset_version>cursor:row['history']=f.reset
            if f.candle:
                row['candle']=f.candle
                row['candle_revisions']=[bar for _,(version,bar) in sorted(f.candle_revisions.items()) if version>cursor]
            if f.book is not None:row['book']=f.book
            if f.tape is not None:row['tape']=f.tape.frame(cursor,now_ms)
            feeds.append(row)
        return dict(cursor=self.version,status=self.status(),feeds=feeds)
    async def send(self,method,sub=None):
        body=wire(method,sub)
        now=self.clock()
        while self.outgoing and now-self.outgoing[0]>=60:self.outgoing.popleft()
        if len(self.outgoing)>=240:
            self.state='limited';self.error='Conservative WebSocket message allowance reached; waiting.';self.publish();await asyncio.sleep(max(.1,60-(now-self.outgoing[0])));self.state='connected';self.error=None;self.publish()
        delay=max(0,.05-(self.clock()-self.last_send))
        if delay:await asyncio.sleep(delay)
        if not self.socket:raise ConnectionError('Socket closed')
        await self.socket.send(json.dumps(body));self.last_send=self.clock();self.outgoing.append(self.last_send)
        if method in ('subscribe','unsubscribe'):self.metrics['sent_'+method]+=1
    def queue_reconcile(self,key,f,force=True):
        if f.feed!='candle' or f.reconciling or force and self.clock()<f.reconcile_at:return
        f.reconciling=True;f.state='reconciling';self.publish(f)
        async def work():
            try:
                old=self.history.cache.get(self.history.key(f.security,interval=f.interval))
                if old and old.metadata.get('native_mapping')!=f.security['native_mapping']:old=None
                if old is None or force or self.clock()-max(old.fetched_at,old.metadata.get('stream_received_at') or 0)>2:
                    size=INTERVALS[f.interval];recent=bool(old and self.clock()-old.candles[-1]['time']<=size*3)
                    async def load():
                        data=await self.history.hyperliquid.fetch(f.security,f.interval,recent=recent)
                        if old and recent:
                            merged={r['time']:r for r in old.candles};merged.update({r['time']:r for r in data.candles});data.candles=[merged[t] for t in sorted(merged)][-5000:]
                        return data
                    old,_=await self.history.daily(f.security,force=True,interval=f.interval,loader=load)
                    self.metrics['reconciliations']+=1
                if key not in self.feeds or self.feeds[key] is not f:return
                f.candle_revisions.clear()
                f.previous_trades=None
                f.pending=None
                f.candle=dict(old.candles[-1]);f.trades_count=None
                f.reset=response(old,f.interval,security=f.security,cached=True);f.reconcile_at=self.clock();f.error=None
                f.state='connecting' # A REST success alone is not proof of a live feed.
                self.publish(f);f.reset_version=f.version
            except ProviderError as e:
                f.error=str(e);f.state='unavailable' if e.kind in ('access','missing','policy','identity') else 'stale';f.reconcile_at=self.clock()+max(60,e.retry_after);self.publish(f)
            finally:f.reconciling=False
        f.reconcile_task=asyncio.create_task(work());f.reconcile_task.add_done_callback(lambda t:t.exception() if not t.cancelled() else None)
    def record_candle_revision(self,f,data,candle):
        self.publish(f)
        f.candle_revisions[candle['time']] = (f.version,candle)
        if len(f.candle_revisions)>CANDLE_REVISION_LIMIT:
            # Slow readers resume from the actual bounded in-memory history.
            f.reset=response(data,f.interval,security=f.security,cached=True)
            f.reset_version=f.version
            f.candle_revisions.clear()

    def apply_candle(self,key,f,raw,flush=False,observed_at=None):
        if observed_at is None:observed_at=self.clock()
        rows,precision=normalize_candles(raw if isinstance(raw,list) else [raw],f.security,f.interval,observed_at)
        for candle in rows:
            supplied=next(r for r in (raw if isinstance(raw,list) else [raw]) if r['t']//1000==candle['time']);n=supplied.get('n')
            if type(n) is not int or n<0:raise ProviderError('Invalid candle trade counter.','schema')
            if f.reconciling:return # REST baseline will be followed by another provider revision.
            old=f.candle
            if f.pending and candle['time']!=f.pending['t']//1000:
                pending=f.pending;f.pending=None;self.apply_candle(key,f,pending,flush=True,observed_at=f.pending_received_at);old=f.candle
            if f.pending and candle['time']==f.pending['t']//1000 and n<f.pending['n']:
                self.metrics['out_of_order']+=1;continue
            if old and candle['time']<old['time']:
                data=self.history.cache.get(self.history.key(f.security,interval=f.interval))
                prior=data.candles[-2] if data and len(data.candles)>=2 else None
                # Accept only a provable final revision of the immediately
                # preceding tracked bar; an older/replayed trade cannot regress it.
                if (not prior or prior['time']!=candle['time'] or not candle['complete']
                        or f.previous_trades is None or n<f.previous_trades
                        or candle['open']!=prior['open'] or candle['volume']<prior['volume']
                        or candle['high']<prior['high'] or candle['low']>prior['low']
                        or (n==f.previous_trades and any(candle[k]!=prior[k] for k in ('close','volume','high','low')))):
                    self.metrics['out_of_order']+=1
                    continue
                if candle==prior:
                    self.metrics['duplicates']+=1
                    continue
                data.candles=[*data.candles[:-2],candle,data.candles[-1]]
                f.previous_trades=n
                self.metrics['candle_updates']+=1
                self.record_candle_revision(f,data,candle)
                continue
            if old and candle==old:
                self.metrics['duplicates']+=1;f.received_at=self.clock()
                state='live' if candle['end_time']>=self.clock()-90 else 'stale'
                if f.state!=state:f.state=state;self.publish(f)
                continue
            if old and candle['time']==old['time']:
                if f.trades_count is not None and n<f.trades_count or candle['volume']<old['volume'] or candle['high']<old['high'] or candle['low']>old['low']:
                    self.metrics['out_of_order']+=1
                    if self.clock()>=f.reconcile_at+60:self.queue_reconcile(key,f)
                    continue
            if old and candle['time']>old['time']+INTERVALS[f.interval]:
                self.metrics['out_of_order']+=1
                if self.clock()>=f.reconcile_at+5:self.queue_reconcile(key,f)
                elif f.state!='stale':f.state='stale';self.publish(f)
                continue
            if not flush and self.clock()-f.last_commit<.25:
                f.pending_received_at=observed_at
                f.pending=supplied;self.metrics['coalesced']+=1;continue
            f.last_commit=self.clock()
            cache_key=self.history.key(f.security,interval=f.interval);data=self.history.cache.get(cache_key)
            if data is None:self.queue_reconcile(key,f);return
            if candle['time']<data.candles[-1]['time']:self.metrics['out_of_order']+=1;continue
            # A committed revision supersedes the queued update for this candle.
            if f.pending and candle['time'] == f.pending['t'] // 1000:
                f.pending = None
            data.candles=(data.candles[:-1]+[candle]) if candle['time']==data.candles[-1]['time'] else (data.candles+[candle])[-5000:]
            f.precision=max(f.precision,precision);data.metadata['precision']=max(data.metadata.get('precision',0),f.precision)
            data.metadata['stream_received_at']=self.clock();self.history.cache.put(cache_key,data)
            self.metrics['candle_appends' if old and candle['time']>old['time'] else 'candle_updates']+=1
            if old and old['time']!=candle['time']:f.previous_trades=f.trades_count
            f.candle=candle;f.trades_count=n;f.received_at=self.clock();f.market_time=None;f.state='live' if candle['end_time']>=self.clock()-90 else 'stale';f.error=None;self.record_candle_revision(f,data,candle);self.observe(key,'candle',candle)
    def receive(self,message,generation=None):
        if generation is not None and generation != self.generation:
            return
        if not isinstance(message,dict) or not isinstance(message.get('channel'),str):raise ProviderError('Malformed public stream envelope.','schema')
        channel=message['channel'];data=message.get('data');self.metrics['received']+=1;self.last_message=self.clock()
        if channel=='pong':self.last_pong=self.clock();return
        if channel=='subscriptionResponse':
            if not isinstance(data,dict):raise ProviderError('Invalid subscription acknowledgement.','schema')
            wire(data.get('method'),data.get('subscription'));return
        if channel=='error':self.reconnect_floor=60;raise ConnectionError('Public WebSocket rejected a subscription; retry is delayed.')
        if channel not in ('candle','trades',BOOK_FEED):raise ProviderError('Unrequested stream channel rejected.','policy')
        first=data[0] if isinstance(data,list) and data else data
        if not isinstance(first,dict):raise ProviderError('Invalid public stream data.','schema')
        native=first.get('s') if channel=='candle' else first.get('coin');interval=first.get('i','') if channel=='candle' else ''
        matches=[(key,f) for key,f in self.feeds.items() if not f.blocked and f.feed==channel and f.security['native_id']==native and f.interval==interval]
        if len(matches)!=1:return # Unsubscribed/stale socket messages cannot create instruments.
        key,f=matches[0]
        if channel=='candle':self.apply_candle(key,f,data);return
        now = self.clock()
        now_ms = int(now*1000)
        if channel == BOOK_FEED:
            if not isinstance(data, dict):
                raise ProviderError('Invalid public order-book snapshot.', 'schema')
            try:
                book = normalize_book(data,native,now_ms)
            except ProviderError as error:
                f.state='stale';f.error=str(error);self.publish(f)
                raise
            if f.book is not None and book['time_ms'] < f.book['time_ms']:
                self.metrics['out_of_order'] += 1
                return
            f.book=book;f.received_at=now;f.market_time=book['time_ms']/1000
            f.state='live' if now-f.market_time<BOOK_STALE_SECONDS else 'stale'
            f.error=None;self.publish(f)
            return
        try:
            values=trade_price(data,f.security,now)
        except ProviderError:
            if f.tape is not None:
                f.tape.last_gap_ms=now_ms
                # Quotes retain the existing whole-batch validation. The tape can
                # retain verified prints from the batch alongside a visible gap.
                if isinstance(data,list) and 0<len(data)<=5000:
                    for raw in data:
                        try:
                            event=normalize_trade(raw,native,now_ms)
                        except ProviderError:
                            continue
                        f.tape.append(event,self.version+1,now_ms)
                self.publish(f)
            raise
        for q in values:
            tape_updated = f.tape is not None and f.tape.append(q,self.version+1,now_ms)
            identity=(q['time'],q['tid'])
            if identity in f.seen or (f.market_time is not None and q['time']<f.market_time):
                self.metrics['duplicates' if identity in f.seen else 'out_of_order']+=1
                if tape_updated:self.publish(f)
                continue
            f.seen.append(identity);f.market_time=q['time'];f.received_at=self.clock();f.state='live' if self.clock()-q['time']<90 else 'stale';f.error=None
            f.quote=dict(price=q['price'],previous_close=None,absolute_change=None,change=None,volume=None,currency=f.security['quote_asset'],timezone='UTC',precision=q['precision'],data_time=q['time'],timestamp_kind='provider_trade_time',latest_bar_time=q['time'],last_completed_bar_time=None,fetched_at=f.received_at,received_at=f.received_at,source='HYPERLIQUID',trade_id=q['tid'],session=dict(state='open',reliable=True,basis='Public crypto trades'),notice='Actual public trade price; no previous-close/24-hour reference supplied by this feed.')
            self.metrics['trade_updates']+=1;self.publish(f);self.observe(key,'trades',dict(f.quote))
    async def run(self):
        failures=0;last_connection=0.
        while not self.closed:
            if not self.feeds or self.paused:
                self.state='suspended' if self.paused else 'idle';self.publish()
                if not self.feeds:return
                self.wake.clear();await self.wake.wait();continue
            delay=max(0,2-(self.clock()-last_connection))
            if delay:await asyncio.sleep(delay)
            if self.closed or not self.feeds or self.paused:continue
            w=r=socket=None
            lifecycle_close=False
            try:
                self.state='connecting';self.error=None;self.publish();last_connection=self.clock()
                socket=await self.connector()
                self.socket=socket;self.metrics['connections']+=1
                if self.generation:self.metrics['reconnections']+=1
                self.generation+=1;generation=self.generation;self.sent={}
                if self.paused:
                    await self.lifecycle(True)
                else:
                    self.state='connected';self.last_message=self.clock();self.publish()
                    for key,f in self.feeds.items():
                        if generation>1 and f.feed=='candle':
                            f.pending=None
                            f.candle=None
                            f.reset=None
                            f.candle_revisions.clear()
                            f.previous_trades=None
                        f.state='connecting';self.publish(f)
                        if f.feed=='candle':self.queue_reconcile(key,f,force=generation>1)
                async def writer():
                    while not self.closed and self.feeds and not self.paused and self.suspend_close is None:
                        for key,sub in list(self.sent.items()):
                            current = self.feeds.get(key)
                            if current is None or sub != current.sub():await self.send('unsubscribe',sub);self.sent.pop(key,None)
                        for key,f in list(self.feeds.items()):
                            if key not in self.sent and key in self.feeds and not f.blocked:await self.send('subscribe',f.sub());self.sent[key]=f.sub()
                        if self.clock()-self.last_message>25:await self.send('ping')
                        if self.clock()-self.last_message>55:raise ConnectionError('Public heartbeat timed out')
                        if self.clock()-self.last_client>65:
                            await self.plan([])
                            if not self.feeds:return
                        if not self.registry.hyperliquid.fresh() and self.clock()-self.last_metadata_check>60:
                            self.last_metadata_check=self.clock();await self.registry.hyperliquid.ensure()
                            for key,f in list(self.feeds.items()):
                                try:await self.registry.hyperliquid.validate(f.security)
                                except ProviderError as e:f.blocked=True;f.state='unavailable';f.error=str(e);self.publish(f);await self.send('unsubscribe',f.sub());self.sent.pop(key,None)
                        for key,f in self.feeds.items():
                            stale_after=BOOK_STALE_SECONDS if f.feed==BOOK_FEED else 75
                            if self.clock()-max(last_connection,f.received_at)>stale_after and f.state in ('connecting','live'):f.state='stale';self.publish(f)
                            if f.feed=='candle' and not f.blocked and f.state in ('stale','unavailable') and not f.reconciling and self.clock()>f.reconcile_at+60:self.queue_reconcile(key,f)
                        self.wake.clear()
                        try:await asyncio.wait_for(self.wake.wait(),1)
                        except TimeoutError:pass
                    if self.suspend_close is not None:return
                    for sub in list(self.sent.values()):
                        if self.closed and len(self.outgoing)>=240:break
                        await self.send('unsubscribe',sub)
                async def reader():
                    bad=0
                    async for raw in socket:
                        try:
                            message=json.loads(raw,parse_constant=lambda _:(_ for _ in ()).throw(ValueError()))
                            self.receive(message,generation);bad=0
                        except (ProviderError,ValueError,TypeError,OverflowError):
                            self.metrics['rejected']+=1;bad+=1
                            if bad>=10:self.reconnect_floor=60;raise ConnectionError('Repeated malformed public payloads')
                w=asyncio.create_task(writer());r=asyncio.create_task(reader())
                await asyncio.wait({w,r},return_when=asyncio.FIRST_COMPLETED)
                for t in (w,r):
                    if not t.done():t.cancel()
                results=await asyncio.gather(w,r,return_exceptions=True)
                suspended_connection=self.suspend_close
                if suspended_connection is not None:
                    # Socket evidence survives cancellation of a reader that hasn't delivered its error.
                    protocol=socket.protocol
                    if protocol.state is not CLOSED:await socket.close()
                    lifecycle_close=(
                        suspended_connection==(generation,True)
                        and protocol.state is CLOSED
                        and protocol.close_rcvd_then_sent is False
                        and isinstance(protocol.close_exc,ConnectionClosedOK)
                        and protocol.close_sent.reason==SUSPEND_CLOSE_REASON
                        and protocol.close_rcvd==protocol.close_sent
                        and protocol.parser_exc is None and socket.recv_exc is None
                    )
                # Give an already reported provider error precedence over a socket closing alongside it.
                errors=sorted((result for result in results if isinstance(result,Exception)),
                              key=lambda error:isinstance(error,ConnectionClosed))
                for error in errors:
                    if not (lifecycle_close and isinstance(error,ConnectionClosedOK)):raise error
                if not lifecycle_close and (suspended_connection is not None or not r.cancelled()):
                    raise ConnectionError('Public WebSocket disconnected')
                if not lifecycle_close:failures=0
            except asyncio.CancelledError:break
            except Exception as e:
                lifecycle_close=False
                if self.clock()-last_connection>30:failures=0
                self.state='disconnected';self.error=str(e)[:220];failures=min(failures+1,8)
                if isinstance(e,ProviderError) and e.kind in ('rate','access','identity','policy'):self.reconnect_floor=max(self.reconnect_floor,e.retry_after,300 if e.kind=='access' else 60)
                status=getattr(getattr(e,'response',None),'status_code',None)
                if status in (401,403,429):
                    retry=getattr(getattr(e,'response',None),'headers',{}).get('Retry-After','60')
                    try:retry=max(60,math.ceil(float(retry)))
                    except (ValueError,TypeError,OverflowError):
                        try:
                            from email.utils import parsedate_to_datetime
                            retry=max(60,math.ceil(parsedate_to_datetime(retry).timestamp()-self.clock()))
                        except (ValueError,TypeError):retry=60
                    self.reconnect_floor=max(self.reconnect_floor,retry,300 if status!=429 else 60)
                if self.reconnect_floor>=60:self.state='limited'
                for f in self.feeds.values():
                    f.state='disconnected'
                    if f.tape is not None:
                        f.tape.last_gap_ms=int(self.clock()*1000)
                    self.publish(f)
                self.publish()
            finally:
                for t in (w,r):
                    if t and not t.done():t.cancel()
                await asyncio.gather(*[t for t in (w,r) if t],return_exceptions=True)
                if socket is not None:
                    try:
                        if socket.protocol.state is not CLOSED:await socket.close()
                    finally:
                        self.socket=None;self.suspend_close=None
                self.sent={}
            if self.closed or not self.feeds:break
            # This socket was closed by suspend. Keep connection spacing and any
            # existing provider floor; only errors enter the failure backoff.
            if lifecycle_close and not self.reconnect_floor:
                self.state='suspended' if self.paused else 'connecting';self.publish()
                continue
            delay=max(self.reconnect_floor,min(120,2**max(1,failures)))+self.jitter()*2
            self.reconnect_floor=0
            # Sleep/wake and unsubscribe may stop a retry, never accelerate a failed retry.
            await asyncio.sleep(delay)
        self.state='closed' if self.closed else 'idle';self.publish()
    async def close(self):
        self.closed=True;self.wake.set()
        # The writer alone sends unsubscriptions. Closing a socket also removes
        # every server subscription when a rate limit prevents a graceful drain.
        if self.task and not self.task.done():
            if self.socket:
                try:await asyncio.wait_for(asyncio.shield(self.task),6)
                except TimeoutError:self.task.cancel()
            else:self.task.cancel()
            await asyncio.gather(self.task,return_exceptions=True)
        if self.socket:await self.socket.close();self.socket=None
        tasks=[f.reconcile_task for f in self.feeds.values() if f.reconcile_task]
        for t in tasks:t.cancel()
        await asyncio.gather(*tasks,return_exceptions=True)
        self.feeds.clear();self.client_consumers.clear();self.alert_consumers.clear();self.listeners.clear();self.sent.clear();self.state='closed';self.publish()

class Consumer(BaseModel):
    model_config=ConfigDict(extra='forbid')
    owner:str=Field(min_length=1,max_length=100)
    identity:str=Field(min_length=1,max_length=180)
    native_mapping:str=Field(default='',max_length=64)
    feed:str
    interval:str=''
class Plan(BaseModel):
    model_config=ConfigDict(extra='forbid')
    consumers:list[Consumer]=Field(max_length=110)
class Lifecycle(BaseModel):
    suspended:bool

def routes(manager):
    router=APIRouter()
    @router.get('/api/streams/status')
    async def status():return manager.status()
    @router.put('/api/streams/consumers')
    async def plan(value:Plan):return await manager.plan([r.model_dump() for r in value.consumers])
    @router.get('/api/streams/events')
    async def events(cursor:int=0,wait:float=20):return await manager.events(cursor,wait)
    @router.post('/api/streams/lifecycle')
    async def lifecycle(value:Lifecycle):await manager.lifecycle(value.suspended);return manager.status()
    return router
