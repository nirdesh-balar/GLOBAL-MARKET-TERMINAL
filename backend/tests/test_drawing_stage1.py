import math
import pytest
from pydantic import ValidationError
from app.models import Drawing,DRAWING_ANCHORS,DrawingToolbarPreferences,Workspace
from test_direct_history import app,client

def drawing(kind,**changes):
 value=dict(id='stage1-'+kind,kind=kind,version=2,anchors=[dict(time=1704067200+i*86400,price=100+i*10) for i in range(DRAWING_ANCHORS[kind])],color='#123abc',width=2);value.update(changes);return value

@pytest.mark.parametrize('kind',list(DRAWING_ANCHORS))
def test_every_stage1_tool_schema_roundtrip(kind):
 value=drawing(kind);d=Drawing.model_validate(value)
 assert d.kind==kind and len(d.anchors)==DRAWING_ANCHORS[kind]
 assert Drawing.model_validate_json(d.model_dump_json())==d
 assert d.visible and not d.locked

@pytest.mark.parametrize('kind',list(DRAWING_ANCHORS))
def test_every_tool_rejects_wrong_anchor_count(kind):
 value=drawing(kind);value['anchors']=[dict(time=1,price=1)]* (DRAWING_ANCHORS[kind]+1)
 with pytest.raises(ValidationError):Drawing.model_validate(value)

@pytest.mark.parametrize('changes',[dict(opacity=math.nan),dict(opacity=1.1),dict(fill_opacity=-.1),dict(dash='html'),dict(version=3),dict(params={'text':'x'*2001}),dict(params={'price_unit':0}),dict(params={'text':'test'}),dict(params={'html':'<script>'})])
def test_invalid_drawing_style_parameters(changes):
 with pytest.raises(ValidationError):Drawing.model_validate(drawing('trend',**changes))

def test_plain_text_not_interpreted():
 text='<script>globalThis.pwned=1</script><img onerror=alert(1)>'
 d=Drawing.model_validate(drawing('note',params=dict(text=text,font_size=14,offset_x=8,offset_y=-12)))
 assert d.params.text==text

def test_regression_width_and_angle_units():
 assert Drawing.model_validate(drawing('regression_channel',params=dict(channel_width=0,deviation=2))).params.deviation==2
 assert Drawing.model_validate(drawing('trend_angle',params=dict(price_unit=.001,bar_unit=10))).params.price_unit==.001

def test_degenerate_new_geometry_rejected_legacy_preserved():
 value=drawing('ray');value['anchors'][1]=value['anchors'][0]
 with pytest.raises(ValidationError):Drawing.model_validate(value)
 value['kind']='trend';value['version']=1
 assert Drawing.model_validate(value).version==1
 value=drawing('parallel_channel');value['anchors'][1]['time']=value['anchors'][0]['time']
 with pytest.raises(ValidationError):Drawing.model_validate(value)

def test_legacy_drawings_restore_unmodified_anchors(client,app):
 w=client.get('/workspace').json();pane=w['panes'][0];key=pane['instrument_id']+'/1d'
 old=dict(id='old-trend',kind='trend',anchors=[dict(time=1704067200,price=10),dict(time=1704153600,price=11)],color='#abcdef',width=3)
 pane['drawing_sets']={key:[old]};app.state.db.put('workspace',w)
 restored=client.get('/workspace').json()['panes'][0]['drawing_sets'][key][0]
 for field,value in old.items():assert restored[field]==value
 assert restored['version']==1

def test_drawing_workspace_persistence_independence_no_history(client,app):
 w=client.get('/workspace').json();p=w['panes'][0]
 p['drawing_sets']={p['canonical_id']+'/1d':[drawing('parallel_channel',locked=True,visible=False)]};p['indicators_hidden']=True
 w['drawing_tools']=dict(favourites=['ray','text'],recent=['text','ray'],last_used={'lines':'ray','text':'text'})
 assert client.put('/workspace',json=w).status_code==200
 restored=client.get('/workspace').json()
 assert restored['panes'][0]['drawing_sets'][p['canonical_id']+'/1d'][0]['locked']
 assert restored['panes'][1]['drawing_sets']=={} and not restored['panes'][1]['indicators_hidden']
 assert restored['drawing_tools']==w['drawing_tools']
 assert 'drawing_presets' not in restored
 style=dict(color='#123456',width=3,dash='dot',opacity=0.5)
 preset=dict(version=1,id='line',name='Daily line',kind='trend',appearance=style)
 w['drawing_presets']=[preset]
 assert client.put('/workspace',json=w).status_code==200
 persisted=client.get('/workspace').json()
 assert persisted['drawing_presets'][0]['name']=='Daily line'
 for invalid in [[preset,preset], [dict(preset,name='  ')], [dict(preset,version=2)],
                 [dict(preset,appearance=dict(style,anchors=[]))], [dict(preset,kind='fib_extension')],
                 [dict(preset,appearance=dict(style,fill_opacity=.3))], [preset]*33]:
  assert client.put('/workspace',json=dict(w,drawing_presets=invalid)).status_code==422
  assert client.get('/workspace').json()==persisted
 # Save the same mixed levels as a drawing and a named preset through SQLite.
 levels=[dict(ratio=0), dict(ratio=1,color='#abcdef',width=4,dash='dot',visible=False),
         dict(ratio=1.618,width=2)]
 fib=dict(levels=levels,reverse=False,labels=True,extend_left=False,extend_right=True)
 appearance=dict(style,opacity=0,fill_opacity=0,fib=fib)
 projection=dict(preset,id='fib',name='Daily projection',kind='fib_retracement',appearance=appearance)
 key=p['canonical_id']+'/1d'
 p['drawing_sets'][key].append(drawing('fib_retracement',params=fib))
 w['drawing_presets'].append(projection)
 assert client.put('/workspace',json=w).status_code==200
 stored=app.state.db.get('workspace')
 raw_levels=stored['drawing_presets'][1]['appearance']['fib']['levels']
 assert raw_levels[0]==dict(ratio=0,color=None,width=None,dash=None,visible=None)
 restored=client.get('/workspace').json()
 assert restored['panes'][0]['drawing_sets'][key][-1]['params']==fib
 assert restored['drawing_presets'][1]==projection
 assert restored['drawing_presets'][0]==persisted['drawing_presets'][0]
 assert restored['drawing_presets'][0]['appearance']['fib'] is None
 assert restored['panes'][1:]==persisted['panes'][1:]
 assert app.state.db.get('workspace')==stored
 for bad in [dict(color='red'),dict(width=0),dict(dash='invalid'),dict(visible='invalid')]:
  wrong=dict(appearance,fib=dict(fib,levels=[dict(ratio=0,**bad)]))
  assert client.put('/workspace',json=dict(w,drawing_presets=[dict(projection,appearance=wrong)])).status_code==422
 assert client.get('/workspace').json()==restored
 assert app.state.history.metrics['provider_requests']==0

@pytest.mark.parametrize('value',[dict(favourites=['unknown']),dict(recent=['ray']*13),dict(favourites=['ray','ray']),dict(last_used={'orders':'ray'})])
def test_toolbar_preference_validation(value):
 with pytest.raises(ValidationError):DrawingToolbarPreferences(**value)


@pytest.mark.parametrize('price',[-40,0])
def test_version_two_supports_finite_futures_prices(price):
 value=drawing('horizontal');value['anchors'][0]['price']=price
 assert Drawing.model_validate(value).anchors[0].price==price
