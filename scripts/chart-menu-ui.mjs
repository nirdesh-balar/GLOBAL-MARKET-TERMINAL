import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron as electron,expect,sourceElectron} from './isolated-electron.mjs';
import {openInspectionTab,chartStylesMenu,closeChartData,openChartData,openDataProvenance,openMarketDiagnostics,selectChartStyle} from './chart-menu-controls.mjs';

const output='test-results/chart-menu';
const profile=await mkdtemp(join(tmpdir(),'gmt-chart-menu-'));
const env={...process.env,IMT_TEST_DATA_DIR:profile,IMT_UI_FIXTURE:'1',IMT_HYPERLIQUID_UI:'1',IMT_E3B_UI:'1',IMT_VOLUME_CANDLES_UI:'1',IMT_OFFLINE:'1'};
const styles=[
  ['bars','Bar'],['candles','Candlestick'],['hollow','Candlestick'],['volume-candles','Custom'],['hlc-bars','Bar'],
  ['line','Line'],['markers','Line'],['steps','Line'],['area','Area'],['hlc-area','Custom'],['baseline','Baseline'],
  ['columns','Histogram'],['high-low','Candlestick'],['heikin-ashi','Candlestick'],['line-break','Candlestick'],['renko','Custom'],['kagi','Custom'],['point-and-figure','Custom'],['range-bars','Custom'],
];
const errors=[];
let app,page;
const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true});
const pane=(id='0')=>page.getByTestId('pane-'+id);
const canvas=(id='0')=>pane(id).locator('.chart-canvas');
const menu=()=>chartStylesMenu(page);
const call=(path,method='GET',body)=>page.evaluate(([p,m,b])=>window.terminal.request(p,m,b),[path,method,body]);
const shot=name=>page.screenshot({path:join(output,'after-'+name+'.png')});
const assertNoBrand=async scope=>expect(scope).not.toContainText(/Yahoo Finance|Hyperliquid|DIRECT FETCH|histories in RAM|Providers ·|Local backend/i);
const chartReady=async (id,canonical)=>expect(canvas(id)).toHaveAttribute('data-history-symbol',canonical,{timeout:30000});
async function launch(){
  app=await electron.launch({executablePath:sourceElectron,args:['.'],env,timeout:60000});
  page=await app.firstWindow();
  page.on('pageerror',error=>errors.push(error.message));
  await page.setViewportSize({width:1440,height:834});
  await expect(button('Chart layout')).toBeVisible({timeout:45000});
  await expect(pane().locator('.chart-overlay')).toHaveCount(0,{timeout:45000});
}
async function checkStyle(id,style,series){
  const state=await canvas(id).evaluate(node=>{
    const m=node.__mainSeries,data=m.data(),options=m.options(),first=data.find(p=>'close' in p);
    return {type:m.seriesType(),count:data.length,flags:{open:options.openVisible,markers:options.pointMarkersVisible,
      line:options.lineType,wick:options.wickVisible},first,second:data[1]};
  });
  assert.equal(state.type,series,style);
  assert.ok(state.count>100,style);
  if(style==='bars'||style==='hlc-bars')assert.equal(state.flags.open,style==='bars');
  if(style==='markers')assert.equal(state.flags.markers,true);
  if(style==='steps')assert.equal(state.flags.line,1);
  if(style==='high-low'){assert.equal(state.flags.wick,false);assert.equal(state.first.open,state.first.low);assert.equal(state.first.close,state.first.high);}
  if(style==='hollow')assert.equal(state.first.color,'transparent');
  if(style==='line-break'){
    assert.ok(state.count<Number(await canvas(id).getAttribute('data-rendered-bars')));
    assert.equal(state.second.open,state.first.close);
  }
  return state;
}
try{
  await mkdir(output,{recursive:true});
  await launch();
  await button('Chart layout').click();
  await button('Layout 1').click();
  await button('Search stocks and indices').click();
  const search=page.getByRole('dialog',{name:'Search stocks and indices'});
  await expect(button('Search indices')).toHaveCount(0);
  await expect(page.getByRole('dialog',{name:'Search indices',exact:true})).toHaveCount(0);
  await button('Indices & ETFs',search).click();
  await search.getByRole('textbox').fill('NIFTY 50');
  await expect(search.getByTestId('search-result-^NSEI')).toBeEnabled({timeout:30000});
  await shot('search');
  await search.getByRole('textbox').press('Enter');
  const nifty='yahoo:%5ENSEI:NSE:index';
  await chartReady('0',nifty);
  await assertNoBrand(page.locator('.terminal-header'));
  await assertNoBrand(pane().locator('.chart-legend'));
  await expect(page.locator('.statusbar')).toHaveCount(0);
  await expect(page.locator('.terminal-header').getByText('TradingView',{exact:true})).toHaveCount(0);
  await page.getByLabel('More chart options').click();
  await button('Settings').click();
  await expect(page.getByRole('region',{name:'About and licenses'}).getByRole('link',{name:'TradingView'})).toBeVisible();
  await button('Close settings').click();
  await expect(await openDataProvenance(page)).toContainText(/fixture.*Retrieved/i);
  await expect(button('Index constituents')).toHaveCount(0);
  await shot('data');
  await closeChartData(page);
  await shot('chart');

  const active=button('Active chart type');
  await page.getByTestId('drawing-category-lines').click();
  await page.getByTestId('drawing-tool-horizontal').click();
  await canvas().click({position:{x:280,y:230}});
  await button('Cursor / crosshair').click();
  await expect.poll(async()=>Object.values((await call('/workspace')).panes[0].drawing_sets).flat().length).toBe(1);
  const snapshot=await call('/workspace');
  const reports=[];
  const before=await call('/api/history/status');
  const counts=await canvas().getAttribute('data-rendered-bars');
  const firstRange=await canvas().evaluate(node=>{
    const scale=node.__chart.timeScale();
    const range=scale.getVisibleLogicalRange();
    const target={from:range.from-29,to:range.to-50};
    scale.setVisibleLogicalRange(target);
    return target;
  });
  await expect.poll(()=>canvas().evaluate(node=>node.__chart.timeScale().getVisibleLogicalRange())).toEqual(firstRange);
  await active.focus();
  await active.press('ArrowDown');
  await expect(menu()).toBeVisible();
  await expect(active).toHaveAttribute('aria-expanded','true');
  await expect(menu().getByRole('group')).toHaveCount(5);
  const items=menu().getByRole('menuitemradio');
  assert.deepEqual(await items.evaluateAll(nodes=>nodes.map(item=>item.dataset.style)),styles.map(([style])=>style));
  assert.equal(await items.locator('svg').count(),styles.length+1); // one icon per item and one selected check
  const initialBounds=await active.boundingBox(), menuBounds=await menu().boundingBox();
  assert.ok(Math.abs(menuBounds.x-initialBounds.x)<=1&&Math.abs(menuBounds.y-(initialBounds.y+initialBounds.height+4))<=1,{initialBounds,menuBounds});
  await expect(menu().getByRole('menuitemradio',{checked:true})).toBeFocused();
  await shot('menu-dark');
  await page.keyboard.press('End');
  await expect(items.last()).toBeFocused();
  assert.ok(await menu().evaluate(node=>node.scrollTop>0));
  await shot('menu-scrolled');
  await page.keyboard.press('Home');
  await expect(items.first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(items.nth(1)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu()).toHaveCount(0);
  await expect(active).toBeFocused();
  await active.click();
  await canvas().click({position:{x:200,y:170}});
  await expect(menu()).toHaveCount(0);

  for(const [style,type] of styles){
    await selectChartStyle(page,style);
    await expect(active).toHaveAttribute('data-chart-style',style);
    await expect(active).toBeFocused();
    await expect(menu()).toHaveCount(0);
    await expect(canvas()).toHaveAttribute('data-rendered-bars',counts);
    await chartReady('0',nifty);
    reports.push({style,...await checkStyle('0',style,type)});
  }
  // Compare both presentations against the identical fixture, timestamp and viewport.
  await selectChartStyle(page,'candles');
  const providerRows=await canvas().evaluate(node=>node.__mainSeries.data());
  await shot('a1-before-candles');
  await active.press('ArrowDown');
  await menu().locator('[data-style="hlc-area"]').focus();
  await page.keyboard.press('Enter');
  await expect(active).toHaveAttribute('data-chart-style','hlc-area');
  await expect.poll(()=>canvas().evaluate(node=>node.__mainSeries.data().length)).toBe(providerRows.length);
  const hlcRows=await canvas().evaluate(node=>node.__mainSeries.data());
  for(const [i,row] of hlcRows.entries())for(const field of ['time','high','low','close']){
    assert.equal(row[field],providerRows[i][field],field+' at '+i);
  }
  await shot('a1-after-hlc-area');
  const ha=reports.find(row=>row.style==='heikin-ashi').first;
  const raw=reports.find(row=>row.style==='candles').first;
  assert.ok(Math.abs(ha.close-(raw.open+raw.high+raw.low+raw.close)/4)<1e-10);
  const breakLine=reports.find(row=>row.style==='line-break').first;
  assert.equal(await canvas().evaluate((node,time)=>node.__chart.timeScale().timeToCoordinate(time)!==null,raw.time),true);
  assert.equal(breakLine.open,raw.close);
  assert.ok(breakLine.time>raw.time);
  await expect.poll(()=>canvas().evaluate(node=>node.__chart.timeScale().getVisibleLogicalRange())).toEqual(firstRange);
  await canvas().hover({position:{x:330,y:180}});
  const hoveredTime=Number(await canvas().getAttribute('data-crosshair-time'));
  const lastTime=Number(await canvas().getAttribute('data-last-rendered-time'));
  assert.ok(hoveredTime>0&&hoveredTime<lastTime,'Crosshair resolves to the underlying candle inside the preserved range');
  await openInspectionTab(page,'Data Window');
  await canvas().hover({position:{x:255,y:170}});
  const inspector=page.getByTestId('chart-data-window');
  await expect(inspector).toContainText('Crosshair bar');
  const inspectedTime=await inspector.getAttribute('data-candle-time');
  const historical=providerRows.find(r=>r.time===Number(inspectedTime));
  for(const field of ['open','high','low','close']){
    const display=Number((await inspector.getByTestId('inspect-'+field).textContent()).replaceAll(',',''));
    assert.ok(Math.abs(display-historical[field])<=0.0051,'Data Window '+field);
  }
  await button('Close inspection dock').click();
  for(const style of ['steps','bars','area','candles','markers','line-break'])await selectChartStyle(page,style);
  assert.equal((await call('/api/history/status')).provider_requests,before.provider_requests);
  const after=await call('/workspace');
  assert.deepEqual(after.watchlists,snapshot.watchlists);
  assert.deepEqual(after.panes[0].drawing_sets,snapshot.panes[0].drawing_sets);
  assert.deepEqual(after.panes[0].indicators,snapshot.panes[0].indicators);
  assert.equal(after.panes[0].timeframe,'1d');
  await button('Historical replay').click();
  await expect(canvas()).toHaveAttribute('data-replay','true');
  await selectChartStyle(page,'area');
  await expect(canvas()).toHaveAttribute('data-replay','true');
  await selectChartStyle(page,'hlc-area');
  assert.ok((await canvas().evaluate(n=>n.__mainSeries.data().length))<providerRows.length);
  await button('Exit replay').click();
  await selectChartStyle(page,'area');

  await button('Chart layout').click();
  await button('Layout 2').click();
  await expect(pane('1')).toBeVisible();
  await expect(pane('1').locator('.chart-overlay')).toHaveCount(0,{timeout:30000});
  const second=button('Chart type pane 1');
  await active.click();
  await expect(menu()).toHaveCount(1);
  await second.focus();
  await second.press('ArrowDown');
  await expect(menu()).toHaveCount(1);
  await menu().locator('[data-style=baseline]').click();
  await expect(second).toHaveAttribute('data-chart-style','baseline');
  await expect(button('Chart type pane 0')).toHaveAttribute('data-chart-style','area');
  await canvas('1').click({position:{x:110,y:100}});
  await expect(active).toHaveAttribute('data-chart-style','baseline');
  await selectChartStyle(page,'high-low');
  await expect(second).toHaveAttribute('data-chart-style','high-low');
  assert.equal((await checkStyle('1','high-low','Candlestick')).type,'Candlestick');
  await expect(button('Chart type pane 0')).toHaveAttribute('data-chart-style','area');
  await page.setViewportSize({width:1060,height:650});
  await button('Toggle theme').click();
  await expect(page.locator('.theme-light')).toBeVisible();
  await active.click();
  await shot('menu-light');
  await page.keyboard.press('Escape');

  // Put the real reusable trigger at a constrained viewport edge and verify its collision response.
  await active.evaluate(node=>Object.assign(node.style,{position:'fixed',right:'3px',bottom:'3px',zIndex:'60'}));
  await active.click();
  const collision=await menu().boundingBox(), edgeButton=await active.boundingBox();
  assert.ok(collision.x>=0&&collision.y>=0&&collision.x+collision.width<=1060&&collision.y+collision.height<edgeButton.y,JSON.stringify({collision,edgeButton}));
  await page.keyboard.press('Escape');
  await active.evaluate(node=>node.removeAttribute('style'));
  await page.setViewportSize({width:1440,height:834});

  // Manual refresh failure keeps existing candles and surfaces the stale state.
  await app.evaluate(()=>{
    globalThis.__gmtMenuFetch=globalThis.fetch;
    globalThis.fetch=(input,options)=>new URL(String(input)).pathname==='/api/history/refresh'
      ? Promise.resolve(new Response(JSON.stringify({detail:'Fixture connection interrupted',code:'connection',kind:'connection',retryable:true}),{
          status:503,headers:{'Content-Type':'application/json'}}))
      : globalThis.__gmtMenuFetch(input,options);
  });
  await (await openChartData(page)).getByRole('button',{name:'Refresh pane 0',exact:true}).click();
  await expect(pane().locator('.chart-stale')).toHaveText('Stale');
  await expect(canvas()).toHaveAttribute('data-history-stale','true');
  await expect(await openDataProvenance(page)).toContainText(/Stale/);
  await shot('stale');
  await app.evaluate(()=>{globalThis.fetch=globalThis.__gmtMenuFetch;delete globalThis.__gmtMenuFetch;});
  await closeChartData(page);

  await openMarketDiagnostics(page);
  const diagnostics=page.getByRole('dialog',{name:'Market data providers'});
  await expect(diagnostics).toContainText('Hyperliquid');
  await expect(diagnostics).toContainText('Yahoo Finance');
  await button('Close providers',diagnostics).click();
  await expect.poll(async()=>(await call('/workspace')).panes.slice(0,2).map(row=>row.chart_type)).toEqual(['area','high-low']);
  await selectChartStyle(page,'hlc-area','Chart type pane 0');
  await expect.poll(async()=>(await call('/workspace')).panes[0].chart_type).toBe('hlc-area');
  await app.close();
  await launch();
  await expect(button('Chart type pane 0')).toHaveAttribute('data-chart-style','hlc-area');
  await expect(button('Chart type pane 1')).toHaveAttribute('data-chart-style','high-low');

  // A connection failure on a new instrument has no cached candles to display.
  await app.evaluate(()=>{
    globalThis.__gmtMenuFetch=globalThis.fetch;
    globalThis.fetch=(input,options)=>{
      const url=new URL(String(input));
      if(url.pathname!=='/api/history'||url.searchParams.get('symbol')!=='yahoo:%5EGSPC:NYSE:index')return globalThis.__gmtMenuFetch(input,options);
      return Promise.resolve(new Response(JSON.stringify({
        detail:'Fixture is offline',code:'connection',kind:'temporary',retryable:true,
      }),{status:503,headers:{'Content-Type':'application/json'}}));
    };
  });
  await button('Search stocks and indices').click();
  const restartedSearch=page.getByRole('dialog',{name:'Search stocks and indices'});
  await button('Indices & ETFs',restartedSearch).click();
  await restartedSearch.getByRole('textbox').fill('^GSPC');
  await restartedSearch.getByTestId('search-result-^GSPC').click();
  const offline=page.getByTestId('chart-error-0');
  await expect(offline).toContainText('Connection interrupted');
  await expect(offline).toContainText('Fixture is offline');
  await expect(offline.getByRole('button',{name:'Retry',exact:true})).toBeVisible();
  await shot('offline');
  await app.evaluate(()=>{globalThis.fetch=globalThis.__gmtMenuFetch;delete globalThis.__gmtMenuFetch;});
  await offline.getByRole('button',{name:'Retry',exact:true}).click();
  await chartReady('0','yahoo:%5EGSPC:NYSE:index');
  // Compare the same raw candles and coordinates on a disposable equity workspace.
  await button('Chart layout').click();
  await button('Layout 1').click();
  await page.getByTestId('watchlist-symbol-ICICIBANK-EQ').click();
  await chartReady('0','yahoo:ICICIBANK.NS:NSE:equity');
  await selectChartStyle(page,'candles');
  await expect.poll(()=>canvas().evaluate(n=>n.__mainSeries.seriesType())).toBe('Candlestick');
  const comparisonRange={from:150,to:200};
  // Both images use the same plot width even when axis labels differ in length.
  const alignViewport=()=>canvas().evaluate((n,range)=>{
    n.__chart.priceScale('right').applyOptions({minimumWidth:120});
    n.__chart.timeScale().setVisibleLogicalRange(range);
  },comparisonRange);
  const capture=async name=>{
    await alignViewport();
    await expect.poll(()=>canvas().evaluate(n=>n.__chart.timeScale().getVisibleLogicalRange())).toEqual(comparisonRange);
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    await shot(name);
  };
  const rawOhlc=await canvas().evaluate(n=>n.__mainSeries.data());
  const anchor=rawOhlc[172];
  const projectAnchor=()=>canvas().evaluate((n,bar)=>({
    width:n.__chart.timeScale().width(),height:n.__chart.panes()[0].getHeight(),
    x:n.__chart.timeScale().timeToCoordinate(bar.time),y:n.__mainSeries.priceToCoordinate(bar.close),
  }),anchor);
  await capture('a2-before-candles');
  const beforeAnchor=await projectAnchor();
  assert.ok(Number.isFinite(beforeAnchor.x)&&Number.isFinite(beforeAnchor.y));
  const creations=Number(await canvas().getAttribute('data-chart-creations'));
  const originalCanvas=await canvas().locator('canvas').first().elementHandle();
  await selectChartStyle(page,'volume-candles');
  await expect.poll(()=>canvas().evaluate(n=>n.__mainSeries.seriesType())).toBe('Custom');
  const volumeRows=await canvas().evaluate(n=>n.__mainSeries.data());
  assert.equal(volumeRows.length,rawOhlc.length);
  for(const [i,row] of volumeRows.entries()){
    for(const field of ['time','open','high','low','close'])assert.equal(row[field],rawOhlc[i][field]);
  }
  assert.ok(new Set(volumeRows.slice(150,201).map(row=>row.volume)).size>=6);
  assert.equal(Number(await canvas().getAttribute('data-chart-creations')),creations+1);
  assert.equal(await originalCanvas.evaluate(node=>node.isConnected),false);
  await expect(canvas().locator('.tv-lightweight-charts')).toHaveCount(1);
  await capture('a2-after-volume-candles');
  const afterAnchor=await projectAnchor();
  assert.equal(afterAnchor.width,beforeAnchor.width,'Identical plot width');
  assert.equal(afterAnchor.height,beforeAnchor.height,'Identical plot height');
  assert.equal(afterAnchor.x,beforeAnchor.x);
  assert.ok(Math.abs(afterAnchor.y-beforeAnchor.y)<=1,'The same drawing anchor projects within one CSS pixel');

  await openInspectionTab(page,'Data Window');
  await canvas().hover({position:{x:260,y:170}});
  const equityInspector=page.getByTestId('chart-data-window');
  await expect(equityInspector).toContainText('Crosshair bar');
  const pickedTime=Number(await equityInspector.getAttribute('data-candle-time'));
  const picked=volumeRows.find(row=>row.time===pickedTime);
  assert.ok(picked && picked.time<volumeRows.at(-1).time);
  for(const field of ['open','high','low','close']){
    const displayed=Number((await equityInspector.getByTestId('inspect-'+field).textContent()).replaceAll(',',''));
    assert.ok(Math.abs(displayed-picked[field])<=0.0051,field);
  }
  await button('Close inspection dock').click();
  await expect.poll(async()=>(await call('/workspace')).panes[0].chart_type).toBe('volume-candles');
  await app.close();
  await launch();
  await expect(button('Active chart type')).toHaveAttribute('data-chart-style','volume-candles');
  await expect.poll(()=>canvas().evaluate(n=>n.__mainSeries.seriesType())).toBe('Custom');
  await selectChartStyle(page,'candles');
  await capture('a3-before-candles');
  const statusBeforeRenko=await call('/api/history/status');
  await selectChartStyle(page,'renko');
  const brickRows=()=>canvas().evaluate(n=>n.__mainSeries.data());
  await expect.poll(async()=>(await brickRows()).length).toBe(rawOhlc.length);
  const settings=page.getByRole('dialog',{name:'Chart settings'});
  const initialRenkoCreations=await canvas().getAttribute('data-chart-creations');
  const size=settings.getByRole('spinbutton',{name:'Renko brick size'});
  await button('Chart settings').click();
  await size.fill('0');
  await expect(settings.getByRole('alert')).toContainText('greater than zero');
  await expect(button('Apply brick size',settings)).toBeDisabled();
  await size.fill('1e-12');
  await button('Apply brick size',settings).click();
  await button('Done',settings).click();
  await expect(pane().getByRole('alert')).toContainText('50,000 bricks');
  assert.deepEqual(await brickRows(),[]);
  await button('Chart settings').click();
  await size.fill('0.5');
  await button('Apply brick size',settings).click();
  await button('Done',settings).click();
  await expect.poll(async()=>(await brickRows()).length).toBe(rawOhlc.length);
  assert.equal(await canvas().getAttribute('data-chart-creations'),initialRenkoCreations);
  const renkoData=await brickRows();
  assert.ok(renkoData.some(p=>p.bricks.length>1));
  assert.ok(renkoData.some(p=>!p.bricks.length));
  for(const [i,row] of renkoData.entries()){
    for(const key of ['time','open','high','low','close'])assert.equal(row[key],rawOhlc[i][key]);
    assert.equal(row.volume,volumeRows[i].volume);
  }
  await expect(pane().locator('.legend-title')).toContainText('Provider time');
  await capture('a3-renko-light');
  await button('Toggle theme').click();
  await expect(page.locator('.theme-dark')).toBeVisible();
  await capture('a3-renko-dark');
  assert.deepEqual(await brickRows(),renkoData);
  await openInspectionTab(page,'Data Window');
  await canvas().hover({position:{x:260,y:170}});
  const renkoInspector=page.getByTestId('chart-data-window');
  await expect(renkoInspector).toContainText('Crosshair bar');
  const selectedTime=Number(await renkoInspector.getAttribute('data-candle-time'));
  const observed=rawOhlc.find(p=>p.time===selectedTime);
  for(const key of ['open','high','low','close']){
    const reading=Number((await renkoInspector.getByTestId('inspect-'+key).textContent()).replaceAll(',',''));
    assert.ok(Math.abs(reading-observed[key])<=0.0051,key);
  }
  await button('Close inspection dock').click();
  await page.getByTestId('drawing-category-lines').click();
  await page.getByTestId('drawing-tool-horizontal').click();
  await canvas().click({position:{x:280,y:230}});
  await page.getByLabel('Edit selected drawing pane 0',{exact:true}).click();
  await page.getByLabel('Drawing line style',{exact:true}).selectOption('dot');
  await button('Done',page.getByRole('dialog',{name:'Drawing settings'})).click();
  const renkoPane=async()=>(await call('/workspace')).panes[0];
  await expect.poll(async()=>Object.values((await renkoPane()).drawing_sets).flat().some(d=>d.dash==='dot')).toBe(true);
  const drawings=(await renkoPane()).drawing_sets;
  const line=Object.values(drawings).flat().find(d=>d.dash==='dot');
  assert.ok(rawOhlc.some(r=>r.time===line.anchors[0].time));
  await button('Historical replay').click();
  await expect(canvas()).toHaveAttribute('data-replay','true');
  const prefix=await brickRows();
  assert.ok(prefix.length>1&&prefix.length<renkoData.length);
  assert.deepEqual(prefix.slice(0,-1),renkoData.slice(0,prefix.length-1));
  await button('Exit replay').click();
  await expect.poll(async()=>(await brickRows()).length).toBe(renkoData.length);
  const statusAfterRenko=await call('/api/history/status');
  for(const field of ['history_requests','provider_requests'])assert.equal(statusAfterRenko[field],statusBeforeRenko[field]);
  await expect.poll(async()=>(await renkoPane()).renko_brick_size).toBe(0.5);
  await app.close();
  await launch();
  await expect(button('Active chart type')).toHaveAttribute('data-chart-style','renko');
  assert.equal((await renkoPane()).renko_brick_size,0.5);
  assert.deepEqual((await renkoPane()).drawing_sets,drawings);
  assert.deepEqual(await brickRows(),renkoData);

  await selectChartStyle(page,'candles');
  await capture('a4-before-candles');
  const kagiStatus=await call('/api/history/status');
  await selectChartStyle(page,'kagi');
  await expect(pane().locator('.legend-title')).toContainText('Kagi · Close · 1 · Provider time');
  const kagiCreations=await canvas().getAttribute('data-chart-creations');
  await button('Chart settings').click();
  const kagiSettings=page.getByRole('dialog',{name:'Chart settings'});
  const reversal=kagiSettings.getByRole('spinbutton',{name:'Kagi reversal amount'});
  await reversal.fill('-1');
  await expect(button('Apply reversal amount',kagiSettings)).toBeDisabled();
  await reversal.fill('0.5');
  await button('Apply reversal amount',kagiSettings).click();
  await button('Done',kagiSettings).click();
  await expect(pane().locator('.legend-title')).toContainText('Kagi · Close · 0.5');
  const kagiRows=()=>canvas().evaluate(n=>n.__mainSeries.data());
  const confirmed=await kagiRows();
  assert.ok(confirmed.some(p=>p.strokes.some(s=>s.yang)));
  assert.ok(confirmed.some(p=>p.strokes.some(s=>!s.yang)));
  for(const [i,p] of confirmed.entries()){
    for(const key of ['time','open','high','low','close'])assert.equal(p[key],rawOhlc[i][key]);
    assert.equal(p.volume,volumeRows[i].volume);
  }
  assert.equal(await canvas().getAttribute('data-chart-creations'),kagiCreations);
  await capture('a4-kagi-dark');
  await button('Toggle theme').click();
  await expect(page.locator('.theme-light')).toBeVisible();
  await capture('a4-kagi-light');
  const lightCreations=await canvas().getAttribute('data-chart-creations');
  assert.deepEqual(await kagiRows(),confirmed);
  await openInspectionTab(page,'Data Window');
  await canvas().hover({position:{x:260,y:170}});
  const kagiInspector=page.getByTestId('chart-data-window');
  await expect(kagiInspector).toContainText('Crosshair bar');
  const kagiTime=Number(await kagiInspector.getAttribute('data-candle-time'));
  const kagiBar=rawOhlc.find(p=>p.time===kagiTime);
  for(const key of ['open','high','low','close']){
    const reading=Number((await kagiInspector.getByTestId('inspect-'+key).textContent()).replaceAll(',',''));
    assert.ok(Math.abs(reading-kagiBar[key])<=0.0051,key);
  }
  await button('Close inspection dock').click();
  await button('Historical replay').click();
  await expect(canvas()).toHaveAttribute('data-replay','true');
  const kagiPrefix=await kagiRows();
  assert.ok(kagiPrefix.length>1&&kagiPrefix.length<confirmed.length);
  assert.deepEqual(kagiPrefix.slice(0,-1),confirmed.slice(0,kagiPrefix.length-1));
  await button('Exit replay').click();
  await expect.poll(async()=>(await kagiRows()).length).toBe(confirmed.length);
  assert.equal(await canvas().getAttribute('data-chart-creations'),lightCreations);
  await page.getByTestId('drawing-category-lines').click();
  await page.getByTestId('drawing-tool-horizontal').click();
  await canvas().click({position:{x:330,y:175}});
  await page.getByLabel('Edit selected drawing pane 0',{exact:true}).click();
  await page.getByLabel('Drawing line style',{exact:true}).selectOption('dash');
  await button('Done',page.getByRole('dialog',{name:'Drawing settings'})).click();
  const oldIds=new Set(Object.values(drawings).flat().map(d=>d.id));
  const added=sets=>Object.values(sets).flat().find(d=>!oldIds.has(d.id)&&d.dash==='dash');
  await expect.poll(async()=>Boolean(added((await renkoPane()).drawing_sets))).toBe(true);
  const kagiDrawings=(await renkoPane()).drawing_sets;
  assert.ok(rawOhlc.some(p=>p.time===added(kagiDrawings).anchors[0].time));
  const afterKagi=await call('/api/history/status');
  for(const field of ['history_requests','provider_requests'])assert.equal(afterKagi[field],kagiStatus[field]);
  await expect.poll(async()=>(await renkoPane()).kagi_reversal_amount).toBe(0.5);
  await app.close();
  await launch();
  await expect(button('Active chart type')).toHaveAttribute('data-chart-style','kagi');
  assert.equal((await renkoPane()).kagi_reversal_amount,0.5);
  assert.deepEqual((await renkoPane()).drawing_sets,kagiDrawings);
  assert.deepEqual(await kagiRows(),confirmed);

  await selectChartStyle(page,'candles');
  await capture('a5-before-candles');
  const initialStatus=await call('/api/history/status');
  await selectChartStyle(page,'point-and-figure');
  const figureData=()=>canvas().evaluate(n=>n.__mainSeries.data());
  const setFigure=async(size,count)=>{
    await button('Chart settings').click();
    const dialog=page.getByRole('dialog',{name:'Chart settings'});
    for(const [field,value,bad] of [['box size',size,'0'],['reversal boxes',count,'1.5']]){
      const input=dialog.getByRole('spinbutton',{name:'Point & Figure '+field,exact:true});
      await input.fill(bad);
      await expect(button('Apply '+field,dialog)).toBeDisabled();
      await input.fill(String(value));
      await button('Apply '+field,dialog).click();
    }
    await button('Done',dialog).click();
  };
  const figureCreations=await canvas().getAttribute('data-chart-creations');
  await setFigure(0.5,2);
  await expect(pane().locator('.legend-title')).toContainText('Point & Figure · Close · 0.5 × 2 · Provider time');
  const figureRows=await figureData();
  for(const mark of ['X','O'])assert.ok(figureRows.some(p=>p.mark===mark&&p.boxes.length>0));
  assert.deepEqual(figureRows.map(p=>[p.time,p.open,p.high,p.low,p.close,p.volume]),
    rawOhlc.map((p,i)=>[p.time,p.open,p.high,p.low,p.close,volumeRows[i].volume]));
  assert.equal(await canvas().getAttribute('data-chart-creations'),figureCreations);
  await capture('a5-point-figure-light');
  await button('Toggle theme').click();
  await expect(page.locator('.theme-dark')).toBeVisible();
  await capture('a5-point-figure-dark');
  assert.deepEqual(await figureData(),figureRows);
  await openInspectionTab(page,'Data Window');
  await canvas().hover({position:{x:260,y:170}});
  const figureInspector=page.getByTestId('chart-data-window');
  await expect(figureInspector).toContainText('Crosshair bar');
  const figureTime=Number(await figureInspector.getAttribute('data-candle-time'));
  const inspected=rawOhlc.find(p=>p.time===figureTime);
  for(const field of ['open','high','low','close']){
    const value=Number((await figureInspector.getByTestId('inspect-'+field).textContent()).replaceAll(',',''));
    assert.ok(Math.abs(value-inspected[field])<=0.0051,field);
  }
  await button('Close inspection dock').click();
  await button('Historical replay').click();
  await expect(canvas()).toHaveAttribute('data-replay','true');
  const figurePrefix=await figureData();
  assert.ok(figurePrefix.length>1&&figurePrefix.length<figureRows.length);
  assert.deepEqual(figurePrefix.slice(0,-1),figureRows.slice(0,figurePrefix.length-1));
  await button('Exit replay').click();
  await expect.poll(async()=>(await figureData()).length).toBe(figureRows.length);
  await page.getByTestId('drawing-category-lines').click();
  await page.getByTestId('drawing-tool-horizontal').click();
  await canvas().click({position:{x:350,y:180}});
  await page.getByLabel('Edit selected drawing pane 0',{exact:true}).click();
  await page.getByLabel('Drawing line style',{exact:true}).selectOption('dash');
  await button('Done',page.getByRole('dialog',{name:'Drawing settings'})).click();
  const priorDrawingIds=new Set(Object.values(kagiDrawings).flat().map(d=>d.id));
  const newDrawing=sets=>Object.values(sets).flat().find(d=>!priorDrawingIds.has(d.id)&&d.dash==='dash');
  await expect.poll(async()=>Boolean(newDrawing((await renkoPane()).drawing_sets))).toBe(true);
  const figureDrawings=(await renkoPane()).drawing_sets;
  assert.ok(rawOhlc.some(p=>p.time===newDrawing(figureDrawings).anchors[0].time));
  const figureStatus=await call('/api/history/status');
  for(const key of ['history_requests','provider_requests'])assert.equal(figureStatus[key],initialStatus[key]);
  await button('Chart layout').click();
  await button('Layout 2').click();
  await expect(pane('1')).toBeVisible();
  await canvas('1').click({position:{x:110,y:100}});
  await selectChartStyle(page,'point-and-figure');
  await setFigure(2,4);
  const figureSettings=async()=>(await call('/workspace')).panes.slice(0,2).map(p=>[p.chart_type,p.point_figure_box_size,p.point_figure_reversal_boxes]);
  const expectedSettings=[['point-and-figure',0.5,2],['point-and-figure',2,4]];
  await expect.poll(figureSettings).toEqual(expectedSettings);
  await app.close();await launch();
  await expect(pane('1').locator('.legend-title')).toContainText('Point & Figure · Close · 2 × 4');
  await expect(pane().locator('.legend-title')).toContainText('Point & Figure · Close · 0.5 × 2');
  assert.deepEqual(await figureSettings(),expectedSettings);
  assert.deepEqual(await figureData(),figureRows);
  assert.deepEqual((await renkoPane()).drawing_sets,figureDrawings);

  await canvas('0').click({position:{x:90,y:160}});
  await button('Chart layout').click();
  await button('Layout 1').click();
  await selectChartStyle(page,'candles');
  // Start the request measurement after restoring a saved single-pane layout.
  // The preceding two-pane restart can still be completing deferred history reads.
  await expect.poll(async()=>{const w=await call('/workspace');return [w.layout,w.panes[0].chart_type];}).toEqual([1,'candles']);
  await app.close();await launch();
  await expect.poll(()=>canvas().evaluate(n=>n.__mainSeries?.data().length)).toBe(rawOhlc.length);
  await capture('a6-before-candles');
  const rangeStart=await call('/api/history/status');
  const rawStudies=await canvas().getAttribute('data-study-series');
  const candleCreations=Number(await canvas().getAttribute('data-chart-creations'));
  const readRanges=()=>canvas().evaluate(n=>n.__mainSeries.data());
  const rangeSize=async value=>{
    await button('Chart settings').click();
    const dialog=page.getByRole('dialog',{name:'Chart settings'});
    const input=dialog.getByRole('spinbutton',{name:'Range Bars size'});
    for(const invalid of ['0','-1','1000000000001']){
      await input.fill(invalid);
      await expect(button('Apply range size',dialog)).toBeDisabled();
    }
    await input.fill(String(value));
    await button('Apply range size',dialog).click();
    await button('Done',dialog).click();
  };
  await selectChartStyle(page,'range-bars');
  await expect(pane().locator('.legend-title')).toContainText('Range Bars · Close · 1 · Provider time');
  await expect(canvas()).toHaveAttribute('data-chart-creations',String(candleCreations+1));
  const rangeCreations=await canvas().getAttribute('data-chart-creations');
  await rangeSize(0.5);
  await expect(pane().locator('.legend-title')).toContainText('Range Bars · Close · 0.5 · Provider time');
  const ranges=await readRanges();
  assert.ok(ranges.some(p=>p.completedBars.length>1));
  assert.ok(ranges.some(p=>p.workingBar&&p.workingBar.high>p.workingBar.low));
  assert.deepEqual(ranges.map(p=>[p.time,p.open,p.high,p.low,p.close,p.volume]),
    rawOhlc.map((p,i)=>[p.time,p.open,p.high,p.low,p.close,volumeRows[i].volume]));
  assert.equal(await canvas().getAttribute('data-study-series'),rawStudies);
  assert.equal(await canvas().getAttribute('data-chart-creations'),rangeCreations);
  await capture('a6-range-bars-dark');
  await button('Toggle theme').click();
  await expect(page.locator('.theme-light')).toBeVisible();
  await capture('a6-range-bars-light');
  assert.deepEqual(await readRanges(),ranges);
  await openInspectionTab(page,'Data Window');
  await canvas().hover({position:{x:260,y:170}});
  const rangeInspector=page.getByTestId('chart-data-window');
  await expect(rangeInspector).toContainText('Crosshair bar');
  const sourceTime=Number(await rangeInspector.getAttribute('data-candle-time'));
  const sourceBar=rawOhlc.find(p=>p.time===sourceTime);
  for(const field of ['open','high','low','close']){
    const reading=Number((await rangeInspector.getByTestId('inspect-'+field).textContent()).replaceAll(',',''));
    assert.ok(Math.abs(reading-sourceBar[field])<=0.0051,field);
  }
  await button('Close inspection dock').click();
  await button('Historical replay').click();
  await expect(canvas()).toHaveAttribute('data-replay','true');
  const rangePrefix=await readRanges();
  assert.ok(rangePrefix.length>1&&rangePrefix.length<ranges.length);
  assert.deepEqual(rangePrefix.slice(0,-1),ranges.slice(0,rangePrefix.length-1));
  await button('Exit replay').click();
  await expect.poll(async()=>(await readRanges()).length).toBe(ranges.length);
  await page.getByTestId('drawing-category-lines').click();
  await page.getByTestId('drawing-tool-horizontal').click();
  await canvas().click({position:{x:265,y:200}});
  await page.getByLabel('Edit selected drawing pane 0',{exact:true}).click();
  await page.getByLabel('Drawing line style',{exact:true}).selectOption('dash');
  await button('Done',page.getByRole('dialog',{name:'Drawing settings'})).click();
  const beforeRangeIds=new Set(Object.values(figureDrawings).flat().map(d=>d.id));
  const rangeDrawing=sets=>Object.values(sets).flat().find(d=>!beforeRangeIds.has(d.id)&&d.dash==='dash');
  await expect.poll(async()=>Boolean(rangeDrawing((await renkoPane()).drawing_sets))).toBe(true);
  const rangeDrawings=(await renkoPane()).drawing_sets;
  assert.ok(rawOhlc.some(p=>p.time===rangeDrawing(rangeDrawings).anchors[0].time));
  const rangeEnd=await call('/api/history/status');
  for(const key of ['history_requests','provider_requests'])assert.equal(rangeEnd[key],rangeStart[key],key+' after changing the range style and settings');
  await button('Chart layout').click();
  await button('Layout 2').click();
  await canvas('1').click({position:{x:110,y:100}});
  await selectChartStyle(page,'range-bars');
  await rangeSize(4);
  const rangeSettings=async()=>(await call('/workspace')).panes.slice(0,2).map(p=>[p.chart_type,p.range_bar_size]);
  const expectedRanges=[['range-bars',0.5],['range-bars',4]];
  await expect.poll(rangeSettings).toEqual(expectedRanges);
  await app.close();await launch();
  await expect(pane('1').locator('.legend-title')).toContainText('Range Bars · Close · 4 · Provider time');
  await expect(pane().locator('.legend-title')).toContainText('Range Bars · Close · 0.5 · Provider time');
  assert.deepEqual(await rangeSettings(),expectedRanges);
  assert.deepEqual(await readRanges(),ranges);
  assert.deepEqual((await renkoPane()).drawing_sets,rangeDrawings);
  assert.deepEqual(errors,[]);
  await writeFile(join(output,'native-check.json'),JSON.stringify({reports,collision,range:firstRange,styleRequests:0,errors},null,2));
  console.log('PASS 19 real styles, anchored/scrollable menu, keyboard and outside dismissal, pane independence, replay, exact restart, source, stale and offline visibility, zero extra histories.');
}finally{
  await app?.close();
}
