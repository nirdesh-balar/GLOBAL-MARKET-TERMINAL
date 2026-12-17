"""Canonical global metadata with stable legacy NSE/index aliases."""
from contextlib import contextmanager
from copy import copy
from functools import lru_cache
import json
import time
from .markets import samples, instrument, canonical
from .instruments import REIT_UNITS, reit_conflict, reit_unit

# Resolve saved RR entries after restart without adding them to the equity
# catalogue, its coverage counts or the default watchlists.
_RR_ALIASES = {}
for _isin in REIT_UNITS:
    _unit = reit_unit(_isin)
    for _alias in (_unit['symbol'], _unit['token'], _unit['yahoo_symbol'],
                   f'equity:{_isin}:RR', canonical(_unit['yahoo_symbol'], 'NSE', 'equity')):
        _RR_ALIASES[_alias] = _isin

from .market_router import enrich,MarketDataRouter,selectable
INDICES=[('nifty50','NIFTY 50','^NSEI','NSE'),('niftybank','NIFTY BANK','^NSEBANK','NSE'),('nifty500','NIFTY 500','^CRSLDX','NSE'),('sensex','SENSEX','^BSESN','BSE')]
def matches_category(row, category):
    """Keep discovery tabs separate from stored instrument categories."""
    if category in ('crypto_spot', 'crypto_perpetual'):
        return row.get('provider') == 'hyperliquid' and row.get('market_type') == category.removeprefix('crypto_')
    if category == 'indices_funds':
        return row['category'] in ('indices', 'global_indices', 'funds')
    if category == 'all_equities':
        return row['kind'] == 'equity'
    if category == 'india':
        return row['country'] == 'India'
    return not category or row['category'] == category


class InstrumentRegistry:
    def __init__(self,db,resources):
        self.db=db
        if db.get('index_metadata') is None:
            try: rows=json.loads((resources/'index-verification.json').read_text())
            except (OSError,ValueError): rows=[]
            db.put('index_metadata',{r['ticker']:r for r in rows})
    @contextmanager
    def workspace_reader(self):
        # A private view preserves the full resolver (including aliases and RR
        # conflict checks). Neither identities nor misses survive the request.
        with self.db.read_snapshot() as db:
            reader = copy(self)
            reader.db = db
            indices = reader.indices()
            reader.indices = lambda: indices
            yield db, lru_cache(maxsize=4096)(reader.resolve)

    def indices(self):
        checked=self.db.get('index_metadata',{});result=[]
        for key,name,ticker,exchange in INDICES:
            row=instrument(dict(symbol=ticker,longname=name,exchange=exchange,quoteType='INDEX'))
            meta=checked.get(ticker,{});verified=meta.get('verified_at',0)
            row.update(id='index:'+key,token='index:'+key,status=meta.get('status','unverified') if time.time()-verified<86400 else 'unverified',verified_at=verified,error=meta.get('error'),timeframes=meta.get('timeframes',{}))
            result.append(row)
        return result
    def equity(self,row):
        if not row:return None
        meta=instrument(dict(symbol=row['yahoo_symbol'],exchange='NSE',quoteType='EQUITY'))
        return {**meta,**row,'id':f"equity:{row['isin']}:{row['series']}",'kind':'equity','exchange':'NSE','status':'listed'}
    def globals(self):
        rows={r['canonical_id']:r for r in samples()}
        for r in self.hyperliquid_candidates():
            if MarketDataRouter.validate(r)=='hyperliquid':rows[r['canonical_id']]=r
        for key,row in self.db.get('global_instruments',{}).items():
            if row.get('provider','yahoo')=='yahoo':rows[key]=enrich(row)
        return list(rows.values())
    def hyperliquid_candidates(self):
        return self.hyperliquid.candidates() if getattr(self,'hyperliquid',None) else []
    def resolve(self,value):
        value=str(value).strip();upper=value.upper()
        if value.startswith('hyperliquid:'):
            return self.hyperliquid.rows.get(value) if getattr(self,'hyperliquid',None) else next((r for r in self.hyperliquid_candidates() if r['canonical_id']==value),None)
        for row in self.indices():
            if upper in (row['symbol'].upper(),row['name'].upper(),row['id'].upper(),row['canonical_id'].upper()):return row
        if value in _RR_ALIASES:
            unit = reit_unit(_RR_ALIASES[value])
            with self.db.connect() as c:
                if reit_conflict(c, unit):
                    return None
            return self.equity(unit)
        if value.startswith('equity:'):
            parts=value.split(':')
            if len(parts)==3:return next((self.equity(r) for r in self.db.search(parts[1]) if r['isin']==parts[1] and r['series']==parts[2]),None)
        if value.startswith('yahoo:'):
            from urllib.parse import unquote
            parts=value.split(':')
            if len(parts)==4 and unquote(parts[2])=='NSE' and unquote(parts[3])=='equity':
                return self.equity(self.db.resolve(unquote(parts[1]).removesuffix('.NS')))
        local=self.equity(self.db.resolve(upper.removesuffix(".NS")) or self.db.instrument(value))
        if local:return local
        matches=[r for r in self.globals() if upper in (r['id'].upper(),r['symbol'].upper(),r['yahoo_symbol'].upper())]
        return matches[0] if len(matches)==1 else None
    def search(self,q,limit=60,category='',exchange='',country=''):
        terms=q.strip().casefold().split()
        rows=self.indices()+self.globals()+[self.equity(r) for r in self.db.search('',20000)]
        seen=set();result=[]
        for r in rows:
            if not selectable(r):continue
            if r['canonical_id'] in seen:continue
            if not matches_category(r,category):continue
            if exchange and exchange.casefold() not in r['exchange'].casefold() or country and country.casefold() not in r['country'].casefold():continue
            text=' '.join(str(r.get(k,'')) for k in ('name','symbol','yahoo_symbol','isin','country','exchange','kind','category','board','series','native_id','base_asset','quote_asset','market_type','provider')).casefold()
            if all(term in text for term in terms):result.append(r);seen.add(r['canonical_id'])
        # A ticker or asset match must outrank venue/provider text. Otherwise a
        # query such as HYPE can fill the first page with unrelated Hyperliquid pairs.
        needle=q.strip().casefold()
        def rank(row):
            tickers=tuple(str(row.get(key,'')).casefold() for key in ('symbol','yahoo_symbol','native_id'))
            names=tuple(str(row.get(key,'')).casefold() for key in ('base_symbol','base_asset','name','company_name','isin'))
            index_rank=row['kind']!='index'
            if needle and needle in tickers:
                return 0, index_rank
            if needle and needle in names:
                return 1, index_rank
            identity=' '.join(tickers+names)
            return (2 if all(term in identity for term in terms) else 3), index_rank
        result.sort(key=rank)
        return result[:limit]
    def discover(self,quotes):
        stored=self.db.get('global_instruments',{});result=[]
        for quote in quotes:
            r=instrument(quote)
            if not r or not MarketDataRouter().yahoo_discovery(r):continue
            existing=self.resolve(r['canonical_id'])
            if existing and (existing['id'].startswith('equity:') or existing['id'].startswith('index:')):result.append(existing);continue
            previous=stored.get(r['canonical_id'],{})
            r.update({k:previous[k] for k in ('status','verified_at','timeframes','error') if k in previous})
            stored[r['canonical_id']]=r;result.append(r)
        # Persistent metadata only, bounded; retain selected instruments before recent discoveries.
        protected={r.get('canonical_id') for r in (self.db.get('workspace',{}).get('panes',[]))}
        for w in self.db.get('workspace',{}).get('watchlists',[]):protected.update(r.get('canonical_id') for r in w['items'])
        while len(stored)>5000:
            key=next((k for k in stored if k not in protected),None)
            if key is None:break
            stored.pop(key)
        self.db.put('global_instruments',stored)
        return result
    def record(self,instrument,status,error=None,interval='1d',metadata=None):
        if instrument['id'].startswith('index:'):
            values=self.db.get('index_metadata',{});key=instrument['symbol'];previous=values.get(key,{})
        else:
            values=self.db.get('global_instruments',{});key=instrument['canonical_id'];previous={**instrument,**values.get(key,{})}
        frames=previous.get('timeframes',{});frames[interval]=dict(status=status,verified_at=time.time(),error=error)
        if interval=='1d':previous.update(status=status,verified_at=time.time(),error=error)
        previous['timeframes']=frames
        if metadata:previous.update({k:metadata[k] for k in ('currency','timezone') if metadata.get(k)})
        values[key]=previous
        self.db.put('index_metadata' if instrument['id'].startswith('index:') else 'global_instruments',values)
