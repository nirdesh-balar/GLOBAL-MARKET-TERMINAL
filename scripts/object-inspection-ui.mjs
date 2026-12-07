import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron,expect,sourceElectron} from './isolated-electron.mjs';
import {moveCrosshairToCandle} from './chart-crosshair.mjs';
import {openInspectionTab,selectChartPane,selectChartStyle} from './chart-menu-controls.mjs';

const profile=await mkdtemp(join(tmpdir(),'gmt-object-inspection-'));
const output='test-results/a10',errors=[];
let app,page;
const canvas=id=>page.getByTestId('pane-'+id).locator('.chart-canvas');
const dock=()=>page.getByRole('complementary',{name:'Object Tree & Data Window',exact:true});
const rail=()=>button('Object Tree & Data Window');
const icon=()=>rail().locator('svg');
const expectStroke=color=>expect(icon()).toHaveCSS('stroke',color);
const tab=name=>dock().getByRole('tab',{name,exact:true});
const tree=()=>dock().getByRole('tabpanel',{name:'Object Tree',exact:true});
const row=id=>tree().locator('[data-object-id="'+id+'"]');
const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true});
const windowData=()=>page.getByTestId('chart-data-window');
const api=(path,method='GET',body)=>page.evaluate(([p,m,b])=>window.terminal.request(p,m,b),[path,method,body]);
const saved=()=>expect(page.locator('.terminal-shell')).toHaveAttribute('data-workspace-save-state','Saved locally');
const shot=name=>page.screenshot({path:join(output,name+'.png')});
async function expectSelectedRail() {
  await page.mouse.move(0, 0);
  await expect(rail()).toHaveAttribute('aria-expanded', 'true');
  const selected = await rail().evaluate(el => {
    const theme = getComputedStyle(el);
    const style = document.createElement('span').style;
    style.color = theme.getPropertyValue('--workspace-accent');
    style.backgroundColor = theme.getPropertyValue('--workspace-selected');
    return { foreground: style.color, background: style.backgroundColor };
  });
  await expectStroke(selected.foreground);
  await expect(rail()).toHaveCSS('color', selected.foreground);
  await expect(rail()).toHaveCSS('background-color', selected.background);
}
async function compareInactiveRail(verifyHover = false) {
  const neighbor = button('Chart Grid workspace');
  const readStyle = locator => locator.evaluate(async el => {
    const transitions = el.getAnimations({ subtree: true }).filter(animation => animation instanceof CSSTransition);
    await Promise.all(transitions.map(transition => transition.finished));
    return {
      stroke: getComputedStyle(el.querySelector('svg')).stroke,
      background: getComputedStyle(el).backgroundColor,
    };
  });
  await page.mouse.move(0, 0);
  await expect(rail()).toHaveAttribute('aria-expanded', 'false');
  const resting = await readStyle(neighbor);
  await expectStroke(resting.stroke);
  await expect(rail()).toHaveCSS('background-color', resting.background);
  if (verifyHover) {
    // Set the same Chromium hover state on both buttons even if macOS moves window focus.
    const session = await page.context().newCDPSession(page);
    try {
      await session.send('DOM.enable');
      await session.send('CSS.enable');
      const { root } = await session.send('DOM.getDocument');
      for (const locator of [neighbor, rail()]) {
        const selector = '.analysis-rail button[aria-label="' + await locator.getAttribute('aria-label') + '"]';
        const { nodeId } = await session.send('DOM.querySelector', { nodeId: root.nodeId, selector });
        await session.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] });
      }
      await expect.poll(async () => (await readStyle(neighbor)).stroke).not.toBe(resting.stroke);
      const hovered = await readStyle(neighbor);
      await expectStroke(hovered.stroke);
      await expect(rail()).toHaveCSS('background-color', hovered.background);
      assert.notEqual(hovered.background, resting.background);
      console.log('Verified shared inspection rail colors', { resting, hovered });
    } finally {
      await session.detach();
    }
    await expectStroke(resting.stroke);
  }
}
async function launch(dataDir=profile, fixture={}){
  app=await _electron.launch({executablePath:sourceElectron,args:['.'],env:{...process.env,IMT_OFFLINE:'1',IMT_UI_FIXTURE:'1',IMT_TEST_DATA_DIR:dataDir,IMT_ADVANCED_INTERVAL_UI:'1',...fixture}});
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
async function verifyOrderFlowCover(){
  const flowProfile=await mkdtemp(join(tmpdir(),'gmt-inspection-flow-'));
  const stream=()=>api('/api/streams/status');
  const frames=async()=>(await api('/api/streams/events?cursor=0&wait=0')).feeds;
  async function selectInstrument(category,query,result){
    await button('Search stocks and indices').click();
    await page.locator('[data-market-category="'+category+'"]').click();
    await page.getByPlaceholder('Search symbol, company, index or ISIN').fill(query);
    await page.getByTestId('search-result-'+result).click();
  }
  try {
    await launch(flowProfile,{IMT_HYPERLIQUID_UI:'1',IMT_STREAM_UI:'1'});
    await api('/api/hyperliquid/catalogue');
    const markets=await api('/api/instruments/discover?q=BTC&category=crypto_perpetual');
    const btc=markets.results.find(m=>m.native_id==='BTC'&&m.native_mapping).canonical_id;
    await selectInstrument('crypto','BTC',btc);
    await expect(canvas('0')).toHaveAttribute('data-history-symbol',btc);
    await button('Order Flow').click();
    const flow=page.getByTestId('order-flow-panel');
    await expect(flow).toHaveAttribute('data-book-state','Live',{timeout:30000});
    await button('Time & Sales',flow).click();
    await expect(flow).toHaveAttribute('data-tape-state','Live',{timeout:30000});
    await flow.getByRole('combobox').selectOption('250');

    async function resources(){
      const status=await stream(),history=await api('/api/history/status');
      return {identity:status.order_flow.identity,state:status.order_flow.state,
        feeds:(await frames()).filter(f=>f.identity===btc).map(f=>[f.feed,f.refs]).sort(),
        generation:status.generation,connections:status.connection_count,opens:status.metrics.connections,
        subscribe:status.metrics.sent_subscribe,unsubscribe:status.metrics.sent_unsubscribe,
        history:[history.provider_requests,history.hyperliquid.rest.candle_requests],
        chart:[await canvas('0').getAttribute('data-chart-instance'),await canvas('0').getAttribute('data-chart-creations')]};
    }
    const before=await resources();
    assert.deepEqual(before.feeds,[['candle',1],['l2Book',1],['trades',1]]);
    assert.equal(before.connections,1);
    assert.equal(before.identity,btc);
    for(const view of ['Time & Sales','Time & Sales','Order book']){
      await button(view,flow).click();
      await openInspectionTab(page,'Object Tree');
      await expect(tree()).toBeVisible();
      await expect(flow).toBeHidden();
      await expect(button('Time & Sales')).toHaveCount(0);
      await tab('Data Window').click();
      await expect(windowData()).toBeVisible();
      assert.deepEqual(await resources(),before);
      await tab('Object Tree').click();
      // Observe across an actual fixture update while the dock is covered.
      const previousTick=(await stream()).metrics.trade_updates;
      await expect.poll(async()=>(await stream()).metrics.trade_updates).toBeGreaterThan(previousTick);
      assert.deepEqual(await resources(),before,'Cover preserves active feed ownership and request budgets');
      await button('Close inspection dock').click();
      await expect(button(view,flow)).toHaveAttribute('aria-pressed','true');
      if(view==='Time & Sales')await expect(flow.getByRole('combobox')).toHaveValue('250');
      assert.deepEqual(await resources(),before,'Uncover reuses subscriptions and chart');
    }
    await button('Close Order Flow').click();
    await expect.poll(async()=>(await stream()).order_flow.state).toBe('inactive');
    await expect.poll(async()=>(await frames()).filter(f=>f.identity===btc).map(f=>f.feed)).toEqual(['candle']);
    await button('Order Flow').click();
    await expect(flow).toHaveAttribute('data-book-state','Live',{timeout:30000});
    await openInspectionTab(page,'Object Tree');
    await selectInstrument('stocks','RELIANCE','RELIANCE.NS');
    await expect.poll(async()=>(await frames()).filter(f=>f.identity===btc)).toEqual([]);
    await button('Close inspection dock').click();
    await expect(flow).toHaveAttribute('data-book-state','Unsupported');
    await expect.poll(async()=>(await stream()).order_flow.state).toBe('inactive');

    await selectInstrument('crypto','BTC',btc);
    await expect(flow).toHaveAttribute('data-tape-state','Live',{timeout:30000});
    await openInspectionTab(page,'Object Tree');
    await button('Screener workspace').click();
    await expect.poll(async()=>(await stream()).order_flow.state).toBe('inactive');
    await expect.poll(async()=>(await frames()).some(f=>f.feed==='l2Book')).toBe(false);
    await button('Return to charts').click();
    await expect(tree()).toBeVisible();
    await expect.poll(async()=>(await stream()).order_flow.state).toBe('active');
    // The native runner must dispose even this covered, subscribed session at exit.
    console.log('PASS BTC covered dock, two Tape cycles at 250 rows, Book, explicit close, instrument and workspace change',JSON.stringify(before));
  } finally {
    try {await app?.close();app=null;} finally {await rm(flowProfile,{recursive:true,force:true});}
  }
}
const recipe=randomUUID(),pine=randomUUID(),script=randomUUID();
try {
  await mkdir(output,{recursive:true});await verifyOrderFlowCover();await launch();
  await expect(page.getByTestId('watchlist-sidebar')).toBeVisible();
  await expect(rail()).toHaveCount(1);
  await expect(rail()).toHaveAttribute('title','Object Tree & Data Window');
  await expect(icon()).toHaveAttribute('viewBox','0 0 24 24');
  await expect(icon()).toHaveClass(/(^|\s)lucide-layers2(\s|$)/);
  await expect(icon().locator('path')).toHaveCount(2);
  await expect(button('Order Flow').locator('svg')).toHaveClass(/(^|\s)lucide-layers(\s|$)/);
  await expect(icon()).toHaveAttribute('fill','none');
  await expect(icon()).toHaveAttribute('stroke','currentColor');
  const railBox=await rail().boundingBox(),iconBox=await icon().boundingBox();
  assert.equal(iconBox.width,18);assert.equal(iconBox.height,18);
  await compareInactiveRail(true);
  await shot('inspection-icon-inactive');
  await expect(button('Object Tree')).toHaveCount(0);await expect(button('Data Window')).toHaveCount(0);
  await expect(button('Inspect active chart data')).toBeVisible();
  await rail().focus();await rail().press('Enter');
  await expect(dock().getByRole('tab')).toHaveCount(2);
  await expect(dock().getByRole('heading',{name:'Object Tree',exact:true})).toBeVisible();
  await expect(button('Close inspection dock',dock())).toHaveCount(1);
  await expect(tab('Object Tree')).toBeFocused();await expect(tab('Object Tree')).toHaveAttribute('aria-selected','true');
  await expect(page.getByTestId('watchlist-sidebar')).toBeHidden();
  await expectSelectedRail();
  assert.deepEqual(await rail().boundingBox(),railBox);assert.deepEqual(await icon().boundingBox(),iconBox);
  await shot('inspection-icon-active');
  const geometry=await canvas('0').boundingBox(),dockBox=await dock().boundingBox();
  await tab('Object Tree').press('ArrowRight');await expect(tab('Data Window')).toBeFocused();
  await expect(tab('Data Window')).toHaveAttribute('aria-selected','true');await expect(tab('Object Tree')).toHaveAttribute('aria-selected','false');
  await expect(dock().getByRole('heading',{name:'Data Window',exact:true})).toBeVisible();
  assert.deepEqual(await canvas('0').boundingBox(),geometry);assert.deepEqual(await dock().boundingBox(),dockBox);
  await expectSelectedRail();
  await rail().click();await expect(dock()).toHaveCount(0);await compareInactiveRail();
  await rail().click();await expect(tab('Data Window')).toHaveAttribute('aria-selected','true');
  await button('Close inspection dock').click();await expect(rail()).toBeFocused();await compareInactiveRail();
  await rail().press('Enter');await tab('Data Window').press('Escape');await compareInactiveRail();
  await expect(rail()).toBeFocused();
  assert.ok(await rail().evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none'));
  await rail().press('Enter');await button('Order Flow').click();await compareInactiveRail();
  await button('Close Order Flow').click();
  await expect(page.getByTestId('watchlist-sidebar')).toBeVisible();
  await button('Order Flow').click();await expect(page.getByTestId('order-flow-panel')).toBeVisible();
  await openInspectionTab(page,'Object Tree');await expect(page.getByTestId('order-flow-panel')).toHaveCount(0);
  await button('Close inspection dock').click();await expect(page.getByTestId('order-flow-panel')).toBeVisible();
  await button('Close Order Flow').click();await page.mouse.move(0,0);await shot('after-workspace');await openInspectionTab(page,'Data Window');
  await expect(windowData().getByTestId('inspect-close')).toBeVisible();await shot('after-data');await button('Close inspection dock').click();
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
  await openInspectionTab(page,'Data Window');const width=(await dock().boundingBox()).width;
  await openInspectionTab(page,'Object Tree');await expect(tree()).toBeVisible();
  assert.equal((await dock().boundingBox()).width,width);await expect(windowData()).toHaveCount(0);
  for(const id of ['volume','ema-one','ema-two','macd','profile',recipe,pine,'original-line'])await expect(row(id)).toHaveCount(1);
  await expect(row('custom-line')).toHaveCount(0);
  const summary=tree().locator('summary').filter({hasText:'Overlay indicators'});
  await summary.press('Enter');await expect(row('ema-one')).toBeHidden();await summary.press('Enter');
  await row('original-line').getByRole('button',{name:/^Select /}).click();
  await expect(row('original-line').getByRole('button',{name:/^Select /})).toHaveAttribute('aria-pressed','true');
  await shot('object-tree-dark');
  await tab('Data Window').click();await expect(windowData()).toBeVisible();
  assert.deepEqual(await counters(),unchanged);
  await button('Close inspection dock').click();
  await openInspectionTab(page,'Object Tree');await button('Toggle theme').click();await expectSelectedRail();await shot('object-tree-light');
  await button('Close inspection dock').click();
  await compareInactiveRail(true);await rail().click();
  await selectChartPane(page,'1');await expect(tree()).toContainText('Chart 2');
  await tab('Data Window').click();await expect(windowData()).toHaveAttribute('data-pane','1');await expectSelectedRail();
  await tab('Object Tree').click();await expect(row('original-line')).toHaveCount(0);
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
    await expect(modal).toBeVisible();if(id===recipe){await modal.getByRole('tab',{name:'Style'}).click();await page.screenshot({path:'test-results/b1-recipe-style.png'});}await button('Cancel',modal).click();
  }
  await row(pine).getByRole('button',{name:/^Edit /}).click();const pineSettings=page.getByRole('dialog',{name:'Pine study settings'});await pineSettings.getByRole('tab',{name:'Style'}).click();await page.screenshot({path:'test-results/b1-pine-style.png'});await pineSettings.getByRole('tab',{name:'Inputs'}).click();await button('Open Pine Editor',pineSettings).click();await expect(page.getByLabel('Pine-compatible Editor',{exact:true})).toBeVisible();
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
  await openInspectionTab(page,'Data Window');await expect(windowData().getByTestId('inspect-close')).toBeVisible();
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
  await openInspectionTab(page,'Object Tree');
  for(const id of [recipe,pine,'volume','ema-two']){
    const hide=row(id).getByRole('button',{name:/^Hide /});await hide.click();
    await row(id).getByRole('button',{name:/^Show /}).click();
    await row(id).getByRole('button',{name:/^Remove /}).click();await expect(row(id)).toHaveCount(0);
  }
  await page.setViewportSize({width:1000,height:700});await expect(tree()).toBeVisible();
  assert.equal((await page.locator('.terminal-header').boundingBox()).height,46);await shot('narrow-object-tree');
  await tree().locator('summary').first().focus();await page.keyboard.press('Escape');await expect(dock()).toHaveCount(0);await expect(rail()).toBeFocused();
  await saved();const final=await api('/workspace');await restart();assert.deepEqual(await api('/workspace'),final);
  assert.deepEqual(final.panes[0].drawing_sets[legacyKey][0].anchors,drawing.anchors);
  assert.equal(final.panes[0].drawing_sets[customKey][0].id,'custom-line');
  assert.deepEqual(errors,[]);await writeFile(join(output,'inspection-evidence.json'),JSON.stringify({unchanged,asOf,prefix,legacyKey,customKey,errors},null,2));
  console.log('PASS active-pane object identity, drawing locks and undo/redo, study actions, A9 timeframe isolation, source OHLC, exact historical outputs, replay, dock and restart.');
} finally {await app?.close();await rm(profile,{recursive:true,force:true});}
