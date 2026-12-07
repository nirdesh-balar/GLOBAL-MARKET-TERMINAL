"""Chart-only intervals. Execution surfaces keep their separate, original interval contract."""
from bisect import bisect_right
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import math
import re
from typing import Annotated
from exchange_calendars.errors import CalendarError
from pydantic import AfterValidator

from .providers.base import ProviderError
from .sessions import calendar_segments, provider_segments

UTC = timezone.utc
LEGACY = ('1m','5m','15m','30m','1h','4h','1d','1w','1M','1Y')
LIMITS = {'m':59, 'h':23, 'd':6, 'w':4, 'M':6}
HL_EXTRA = {'3m':180,'2h':7200,'8h':28800,'12h':43200,'3d':259200}
UNIT_SECONDS = {'m':60,'h':3600,'d':86400,'w':604800,'M':2592000,'Y':31536000}


def validate_interval(value):
    if value in LEGACY:
        return value
    if not re.fullmatch(r'[1-9][0-9]?[mhdwM]', value):
        raise ValueError('Use a canonical positive chart interval, e.g. 10m or 3M.')
    count, unit = int(value[:-1]), value[-1]
    if count > LIMITS[unit] or unit == 'M' and 12 % count:
        raise ValueError('Interval exceeds the supported unit bounds or does not divide a calendar year.')
    return value


ChartInterval = Annotated[str, AfterValidator(validate_interval)]


def resolution(security, interval):
    """Actual provider request; distinct from the display interval and cache ownership."""
    if interval in LEGACY:
        return interval
    validate_interval(interval)
    crypto = security.get('provider') == 'hyperliquid'
    n, unit = int(interval[:-1]), interval[-1]
    if crypto and interval in HL_EXTRA or not crypto and interval == '2m':
        return interval
    if unit == 'd' and not crypto:
        raise ProviderError('Multi-session trading-day intervals require a verified stable trading-day anchor. Choose a weekly or daily interval.', 'range')
    if not crypto and unit in ('M','w') and not security.get('calendar'):
        raise ProviderError('A verified exchange calendar is required for a multi-week or calendar-month chart.', 'range')
    if not crypto and unit in ('h', 'm') and not security.get('calendar') and not (
        security.get('exchange') in ('NSE','BSE','NASDAQ','NYSE') and security.get('kind') in ('index','equity','etf')
    ):
        raise ProviderError('Verified exchange sessions and breaks are unavailable for this instrument.', 'range')
    if unit == 'm':
        return next(f'{v}m' for v in (15,5,1) if n % v == 0)
    if unit == 'h':
        return '1h'
    return '1d'


def bounds_for_date(day, n, unit, crypto=False):
    if unit == 'M':
        start = date(day.year, (day.month-1)//n*n+1, 1)
        index = start.month-1+n
        return start, date(start.year+index//12,index%12+1,1)
    anchor = date(1970,1,5) if unit == 'w' and not crypto else date(1970,1,1)
    span = n * (7 if unit == 'w' else 1)
    start = day - timedelta(days=(day-anchor).days % span)
    return start, start+timedelta(days=span)


def midnight(day):
    return int(datetime.combine(day, datetime.min.time(), UTC).timestamp())


def verified_segments(history, security, start, end, intraday):
    calendar = security.get('calendar')
    if calendar:
        try:
            return calendar_segments(calendar,start,end)
        except (ValueError,KeyError,RuntimeError,CalendarError):
            pass
    supplied = provider_segments(history.trading_periods) if intraday else []
    if not supplied:
        raise ProviderError('Verified session boundaries are unavailable for these dates. Select a native interval.', 'range')
    # A provider regular period alone may span an undocumented exchange lunch break.
    if security.get('exchange') not in ('NSE','BSE','NASDAQ','NYSE') or security.get('kind') not in ('equity','index','etf'):
        raise ProviderError('The exchange break schedule could not be verified. Select a native interval.', 'range')
    return supplied


def aggregate(history, security, interval, rows):
    source = resolution(security,interval)
    if history.interval != source or source == interval:
        raise ProviderError('The supplied candle resolution does not match the requested aggregation.', 'range')
    n, unit = int(interval[:-1]), interval[-1]
    step = int(source[:-1])*UNIT_SECONDS[source[-1]]
    crypto = security.get('provider')=='hyperliquid'
    intraday = unit in ('m','h')
    previous = None
    for row in rows:
        t = row.get('time')
        values = [row.get(k) for k in ('open','high','low','close')]
        volume = row.get('volume')
        valid = lambda x: isinstance(x,(int,float)) and not isinstance(x,bool) and math.isfinite(x)
        if (type(t) is not int or previous is not None and t<=previous or not all(map(valid,values))
                or values[1]!=max(values) or values[2]!=min(values)
                or volume is not None and (not valid(volume) or volume<0)):
            raise ProviderError('Invalid, duplicate or unordered constituent candle.', 'source')
        previous = t
    if not rows:
        return []
    periods = []
    by_day = {}
    as_date = lambda stamp: datetime.fromtimestamp(stamp,UTC).date()
    if not crypto:
        first,last=as_date(rows[0]['time']),as_date(rows[-1]['time'])
        start,end=(first-timedelta(days=2),last+timedelta(days=2)) if intraday else (bounds_for_date(first,n,unit)[0],bounds_for_date(last,n,unit)[1])
        periods=verified_segments(history,security,start,end,intraday)
        for _,close,label in periods:
            by_day[date.fromisoformat(label)] = close
    starts=[p[0] for p in periods]
    # Exactly one pass over ordered source bars. No forward fill. A missing slot
    # or a forming constituent keeps the output unconfirmed.
    groups={}
    expected_days=defaultdict(list)
    if not intraday and not crypto:
        for day,close in by_day.items():
            expected_days[bounds_for_date(day,n,unit)[0]].append(close)
    for row in rows:
        t=row['time']
        if intraday:
            width=n*UNIT_SECONDS[unit]
            if crypto:
                opening=t//86400*86400
                anchor=opening+(t-opening)//width*width
                end=min(anchor+width,opening+86400)
            else:
                i=bisect_right(starts,t)-1
                if i<0 or t>=periods[i][1] or (t-starts[i])%step:
                    raise ProviderError('Constituent candle lies outside verified session geometry.', 'range')
                anchor=starts[i]+(t-starts[i])//width*width
                end=min(anchor+width,periods[i][1])
            if (t-anchor)%step:
                raise ProviderError('Misaligned source candle.', 'range')
            expected=(end-anchor+step-1)//step
        else:
            day=as_date(t)
            start,finish=bounds_for_date(day,n,unit,crypto)
            if t!=midnight(day) or not crypto and day not in by_day:
                raise ProviderError('Daily candle does not identify a verified trading date.', 'range')
            anchor=midnight(start)
            expected=(finish-start).days if crypto else len(expected_days[start])
            end=midnight(finish) if crypto else max(expected_days[start])
        if anchor not in groups:
            groups[anchor]=dict(time=anchor,open=row['open'],high=row['high'],low=row['low'],close=row['close'],
                                volume=Decimal(0),sample_count=0,expected_count=expected,end_time=end,complete=True)
        bar=groups[anchor]
        if intraday:
            bar['session'] = as_date(t).isoformat() if crypto else periods[i][2]
        bar.update(high=max(bar['high'],row['high']),low=min(bar['low'],row['low']),close=row['close'],adj_close=row.get('adj_close'))
        bar['sample_count']+=1
        bar['complete'] &= not row.get('partial',False) and row.get('complete',True)
        bar['volume']=None if row.get('volume') is None or bar['volume'] is None else bar['volume']+Decimal(str(row['volume']))
    for bar in groups.values():
        bar['complete'] &= bar['sample_count']==bar['expected_count'] and bar['end_time']<=history.fetched_at
        bar['partial']=not bar['complete']
        if bar['volume'] is not None:
            bar['volume']=float(bar['volume'])
            if not math.isfinite(bar['volume']):
                raise ProviderError('Aggregate volume exceeds numerical limits.', 'source')
    return list(groups.values())
