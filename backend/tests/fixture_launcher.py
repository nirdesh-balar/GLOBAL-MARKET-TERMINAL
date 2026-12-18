import json,socket,sys,time,os
from pathlib import Path
from datetime import datetime,timedelta
from zoneinfo import ZoneInfo
import uvicorn
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from app.main import create_app
from app.parent_lifetime import watch_parent
from app.history import aggregate_daily
from app.providers.base import History,ProviderError
from fixtures import FixtureProvider
class UIFixture(FixtureProvider):
 def fetch_quote(self,security):
  result=self.fetch(security,'1d');result.candles=result.candles[-5:];return result
 def fetch_recent(self,security,interval):
  result=self.fetch(security,interval);result.candles=result.candles[-10:]
  if os.environ.get('IMT_REFRESH_UI')=='1' and result.candles:
   last=result.candles[-1];step={'1m':60,'5m':300,'15m':900,'30m':1800,'1h':3600,'1w':7*86400,'1M':32*86400}.get(interval,86400)
   result.candles[-1]=dict(last,close=last['close']+.1)
   next_time=last['time']+step
   if interval in ('1m','5m','15m','30m','1h') and security.get('exchange') in ('NSE','BSE'):
    zone=ZoneInfo(security.get('timezone','Asia/Kolkata'));stamp=datetime.fromtimestamp(next_time,zone)
    if stamp.hour*60+stamp.minute>=930:
     day=stamp.date()+timedelta(days=1)
     while day.weekday()>4:day+=timedelta(days=1)
     next_time=int((datetime.combine(day,datetime.min.time(),zone)+timedelta(hours=9,minutes=15)).timestamp())
   result.candles.append(dict(last,time=next_time))
  return result
 def fetch(self,security,interval):
  self.calls+=1;time.sleep(.12)
  if security['base_symbol']=='RKFAL':raise ProviderError('Yahoo has no available history. TEST FIXTURE error for manual NSE fallback.','missing')
  rows=self.rows;periods=[]
  if os.environ.get('IMT_E3B_UI')=='1':
   from custom_ui_fixtures import daily_rows
   rows=daily_rows(security)
   if os.environ.get('IMT_VOLUME_CANDLES_UI')=='1' and security.get('base_symbol')=='ICICIBANK' and interval=='1d':
    # A reproducible width comparison with interleaved light/heavy activity.
    volumes=(1000,60,420,800,190,0,None,650)
    rows=[dict(row,volume=volumes[i%len(volumes)],close=row['open']+(-1 if i%3==0 else 1)) for i,row in enumerate(rows)]
  if interval in ('1w','1M'):rows=aggregate_daily(rows,interval)
  if interval in ('1m','2m','5m','15m','30m','1h'):
   rows=[];minutes={'1m':1,'2m':2,'5m':5,'15m':15,'30m':30,'1h':60}[interval]
   zone=ZoneInfo(security.get('timezone','Asia/Kolkata'));now=datetime.now(zone)
   # Keep the audited historical B4 candle timestamps reproducible on any day.
   if os.environ.get('IMT_B4_UI')=='1' and security['base_symbol']=='ICICIBANK':
    now=datetime(2026,12,8,12,tzinfo=zone)
   kind=security.get('kind','equity');start=(0,0) if kind=='crypto' else (9,30) if security.get('country')=='United States' and kind not in ('future','forex') else (9,15)
   length=1440 if kind in ('crypto','forex','future') else 390 if start==(9,30) else 375
   for ago in range(6,0,-1):
    day=(now-timedelta(days=ago)).date()
    if day.weekday()>4 and kind!='crypto':continue
    opening=datetime.combine(day,datetime.min.time(),zone)+timedelta(hours=start[0],minutes=start[1])
    if kind in ('future','forex') or os.environ.get('IMT_ADVANCED_INTERVAL_UI')=='1':periods.append(dict(start=int(opening.timestamp()),end=int((opening+timedelta(minutes=length)).timestamp())))
    for minute in range(0,length,minutes):
     value=100+minute*.01;rows.append(dict(time=int((opening+timedelta(minutes=minute)).timestamp()),open=value,high=value+2,low=value-1,close=value+1,volume=100.,adj_close=value+1))
  if security.get('kind') in ('index','forex'):rows=[dict(r,volume=None) for r in rows]
  if os.environ.get('IMT_VOLUME_REDESIGN_UI')=='1' and security['base_symbol']=='ICICIBANK' and interval in ('15m','30m'):
   rows=[dict(row,close=row['open']-.5 if i%2 else row['close'],
              volume=None if i==1 else 0 if i==2 else 1000+50*i) for i,row in enumerate(rows)]
  if os.environ.get('IMT_BOP_UI')=='1' and security['base_symbol']=='ICICIBANK' and interval=='15m':
   # Consecutive valid provider candles for physical crosshair and replay inspection.
   shapes=[(10,14,6,12),(12,14,6,10),(10,14,6,10),(7,7,7,7),(6,14,6,12)]
   for i,row in enumerate(rows):
    opening,high,low,close=shapes[i%len(shapes)]
    row.update(open=opening,high=high,low=low,close=close,adj_close=close)
  periods={'regular':[periods]} if periods else None
  return History(rows,self.name,notice='Synthetic fixture for offline UI tests only.',interval=interval,metadata=dict(timezone=security.get('timezone','Asia/Kolkata'),currency=security.get('currency','INR'),precision=security.get('precision',2)),trading_periods=periods)

class AlertUIFixture(UIFixture):
 def __init__(self,clock):super().__init__(count=8000);self.clock=clock
 def fetch(self,security,interval):
  if interval!='1m':return super().fetch(security,interval)
  self.calls+=1;now=self.clock();last=int(now//60)*60-60
  data=[]
  for i in range(400):
   t=last-(399-i)*60;price=100+(t//60)%2*10
   data.append(dict(time=t,open=price,high=price+2,low=price-1,close=price+1,volume=100+i,adj_close=price+1))
  return History(data,self.name,notice='Controlled accelerated synthetic alert test candles. Never packaged.',interval='1m',fetched_at=now,metadata=dict(timezone=security.get('timezone','UTC'),currency=security.get('currency','USD')))

if __name__=='__main__':
 from synthetic_directory import configure_test_bootstrap
 configure_test_bootstrap()
 sock=socket.socket(socket.AF_INET,socket.SOCK_STREAM);sock.bind(('127.0.0.1',0));sock.listen(128)
 print(json.dumps({'ready':True,'port':sock.getsockname()[1]}),flush=True)
 start=time.monotonic();base=time.time();clock=lambda:base+(time.monotonic()-start)*30
 # Replay needs more than 100 bars independently of minute rollover. Keep the
 # forming snapshot and WebSocket revision on the same fixture sequence.
 candle_count=120 if os.environ.get('IMT_REPLAY_SERIES_UI')=='1' else 100
 hyper_client=None
 if os.environ.get('IMT_HYPERLIQUID_UI')=='1':
  from app.providers.hyperliquid import HyperliquidClient
  from app.request_budget import RequestBudget
  from hyperliquid_fixtures import PublicFixture
  hyper_client=HyperliquidClient(RequestBudget(2),PublicFixture(candle_count),min_interval=0,weight_limit=100000)
 stream_connector=None
 if os.environ.get('IMT_STREAM_UI')=='1':
  from stream_fixtures import FixtureConnector
  stream_connector=FixtureConnector(candle_count)
 app=create_app(stream_connector=stream_connector,hyperliquid_client=hyper_client,provider=AlertUIFixture(clock) if os.environ.get('IMT_ALERT_UI')=='1' else UIFixture(count=8000))
 if os.environ.get('IMT_ALERT_UI')=='1':
  app.state.alerts.clock=clock;app.state.alerts.started=clock();app.state.history.config['min_interval']=0
 if os.environ.get('IMT_FAST_SCREENER_UI')=='1' or os.environ.get('IMT_REFRESH_UI')=='1':app.state.history.config['min_interval']=0 # Synthetic provider only; packaged launcher never imports this file.
 # Older regression scenarios explicitly simulate a pre-cleanup saved profile.
 if os.environ.get('GMT_NIFTY_UI') == '1':
  from nifty_fixture import install
  if not app.state.db.resolve('LAB0000'):install(app.state.db)
  if os.environ.get('GMT_REVIEWED_FIXTURE') == '1':
   assert all(os.environ.get(k)=='1' for k in ('IMT_OFFLINE','IMT_AUTOMATED_TEST','GMT_SYNTHETIC_DIRECTORY'))
   from nifty_fixture import install_reviewed_fixture
   install_reviewed_fixture(app, Path(os.environ['IMT_TEST_DATA_DIR']))
 elif app.state.db.get('workspace') is None:
  from app.main import normalize_workspace,default_workspace
  from app.markets import samples,entry
  saved=normalize_workspace(app.state.db,app.state.registry,default_workspace(app.state.db))
  next(w for w in saved['watchlists'] if w['id']=='crypto')['items']=[entry(r) for r in samples() if r['kind']=='crypto']
  if os.environ.get('IMT_B4_UI') == '1':
   # Open the study fixture directly. Do not enqueue unrelated default symbols
   # and daily history before the scenario's first 15-minute history request.
   bank = next(item for group in saved['watchlists'] for item in group['items'] if item['symbol'] == 'ICICIBANK-EQ')
   saved['layout'] = 1
   saved['panes'][0].update(bank, timeframe='15m')
  app.state.db.put('workspace',saved)
 if os.environ.get('IMT_E3B_UI')=='1':
  app.state.discovery.remote=lambda q:[dict(symbol='^INDIAVIX',longname='INDIA VIX · controlled fixture',exchange='NSI',quoteType='INDEX',currency='INR')] if 'vix' in q.casefold() else []
 else:app.state.discovery.remote=lambda q:[dict(symbol='BTC',longname='Synthetic Bitcoin ETF',exchange='PCX',quoteType='ETF',currency='USD'),dict(symbol='BTC-USD',exchange='CCC',quoteType='CRYPTOCURRENCY')] if os.environ.get('IMT_CLEANUP_UI')=='1' and q.casefold()=='btc' else [] # Explicit synthetic metadata; never packaged.
 server=uvicorn.Server(uvicorn.Config(app,log_level='warning',access_log=False,timeout_graceful_shutdown=5));watch_parent(server);server.run(sockets=[sock])
