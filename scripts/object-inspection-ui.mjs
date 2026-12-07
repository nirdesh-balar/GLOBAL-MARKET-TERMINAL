import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron,expect,sourceElectron} from './isolated-electron.mjs';
import {moveCrosshairToCandle} from './chart-crosshair.mjs';
import {selectChartPane,selectChartStyle} from './chart-menu-controls.mjs';

const profile=await mkdtemp(join(tmpdir(),'gmt-object-inspection-'));
const output='test-results/a10',errors=[];
let app,page;
const canvas=id=>page.getByTestId('pane-'+id).locator('.chart-canvas');
const tree=()=>page.getByRole('complementary',{name:'Object Tree',exact:true});
const row=id=>tree().locator('[data-object-id="'+id+'"]');
const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true});
const windowData=()=>page.getByTestId('chart-data-window');
const api=(path,method='GET',body)=>page.evaluate(([p,m,b])=>window.terminal.request(p,m,b),[path,method,body]);
const saved=()=>expect(page.locator('.terminal-shell')).toHaveAttribute('data-workspace-save-state','Saved locally');
const shot=name=>page.screenshot({path:join(output,name+'.png')});
async function launch(){
  app=await _electron.launch({executablePath:sourceElectron,args:['.'],env:{...process.env,IMT_OFFLINE:'1',IMT_UI_FIXTURE:'1',IMT_TEST_DATA_DIR:profile,IMT_ADVANCED_INTERVAL_UI:'1'}});
  page=await app.firstWindow();
  page.on('pageerror',err=>errors.push(err.message));
  await page.setViewportSize({width:1440,height:850});
  await expect(canvas('0')).toHaveAttribute('data-rendered-bars',/^[1-9]/,{timeout:45000});
}
async function restart(){await app.close();app=null;await launch();}
async function settled(){
  await expect.poll(async()=>{const s=await api('/api/history/status');return s.queued+s.active;}).toBe(0);
}
async function counters(){
  const s=await api('/api/history/status'),stream=await api('/api/streams/status');
  return {history:s.history_requests,provider:s.provider_requests,consumers:stream.consumers,subscriptions:stream.subscriptions,
    charts:await page.locator('.chart-canvas').evaluateAll(nodes=>nodes.map(n=>[n.dataset.chartInstance,n.dataset.chartCreations,n.dataset.studyMs]))};
}
const recipe=randomUUID(),pine=randomUUID(),script=randomUUID();
try {
  await mkdir(output,{recursive:true});await launch();
  await expect(page.getByTestId('watchlist-sidebar')).toBeVisible();
  await button('Object Tree').click();await expect(page.getByTestId('watchlist-sidebar')).toBeHidden();await button('Close Object Tree').click();
  await expect(page.getByTestId('watchlist-sidebar')).toBeVisible();
  await button('Order Flow').click();await expect(page.getByTestId('order-flow-panel')).toBeVisible();
  await button('Object Tree').click();await expect(page.getByTestId('order-flow-panel')).toHaveCount(0);
  await button('Close Object Tree').click();await expect(page.getByTestId('order-flow-panel')).toBeVisible();
  await button('Close Order Flow').click();await page.mouse.move(0,0);await shot('after-workspace');await button('Data Window').click();
  await expect(windowData().getByTestId('inspect-close')).toBeVisible();await shot('after-data');await button('Close Data Window').click();
  const fixture=await api('/workspace'),p=fixture.panes[0],base=p.indicators[0];
  const originalInterval=p.timeframe,legacyKey=(p.instrument_id||p.symbol)+'/'+originalInterval;
  const targetTime=Number(await canvas('0').getAttribute('data-last-rendered-time'));
  const drawing={id:'original-line',kind:'horizontal',anchors:[{time:targetTime,price:200}],color:'#86aaf9',width:2,version:2};
  const customKey=(p.canonical_id||p.instrument_id||p.symbol)+'/10m';
  fixture.layout=2;fixture.sidebar.visible=false;fixture.custom_intervals=['10m'];fixture.favorite_intervals=['10m',originalInterval];
  fixture.panes[1].drawing_sets={};p.volume=true;
  p.drawing_sets={[legacyKey]:[drawing],[customKey]:[{...drawing,id:'custom-line'}]};
  p.indicators=[{...base,id:'ema-one',kind:'EMA',length:3},{...base,id:'ema-two',kind:'EMA',length:10},
    {...base,id:'macd',kind:'MACD'},{...base,id:'profile',kind:'VRVP'}];
  p.local_studies=[{id:recipe,name:'Recipe example',recipe:{version:1,source:'close',rsi:9,ema:3,wma:21},visible:true},
    {id:pine,name:'Pine example',script_id:script,visible:true}];
  fixture.pine_scripts=[{id:script,name:'Pine example',language:'pine-subset',category:'indicator',revisions:[{number:1,version:6,title:'Pine example',overlay:true,plot_count:1,
    source:'//@version=6\nindicator("Pine example", overlay=true)\nplot(close, "Source close", color.blue)'}]}];
  await api('/workspace','PUT',fixture);assert.equal((await api('/workspace')).layout,2);await restart();
  await expect(canvas('1')).toHaveAttribute('data-rendered-bars',/^[1-9]/,{timeout:45000});await settled();
  const unchanged=await counters();
  await button('Data Window').click();const width=(await windowData().boundingBox()).width;
  await button('Object Tree').click();await expect(tree()).toBeVisible();
  assert.equal((await tree().boundingBox()).width,width);await expect(windowData()).toHaveCount(0);
  for(const id of ['volume','ema-one','ema-two','macd','profile',recipe,pine,'original-line'])await expect(row(id)).toHaveCount(1);
  await expect(row('custom-line')).toHaveCount(0);
  const summary=tree().locator('summary').filter({hasText:'Overlay indicators'});
  await summary.press('Enter');await expect(row('ema-one')).toBeHidden();await summary.press('Enter');
  await row('original-line').getByRole('button',{name:/^Select /}).click();
  await expect(row('original-line').getByRole('button',{name:/^Select /})).toHaveAttribute('aria-pressed','true');
  await shot('object-tree-dark');
  await button('Close Object Tree').click();await expect(windowData()).toBeVisible();
  assert.deepEqual(await counters(),unchanged);
  await button('Close Data Window').click();
  await button('Object Tree').click();await button('Toggle theme').click();await shot('object-tree-light');
  await selectChartPane(page,'1');await expect(tree()).toContainText('Chart 2');await expect(row('original-line')).toHaveCount(0);
  await shot('pane-routing');await selectChartPane(page,'0');await expect(row('original-line')).toBeVisible();
  const line=row('original-line');
  await line.getByTitle(/^Hide /).click();await saved();
  assert.equal((await api('/workspace')).panes[0].drawing_sets[legacyKey][0].visible,false);
  await line.getByTitle(/^Show /).click();await line.getByTitle(/^Lock /).click();
  await expect(line.getByTitle(/^Delete /)).toBeDisabled();
  await button('Lock drawings').click();await expect(line.getByTitle(/^Unlock /)).toBeDisabled();await expect(line.getByTitle(/^Edit /)).toBeDisabled();
  await shot('drawing-lock');await button('Lock drawings').click();await line.getByTitle(/^Unlock /).click();
  await line.getByTitle(/^Edit /).click();const settings=page.getByRole('dialog',{name:'Drawing settings'});
  await expect(settings.getByLabel('Drawing anchor 1 price')).toHaveValue('200');await button('Done',settings).click();
  await line.getByTitle(/^Delete /).click();await expect(line).toHaveCount(0);
  await button('Undo drawing').click();await expect(line).toBeVisible();await button('Redo drawing').click();await expect(line).toHaveCount(0);
  await button('Undo drawing').click();await expect(line).toBeVisible();
  await button('Active timeframe 10m').click();await expect(row('custom-line')).toBeVisible();await expect(line).toHaveCount(0);
  await button('Active timeframe '+originalInterval).click();await expect(line).toBeVisible();
  for(const [query,result] of [['TCS','TCS.NS'],['RELIANCE','RELIANCE.NS']]){
    await button('Search stocks and indices').click();
    const search=page.getByRole('dialog',{name:'Search stocks and indices'});
    await search.getByPlaceholder('Search symbol, company, index or ISIN').fill(query);
    await search.getByTestId('search-result-'+result).click();
    await expect(canvas('0')).toHaveAttribute('data-history-symbol',new RegExp(query),{timeout:30000});
    await expect(line).toHaveCount(query==='TCS'?0:1);
  }
  await button('Visibility menu').click();await button('Hide all').click();
  await expect(tree()).toContainText('Drawings hidden globally');await expect(tree()).toContainText('Study plots hidden globally');
  await button('Visibility menu').click();await button('Hide all').click();
  await row('ema-one').getByRole('button',{name:/^Hide /}).click();
  await expect(page.getByTestId('study-legend-0-ema-one')).toHaveAttribute('data-visible','false');
  await expect(page.getByTestId('study-legend-0-ema-two')).toHaveAttribute('data-visible','true');
  await page.getByTestId('study-legend-0-ema-one').hover();
  await page.getByTestId('study-legend-0-ema-one').getByRole('button',{name:/^Show /}).click();
  await expect(row('ema-one').getByRole('button',{name:/^Hide /})).toBeVisible();
  for(const [id,dialog] of [['volume','Volume settings'],['ema-two','Indicator settings'],[recipe,'Legacy study settings']]){
    await row(id).getByRole('button',{name:/^Edit /}).click();const modal=page.getByRole('dialog',{name:dialog,exact:true});
    await expect(modal).toBeVisible();await button('Cancel',modal).click();
  }
  await row(pine).getByRole('button',{name:/^Edit /}).click();await expect(page.getByLabel('Pine-compatible Editor',{exact:true})).toBeVisible();
  await button('Close editor').click();
  await button('Chart settings').click();const chartSettings=page.getByRole('dialog',{name:'Chart settings',exact:true});
  await expect(chartSettings).toContainText('Chart 1');await expect(button('Symbol',chartSettings)).toBeFocused();
  await page.keyboard.press('ArrowRight');await expect(button('Canvas',chartSettings)).toHaveAttribute('aria-pressed','true');
  const opacity=chartSettings.getByLabel('Grid opacity');
  const previousOpacity=await opacity.inputValue();
  await opacity.fill('2');await expect(opacity).toHaveAttribute('aria-invalid','true');
  await opacity.press('Tab');await expect(opacity).toHaveValue(previousOpacity);
  await page.keyboard.press('Escape');await expect(button('Chart settings')).toBeFocused();
  await button('Toggle theme').click();
  await button('Data Window').click();await expect(windowData().getByTestId('inspect-close')).toBeVisible();
  const asOf=await canvas('0').evaluate(n=>n.__mainSeries.data().at(-8));
  await moveCrosshairToCandle(page,canvas('0'),asOf.time);
  await expect(windowData()).toHaveAttribute('data-candle-time',String(asOf.time));
  for(const k of ['open','high','low','close']){
    assert.ok(Math.abs(Number((await windowData().getByTestId('inspect-'+k).innerText()).replaceAll(',',''))-asOf[k])<.0051);
  }
  const outputs=id=>windowData().locator('[data-inspected-study="'+id+'"] [data-output]');
  const values=async loc=>loc.evaluateAll(nodes=>nodes.map(n=>[n.dataset.output,n.dataset.value]));
  for(const id of ['ema-one','ema-two','macd',recipe,pine]){
    const expected=await page.getByTestId('pane-0').locator('[data-testid="study-legend-0-'+id+'"] [data-study-output], [data-testid="study-controls-0-'+id+'"] [data-study-output]').evaluateAll(nodes=>nodes.map(n=>[n.dataset.studyOutput,n.dataset.value]));
    assert.ok(expected.length>0,id);assert.deepEqual(await values(outputs(id)),expected);
  }
  assert.equal((await values(outputs('macd'))).length,3);
  assert.equal(Number((await values(outputs(pine)))[0][1]),asOf.close);
  await expect(windowData()).toContainText('Visible-range profile');await shot('historical-study-values');
  await selectChartStyle(page,'renko');await expect(windowData()).toContainText('Source candle OHLCV');
  await button('Historical replay').click();await expect(canvas('0')).toHaveAttribute('data-replay','true');
  const prefix=Number(await canvas('0').getAttribute('data-last-rendered-time'));
  await expect(windowData()).toContainText('Replay');
  assert.ok(Number(await windowData().getAttribute('data-candle-time'))<=prefix&&prefix<targetTime);
  await button('Exit replay').click();await selectChartStyle(page,'candles');
  await button('Object Tree').click();
  for(const id of [recipe,pine,'volume','ema-two']){
    const hide=row(id).getByRole('button',{name:/^Hide /});await hide.click();
    await row(id).getByRole('button',{name:/^Show /}).click();
    await row(id).getByRole('button',{name:/^Remove /}).click();await expect(row(id)).toHaveCount(0);
  }
  await page.setViewportSize({width:1000,height:700});await expect(tree()).toBeVisible();
  assert.equal((await page.locator('.terminal-header').boundingBox()).height,46);await shot('narrow-object-tree');
  await tree().locator('summary').first().focus();await page.keyboard.press('Escape');await expect(windowData()).toBeVisible();
  await saved();const final=await api('/workspace');await restart();assert.deepEqual(await api('/workspace'),final);
  assert.deepEqual(final.panes[0].drawing_sets[legacyKey][0].anchors,drawing.anchors);
  assert.equal(final.panes[0].drawing_sets[customKey][0].id,'custom-line');
  assert.deepEqual(errors,[]);await writeFile(join(output,'inspection-evidence.json'),JSON.stringify({unchanged,asOf,prefix,legacyKey,customKey,errors},null,2));
  console.log('PASS active-pane object identity, drawing locks and undo/redo, study actions, A9 timeframe isolation, source OHLC, exact historical outputs, replay, dock and restart.');
} finally {await app?.close();await rm(profile,{recursive:true,force:true});}
