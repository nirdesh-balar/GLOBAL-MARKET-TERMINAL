import copy,math
import json
import sys
from pathlib import Path
import numpy as np
import pytest
from pydantic import ValidationError
from app.models import IndicatorConfig,Workspace
from app.indicators import IndicatorCalculator
from app.momentum_indicators import KINDS,DEFAULTS,OVERLAYS,calculate_momentum,annual_factor,momentum_studies
from e2_reference import reference

def rows(count=180,mode='regular'):
 out=[]
 for i in range(count):
  v=100+.13*i+math.sin(i*.31)*3
  if mode=='falling':v=150-.2*i+math.sin(i*.31)
  if mode=='negative':v-=170
  if mode in ('flat','zero'):v=10 if mode=='flat' else 0
  r=dict(time=1700000000+60*i+(120 if i>70 else 0),open=v,high=v+(0 if mode in ('flat','zero') else 2),low=v-(0 if mode in ('flat','zero') else 2),close=v+(0 if mode in ('flat','zero') else .3),volume=None)
  if mode=='gap' and i==80:r['close']=None
  out.append(r)
 return out

def config(kind,**kw):return IndicatorConfig(id=kind,kind=kind,**kw).model_dump()
def arrays(r,c,interval='1d'):return {f['name']:f['values'] for f in calculate_momentum(r,c,interval)}
def equal(a,b):np.testing.assert_allclose(np.asarray(a,dtype=float),np.asarray(b,dtype=float),rtol=2e-9,atol=2e-8,equal_nan=True)

@pytest.mark.parametrize('kind',KINDS)
@pytest.mark.parametrize('mode',['regular','falling','negative','flat','zero','gap'])
def test_independent_references(kind,mode):
 c=config(kind);r=rows(mode=mode);expected=reference(r,c);actual=arrays(r,c)
 assert set(actual)==set(expected)
 for name,a in actual.items():equal(a,expected[name])

FIRST={'BBP':19,'BOP':0,'STOCH':15,'CCI':19,'ROC':9,'AO':33,'MOM':10,'WILLR':13,'ULTOSC':28,'TSI':37,'FISHER':8,'PPO':25,'KST':44,'COPPOCK':23,'CKS':17,'KC':19,'DC':19,'STDDEV':19,'HV':20,'CHAIKIN_VOL':19,'CHOP':13,'MASS':40}
@pytest.mark.parametrize('kind',KINDS)
def test_exact_warmup_and_short_history(kind):
 c=config(kind);a=next(iter(arrays(rows(),c).values()));first=next(i for i,v in enumerate(a) if v is not None);assert first==FIRST[kind]
 assert all(v is None for a in arrays(rows(first),c).values() for v in a)
 assert all(len(a)==0 for a in arrays([],c).values())

@pytest.mark.parametrize('kind',KINDS)
def test_prefix_causal_immutable_and_multiple_instances(kind):
 c=config(kind);r=rows();before=copy.deepcopy(r);a=arrays(r[:100],c);full=arrays(r,c)
 for k in a:equal(a[k],full[k][:100])
 r[130]['high']=1e5;r[130]['close']=1000
 for k,v in arrays(r[:100],c).items():equal(v,a[k])
 assert before[:100]==r[:100]
 out=IndicatorCalculator.calculate(r,[c,{**c,'id':'second'}]);assert {s['id'] for s in out['series']}=={kind,'second'}

@pytest.mark.parametrize('kind',KINDS)
@pytest.mark.parametrize('field,value',[('close',float('nan')),('high',float('inf')),('low',float('-inf')),('open',None)])
def test_invalid_bar_never_produces_nonfinite(kind,field,value):
 r=rows();r[80][field]=value;a=arrays(r,config(kind));assert all(v is None or math.isfinite(v) for line in a.values() for v in line)
 assert all(line[80] is None for line in a.values())

@pytest.mark.parametrize('kind',KINDS)
def test_styles_visibility_and_persistence(kind):
 c=config(kind);result=momentum_studies(rows(),c);assert result
 names=[s['name'] for s in result];c['line_options']={names[0]:dict(visible=False),names[-1]:dict(color='#abcdef',width=3,style=2,opacity=.4)} if len(names)>1 else {names[0]:dict(color='#abcdef',width=3,style=2,opacity=.4)}
 c['reference_levels']=[];result=momentum_studies(rows(),c);assert all(s['levels']==[] for s in result);assert result[-1]['color']=='#abcdef' and result[-1]['width']==3 and result[-1]['opacity']==.4
 assert all(s['pane']==('main' if kind in OVERLAYS else 'e2:'+kind) and s['linear_scale']==(kind not in OVERLAYS) for s in result)
 normalized=IndicatorConfig.model_validate(c).model_dump()
 assert IndicatorConfig.model_validate_json(IndicatorConfig.model_validate(c).model_dump_json()).model_dump()==normalized

@pytest.mark.parametrize('mode',['per_bar','sessions','crypto','custom'])
@pytest.mark.parametrize('interval',['1m','4h','1d','1w','1M'])
def test_hv_annualization_independent(mode,interval):
 c=config('HV',annualization=mode,annual_days=252,session_minutes=375,annual_bars=12345);r=rows()
 for k,v in arrays(r,c,interval).items():equal(v,reference(r,c,interval)[k])
 assert annual_factor(config('HV'),interval)==1

@pytest.mark.parametrize('kind,change',[(k,{'length':1}) for k in ['CCI','STDDEV','HV','CHOP']]+[(k,{'fast':30,'slow':20}) for k in ['PPO','TSI','AO','COPPOCK']]+[('ULTOSC',{'ultimate_periods':[7,7,28]}),('KST',{'roc_lengths':[1,2]}),('KST',{'kst_smoothing':[1,2,3,501]}),('HV',{'annual_bars':0}),('HV',{'annual_bars':float('inf')}),('HV',{'annualization':'magic'}),('CKS',{'stop_period':0})])
def test_parameter_validation(kind,change):
 with pytest.raises(ValidationError):config(kind,**change)

def test_channel_atr_reuse_and_missing_volume():
 c=config('KC',length=10,period=10,multiplier=2);r=rows();a=arrays(r,c);atr=IndicatorCalculator.calculate(r,[dict(id='atr',kind='ATR',period=10)])['series'][0]['points']
 for i,p in enumerate(atr):
  if a['Keltner upper'][i] is not None:assert a['Keltner upper'][i]-a['Keltner middle'][i]==pytest.approx(2*p['value'])
 assert all(v is not None for v in a['Keltner middle'][9:]) # E2 never needs volume.

def test_hv_negative_prices_arithmetic_and_zero_base():
 r=rows(mode='negative');a=arrays(r,config('HV',hv_returns='log'));assert all(v is None for v in a['Historical Volatility'])
 c=config('HV',hv_returns='arithmetic');a=arrays(r,c)['Historical Volatility'];assert a[-1] is not None;equal(a,reference(r,c)['Historical Volatility'])
 r[80].update(open=0,high=0,low=0,close=0);a=arrays(r,c)['Historical Volatility'];assert a[81] is None

@pytest.mark.parametrize('kind',KINDS)
def test_source_and_parameter_variants(kind):
 kw={'source':'OHLC4','length':7,'period':5,'fast':3,'slow':8,'signal':4,'stoch_period':7,'k':2,'d':2,'stop_period':3,'roc_lengths':[3,5,7,9],'kst_smoothing':[2,3,4,5],'ultimate_periods':[3,5,9],'sample':True,'hv_returns':'arithmetic'}
 c=config(kind,**kw);r=rows();a=arrays(r,c)
 for k,v in a.items():equal(v,reference(r,c)[k])


def test_oscillator_id_cannot_reset_main_price_scale():
 c=config('CCI');c['id']='main';s=momentum_studies(rows(),c)
 assert all(v['pane']!='main' and v['linear_scale'] for v in s)


@pytest.mark.parametrize(('ohlc', 'expected'), [
    ((10, 14, 6, 12), .25),
    ((12, 14, 6, 10), -.25),
    ((10, 14, 6, 10), 0),
    ((7, 7, 7, 7), None),
    ((3, 8, 3, 8), 1),
    ((-2, -2, -6, -6), -1),
    ((9, 8, 3, 5), None),
])
def test_balance_of_power_single_candle(ohlc, expected):
    row = dict(zip(('open', 'high', 'low', 'close'), ohlc), time=1, volume=None)
    study, = IndicatorCalculator.calculate([row], [dict(id='test', kind='BOP')])['series']
    assert study['name'] == 'Balance of Power' and study['color'] == '#ff5252'
    assert study['points'] == [dict(time=1, value=expected)]


# Construct IEEE special values inside Python, keeping the shared data valid JSON.
BOP_CASES = json.loads(Path(__file__).with_name('bop_boundaries.json').read_text())
def bop_boundary_rows():
    maximum = sys.float_info.max
    tiny = math.ulp(0.)
    symbols = {'M': maximum, '-M': -maximum, 'H': maximum/2, '-H': -maximum/2,
               'one+ulp': 1 + math.ulp(1.), 'one+2ulp': 1 + 2*math.ulp(1.),
               'min': tiny, '2min': 2*tiny, '-0': -0., 'nan': math.nan,
               '+inf': math.inf, '-inf': -math.inf}
    return [dict(time=i+1, volume=None, **{
        field: symbols.get(value, value) for field, value in zip(('open','high','low','close'), values)
        if value != 'missing'}) for i, (_, values, _) in enumerate(BOP_CASES)]


@pytest.mark.parametrize('index', range(len(BOP_CASES)), ids=[case[0] for case in BOP_CASES])
def test_bop_boundary(index):
    row = bop_boundary_rows()[index]
    value, = arrays([row], config('BOP'))['Balance of Power']
    assert value == BOP_CASES[index][2]
    exact, = reference([row], config('BOP'))['Balance of Power']
    assert (None if np.isnan(exact) else exact) == value
    if value == 0:
        assert math.copysign(1., value) == 1.


@pytest.mark.parametrize('settings,expected', [({}, [0]), ({'reference_levels':[0]}, [0]),
    ({'reference_levels':[]}, []), ({'reference_levels':[-.5,.75]}, [-.5,.75])])
def test_bop_reference_levels_round_trip(settings, expected):
    indicator = IndicatorConfig(id='bop', kind='BOP', **settings)
    restored = IndicatorConfig.model_validate_json(indicator.model_dump_json())
    study, = momentum_studies(rows(2), restored.model_dump())
    assert study['levels'] == expected

@pytest.mark.parametrize(('prices','multiplier','expected'), [
    ([10,14],1,1), ([14,10],1,0), ([10,14],2,.75), ([10,14,12],2,.5),
    ([100,100,100],2,None), ([1,1,4],1,.5+1/math.sqrt(2)),
    ([4,4,1],1,.5-1/math.sqrt(2)), ([10],2,None),
    ([1.0,math.nextafter(1.0,2)],.5,1.5), ([5e-324,1e-323],1,1),
    ([-sys.float_info.max,sys.float_info.max],2,.75), ([1.0]*499+[2.0],2,.5+math.sqrt(499)/4),
])
def test_percent_b_analytical(prices,multiplier,expected):
    bars=[dict(time=i+1,open=x,high=x,low=x,close=x,volume=None) for i,x in enumerate(prices)]
    values=arrays(bars,config('BBP',length=len(bars),deviation=multiplier))['Bollinger Bands %B']
    assert values[:-1]==[None]*(len(bars)-1)
    if expected is None:
        assert values[-1] is None
    else:
        assert values[-1]==pytest.approx(expected,abs=1e-13)


def test_full_catalogue_defaults_and_favorites_roundtrip(tmp_path):
    from typing import get_args
    from app.models import IndicatorKind
    from app.database import Database
    from app.main import restore_workspace
    db=Database(tmp_path/'workspace.sqlite3')
    saved=restore_workspace(db)
    kinds=list(get_args(IndicatorKind))
    assert len(kinds)==len(set(kinds))==74
    saved['study_library']={'favorites':[*kinds,'VOLUME'],'recent':['EFI','NETVOL','BBP']}
    saved['indicator_defaults']={kind:IndicatorConfig(kind=kind,id='template').model_dump(exclude={'id','kind'}) for kind in kinds}
    db.put('workspace',Workspace.model_validate(saved).model_dump(mode='json'))
    reopened=restore_workspace(Database(db.path))
    assert reopened['study_library']==saved['study_library']
    assert reopened['indicator_defaults']==saved['indicator_defaults']
