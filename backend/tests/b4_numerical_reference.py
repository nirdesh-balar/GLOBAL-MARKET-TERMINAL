"""B4 independent Decimal (direct population bands) and rational EMA oracles."""
import json
import math
import sys
from decimal import Decimal, localcontext
from fractions import Fraction


def fixture(name, kind, prices, volumes=(), **settings):
    rows = []
    for i, price in enumerate(prices):
        o, h, l, c = price if isinstance(price, tuple) else (price,) * 4
        rows.append(dict(time=i+1, open=o, high=h, low=l, close=c,
                         volume=volumes[i] if i < len(volumes) else None))
    return dict(name=name, kind=kind, rows=rows, settings=settings)


def cases():
    m, t = sys.float_info.max, math.ulp(0.0)
    yield fixture('ohlc4-residual', 'BBP', [(4,m,-m,4),(8,m,-m,4)], source='OHLC4', length=2, deviation=1)
    yield fixture('ohlc4-reversed', 'BBP', [(4,m,-m,8),(4,m,-m,4)], source='OHLC4', length=2, deviation=1)
    yield fixture('hlc3-residual', 'BBP', [(0,m,-m,4),(0,m,-m,8)], source='HLC3', length=2)
    yield fixture('hl2-max', 'BBP', [(m,m,m,m),(m/2,m,m/2,m)], source='HL2', length=2)
    yield fixture('small-multiplier', 'BBP', [1e100,-1e100,1], length=3, deviation=1e-100)
    yield fixture('unrepresentable', 'BBP', [-m,m], length=2, deviation=t)
    yield fixture('flat-subnormal', 'BBP', [t,t,2*t], length=2, deviation=10)
    yield fixture('offset', 'BBP', [1e100,math.nextafter(1e100,math.inf),1e100], length=2)
    for name, v, sign, residual in [('large-zero',2.0**56,1,0),('small-zero',2.,1,0),
                                     ('negative-zero',2.0**56,-1,0),('positive-residual',2.0**56,1,-4),
                                     ('negative-residual',2.0**56,1,8),('subnormal',4*t,1,-t)]:
        yield fixture(name, 'EFI', [0,sign,2*sign,sign], [1,v,v,v/2+residual], length=2)
    yield fixture('max-weighted', 'EFI', [0,1,2,3,4], [1,m,m,m/2,m], length=2)
    yield fixture('net-previous-missing', 'NETVOL', [10,11,12,11], [100,None,30,40])


def expected(case):
    rows, kind, settings = (case[key] for key in ('rows','kind','settings'))
    n = settings.get('length', 20)
    out = []
    if kind == 'BBP':
        keys = {'OHLC4': ['open','high','low','close'], 'HL2': ['high','low'], 'HLC3': ['high','low','close']}.get(settings.get('source'), ['close'])
        with localcontext() as ctx:
            ctx.prec = 1800
            prices = [Decimal(float(sum(Fraction(r[k]) for k in keys) / len(keys))) for r in rows]
            for end in range(1, len(rows)+1):
                window = prices[max(0,end-n):end]
                if len(window)<n or min(window)==max(window):
                    out.append(None)
                    continue
                mean = sum(window)/n
                sd = (sum((x-mean)**2 for x in window)/n).sqrt()
                width = Decimal(settings.get('deviation',2)) * sd
                value = float((window[-1]-(mean-width))/(2*width))
                out.append(value if math.isfinite(value) else None)
        return out
    seed, prev = [], None
    for i,row in enumerate(rows):
        vol = row['volume']
        diff = 0 if not i else row['close']-rows[i-1]['close']
        if kind=='NETVOL':
            out.append(None if vol is None else vol*((diff>0)-(diff<0)))
            continue
        if not i or vol is None:
            seed, prev = [], None
        elif prev is None:
            seed.append(Fraction(diff)*Fraction(vol))
            if len(seed)==n:
                prev=float(sum(seed)/n)
        else:
            prev=float((2*Fraction(diff)*Fraction(vol)+(n-1)*Fraction(prev))/(n+1))
        out.append(prev)
    return out


def warning_cases():
    for kind in ['EFI','NETVOL']:
        for name in ['healthy','warmup','missing','invalid-price','zero','placeholder','previous-missing','recovery','overflow']:
            prices = list(range(30))
            volumes = [1]*30
            context = {}
            if name=='warmup':
                prices, volumes = [1,2], [1,1]
            if name in ('missing','previous-missing','recovery'):
                volumes[1] = None
            if name in ('zero','placeholder'):
                volumes[1] = 0
                context['zero_volume_is_missing'] = name=='placeholder'
            if name=='invalid-price':
                prices[1] = (8,2,1,1)
            if name=='overflow':
                prices[:2]=[-sys.float_info.max,sys.float_info.max]
            c = fixture(name,kind,prices,volumes,length=3)
            bad = name in ('missing','previous-missing','recovery','invalid-price','placeholder')
            overflow = kind=='EFI' and name=='overflow'
            if bad:
                message = ('Elder Force Index: Missing or invalid price/volume. EFI reseeds on consecutive valid Force values.'
                           if kind=='EFI' else 'Net Volume: Missing or invalid price/volume. Readings resume with valid inputs.')
            elif overflow:
                message = 'Elder Force Index: Force exceeds the numeric range. EFI reseeds on consecutive valid Force values.'
            else:
                message = None
            yield {**c,'context':context,'warnings':[message] if message else []}


if __name__=='__main__':
    if sys.argv[1:]==['warnings']:
        print(json.dumps(list(warning_cases())))
    else:
        print(json.dumps([dict(**case,expected=expected(case)) for case in cases()],allow_nan=False))
