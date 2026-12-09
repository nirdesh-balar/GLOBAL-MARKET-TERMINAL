import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron, expect, sourceElectron} from './isolated-electron.mjs';
import {captureFailure} from './native-ui-failure-evidence.mjs';
import {paneHistoryState, startHistoryProbe, readBopEvidence, reportBopFailure} from './bop-history-evidence.mjs';
import {moveCrosshairToCandle} from './chart-crosshair.mjs';
import {openInspectionTab,selectChartStyle} from './chart-menu-controls.mjs';

const profile = await mkdtemp(join(tmpdir(), 'gmt-bop-'));
const output = 'test-results/balance-of-power';
const errors = [];
let app, page, functionalError;
const button = name => page.getByRole('button', {name, exact:true});
const canvas = () => page.getByTestId('pane-0').locator('.chart-canvas');
const request = path => page.evaluate(p => window.terminal.request(p), path);
async function launch() {
  app = await _electron.launch({executablePath:sourceElectron, args:['.'], env:{
    ...process.env, IMT_TEST_DATA_DIR:profile, IMT_UI_FIXTURE:'1', IMT_VOLUME_REDESIGN_UI:'1', IMT_BOP_UI:'1', IMT_ADVANCED_INTERVAL_UI:'1', IMT_OFFLINE:'1',
  }});
  page = await app.firstWindow();
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({width:1440, height:834});
  await expect(button('Indicators')).toBeVisible({timeout:45000});
}
const name = 'Balance of Power', red='#ff5252', teal='#22abcd', violet='#ab44dc';
const report = {};
const shot = label => page.screenshot({path:join(output,label+'.png')});
const dialog = () => page.getByRole('dialog',{name:'Indicator settings',exact:true});
const field = label => dialog().getByLabel(label,{exact:true});
const tab = label => dialog().getByRole('tab',{name:label,exact:true}).click();
const apply = () => button('Apply settings').click();
const manage = () => page.getByRole('button',{name:/^Active indicators/}).click();
const edit = id => button('Settings '+id).click();
const levels = () => field('Reference levels');
const legend = id => page.getByTestId('study-controls-0-'+id);
const object = id => page.locator('[data-object-id="'+id+'"]');
const reading = id => page.locator('[data-inspected-study="'+id+'"] [data-output="Balance of Power"]');
const lastId = async () => (await page.locator('.active-indicators .indicator-row').last().getAttribute('data-testid')).slice(10);
const bars = () => canvas().evaluate(el=>el.__mainSeries.data());
const workspace = () => request('/workspace');
const expected = b => b.high===b.low ? null : (b.close-b.open)/(b.high-b.low);
async function counters() {
  const h = await request('/api/history/status'), s = await request('/api/streams/status');
  const values = {history:h.history_requests,provider:h.provider_requests,subscriptions:s.subscriptions,
    charts:Number(await canvas().getAttribute('data-chart-creations')),quotes:h.quote_provider_requests};
  for(const value of Object.values(values)) assert.ok(Number.isFinite(value));
  assert.ok(values.charts>0);
  return values;
}
function rendered(color) {
  return canvas().evaluate((el,color) => el.__chart.panes().slice(1).flatMap(pane =>
    pane.getSeries().filter(s=>s.seriesType()==='Line' && s.options().color.startsWith(color)).map(s=>{
      const opts=s.options();
      return {pane:pane.paneIndex(), type:s.seriesType(), scale:s.priceScale().options().mode,
        color:opts.color,width:opts.lineWidth,style:opts.lineStyle,precision:opts.priceFormat.precision,
        label:opts.lastValueVisible,levels:s.priceLines().map(l=>l.options().price),points:s.data()};
    })),color);
}
const line = async color => (await rendered(color))[0];
const assertLevels = (color, values) => expect.poll(async()=>(await line(color))?.levels).toEqual(values);
async function assertPoints(color, source) {
  // The chart library can omit whitespace from its public data array.
  assert.ok(source.length>1);
  const lastValue=source.findLast(b=>expected(b)!==null);
  await expect.poll(async()=>(await line(color))?.points.findLast(p=>p.value!==undefined)?.time).toBe(lastValue.time);
  const points=new Map((await line(color)).points.map(p=>[p.time,p.value]));
  for(const b of source){
    const v=expected(b);
    if(v===null)assert.equal(points.get(b.time),undefined);
    else assert.ok(Math.abs(points.get(b.time)-v)<1e-10,JSON.stringify(b));
  }
  return points;
}
async function historical(id,b){
  await moveCrosshairToCandle(page,canvas(),b.time);
  await expect(page.getByTestId('chart-data-window')).toHaveAttribute('data-candle-time',String(b.time));
  const v=expected(b);
  if(v===null) {
    await expect(reading(id)).toHaveText('Unavailable');
    assert.equal(await reading(id).getAttribute('data-value'),null);
  } else {
    await expect(reading(id)).toHaveText(v.toFixed(4));
    assert.equal(Number(await reading(id).getAttribute('data-value')),v);
  }
}
async function setStyle(color,width,style,opacity){
  await tab('Style');
  await field(name+' color').fill(color);
  await field(name+' width').selectOption(String(width));
  await field(name+' style').selectOption(String(style));
  await field(name+' opacity').fill(String(opacity));
}
async function assertStyle(color,width,style,alpha){
  await expect.poll(async()=>{
    const s=await line(color);
    return s && [s.type,s.color,s.width,s.style,s.scale,s.pane>0];
  }).toEqual(['Line',color+alpha,width,style,0,true]);
}
await mkdir(output, {recursive:true});
try {
  await launch();
  await button('Chart layout').click();
  await button('Layout 1').click();
  await page.getByTestId('watchlist-symbol-ICICIBANK-EQ').click();
  await button('Active timeframe 15m').click();
  await expect(canvas()).toHaveAttribute('data-history-interval','15m',{timeout:30000});
  await expect.poll(() => canvas().evaluate(el => el.__mainSeries.data().length)).toBeGreaterThan(20);
  report.before=await counters();
  await button('Indicators').click();
  for(const term of ['BOP',name]){
    await page.getByLabel('Search indicators').fill(term);
    await expect(page.locator('.indicator-catalog button[aria-label^="Add "]')).toHaveCount(1);
    await expect(button('Add '+name)).toBeEnabled();
  }
  await button('Add '+name).click();await manage();
  const first=await lastId();
  await assertLevels(red,[0]);
  assert.equal((await rendered(red)).length,1);
  assert.equal((await line(red)).style,0);
  await edit(first);await tab('Inputs');
  for(const key of ['Length','Indicator source'])await expect(field(key)).toHaveCount(0);
  await expect(levels()).toHaveValue('0');
  await tab('Style');
  await expect(field(name+' color')).toHaveValue(red);
  await field('Line color').fill('#aabbcc');await field('Line width').selectOption('4');
  await field('Line style').selectOption('3');await field('Line opacity').fill('0.4');
  await apply();await assertStyle('#aabbcc',4,3,'66');
  await edit(first);await tab('Style');await field('Line style').selectOption('4');
  await field('Indicator visible').uncheck();await apply();
  await expect.poll(()=>rendered('#aabbcc')).toEqual([]);
  await edit(first);await tab('Style');await field('Indicator visible').check();await apply();
  await assertStyle('#aabbcc',4,4,'66');
  await edit(first);await levels().fill('-.5, .75');
  await setStyle(teal,3,2,.5);await field('Precision').selectOption('4');
  await field('Labels on price scale').check();await apply();
  await assertStyle(teal,3,2,'80');await assertLevels(teal,[-.5,.75]);
  assert.equal((await line(teal)).precision,4);assert.equal((await line(teal)).label,true);
  const source=await bars(),points=await assertPoints(teal,source);
  await edit(first);await levels().fill('12');await tab('Visibility');await field('Minutes').uncheck();
  await button('Cancel').click();await assertLevels(teal,[-.5,.75]);
  await edit(first);await tab('Visibility');await expect(field('Minutes')).toBeChecked();
  await tab('Style');await field('Show '+name).uncheck();await apply();
  await expect.poll(()=>rendered(teal)).toEqual([]);
  await edit(first);await tab('Style');await field('Show '+name).check();
  await field('Labels on price scale').uncheck();await field('Values in status line').uncheck();await apply();
  await expect.poll(async()=>(await line(teal))?.label).toBe(false);
  await expect(legend(first).locator('[data-study-output]')).toHaveCount(0);
  await edit(first);await tab('Style');await field('Values in status line').check();
  await button('Defaults').click();await button('Save as default').click();await apply();
  await manage();await button('Add '+name).click();await manage();
  const second=await lastId();assert.notEqual(first,second);
  await expect.poll(async()=>(await rendered(teal)).map(s=>[s.levels,s.style,s.width])).toEqual([[[-.5,.75],2,3],[[-.5,.75],2,3]]);
  await edit(second);await levels().fill('');await setStyle(violet,2,1,.8);
  await tab('Visibility');await field('Days').uncheck();await apply();
  await assertStyle(violet,2,1,'cc');await assertLevels(violet,[]);await assertLevels(teal,[-.5,.75]);
  assert.notEqual((await line(teal)).pane,(await line(violet)).pane);
  assert.deepEqual((await line(violet)).points,(await line(teal)).points);
  await edit(first);await button('Defaults').click();await button('Reset settings').click();
  await expect(levels()).toHaveValue('0');await apply();await assertLevels(red,[0]);
  await assertLevels(violet,[]);await assertStyle(violet,2,1,'cc');
  await edit(first);await setStyle(teal,3,2,.5);await field('Precision').selectOption('4');await apply();
  await button('Close indicators').click();
  await openInspectionTab(page,'Object Tree');
  for(const id of [first,second]){
    await expect(object(id)).toHaveCount(1);await expect(object(id)).toContainText(name);
  }
  await object(second).getByRole('button',{name:/^Edit /}).click();
  await tab('Style');await expect(field(name+' color')).toHaveValue(violet);await button('Cancel').click();
  await object(second).getByRole('button',{name:/^Hide /}).click();
  await expect.poll(()=>rendered(violet)).toEqual([]);await assertLevels(teal,[0]);
  await object(second).getByRole('button',{name:/^Show /}).click();await assertLevels(violet,[]);
  await openInspectionTab(page,'Data Window');
  const group=source.findIndex((b,i)=>i>=source.length-15 && expected(b)===.25 && i+4<source.length);
  assert.ok(group>=0);const sample=source.slice(group,group+5);
  assert.deepEqual(sample.map(expected),[.25,-.25,0,null,.75]);
  for(const b of sample){
    await historical(first,b);
    assert.equal(points.get(b.time)??null,expected(b));
  }
  await shot('dark-historical-reading');
  report.beforeTheme=await counters();
  for(const key of ['history','provider','subscriptions','charts']) assert.equal(report.beforeTheme[key],report.before[key],key);
  const darkBackground = await canvas().evaluate(el=>el.__chart.options().layout.background.color);
  await button('Toggle theme').click();
  await expect.poll(()=>canvas().evaluate(el=>el.__chart.options().layout.background.color)).not.toBe(darkBackground);
  await assertLevels(teal,[0]);
  // The global theme replaces the chart. Wait for its native plot and range to
  // settle before mapping a fresh physical pointer position in the new chart.
  await expect.poll(()=>canvas().evaluate(async el=>{
    const scale=el.__chart.timeScale();
    const position=()=>JSON.stringify([scale.width(),scale.getVisibleLogicalRange(),el.__mainSeries.data().length]);
    const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
    const initial=position();await frame();await frame();
    return initial===position() && el.__mainSeries.data().length>0;
  })).toBe(true);
  await historical(first,sample[2]);await assertStyle(teal,3,2,'80');
  await assertLevels(teal,[0]);await expect(legend(first)).toBeVisible();await shot('light-historical-reading');
  report.afterTheme=await counters();
  await button('Close inspection dock').click();
  await button('Indicators').click();await manage();await edit(first);
  await tab('Style');await expect(field(name+' color')).toHaveValue(teal);await shot('light-settings');
  await button('Cancel').click();
  await page.getByLabel('Preset name').fill('Pressure pair');await button('Save preset').click();
  await button('Close indicators').click();
  await expect.poll(async()=>(await workspace()).presets.some(p=>p.name==='Pressure pair')).toBe(true);
  report.after=await counters();
  for(const key of ['history','provider','subscriptions','charts'])assert.equal(report.after[key],report.afterTheme[key],key);
  for(const type of ['heikin-ashi','renko','candles']){
    const creations=Number(await canvas().getAttribute('data-chart-creations'));
    await selectChartStyle(page,type);
    await expect(button('Active chart type')).toHaveAttribute('data-chart-style',type);
    await expect.poll(async()=>Number(await canvas().getAttribute('data-chart-creations'))).toBeGreaterThan(creations);
    await assertPoints(teal,source);
  }
  await button('Historical replay').click();await expect(canvas()).toHaveAttribute('data-replay','true');
  await page.getByLabel('Replay position').fill(String(group+2));
  for(const i of [group+2,group+3,group+4]){
    if(i!==group+2)await button('Step replay').click();
    const prefix=source.slice(0,i+1);
    await expect(canvas()).toHaveAttribute('data-last-rendered-time',String(source[i].time));
    await assertPoints(teal,prefix);
    assert.ok((await line(teal)).points.every(p=>p.time<=source[i].time));
    await openInspectionTab(page,'Data Window');await historical(first,source[i]);
  }
  await button('Exit replay').click();await assertPoints(teal,source);await button('Close inspection dock').click();
  await app.close();app=null;await launch();
  await assertLevels(violet,[]);await assertLevels(teal,[0]);await assertStyle(violet,2,1,'cc');
  await expect(legend(first).locator('.study-legend-name')).toHaveText(name);
  await expect(legend(second).locator('.study-legend-name')).toHaveText(name);
  const before = await readBopEvidence(() => page.evaluate(paneHistoryState));
  await readBopEvidence(() => app.evaluate(startHistoryProbe));
  const stopProbe = () => app.evaluate(() => globalThis.__gmtBopProbe?.() ?? null);
  const started = performance.now();
  let phase = 'click';
  try {
    await button('Active timeframe 1d').click();
    phase = 'history-assertion';
    await expect(canvas()).toHaveAttribute('data-history-interval','1d');
  } catch (error) {
    await reportBopFailure(error, {phase, before, rendererErrors:errors.length, elapsedMs:Math.round(performance.now()-started)}, async () => {
      const [after, network] = await Promise.all([page.evaluate(paneHistoryState).catch(() => null), stopProbe().catch(() => null)]);
      return {after, network};
    });
  }
  await readBopEvidence(stopProbe);
  await expect.poll(()=>rendered(violet)).toEqual([]);
  await assertPoints(teal,await bars());
  await button('Active timeframe menu').click();await button('Add custom interval').click();
  await page.getByLabel('Interval unit').selectOption('m');await page.getByLabel('Interval count').fill('10');
  await button('Add interval').click();await button('Select 10m interval').click();
  await expect(canvas()).toHaveAttribute('data-history-interval','10m');await assertLevels(violet,[]);
  const custom=await bars();await assertPoints(teal,custom);await assertPoints(violet,custom);
  await button('Indicators').click();await manage();await edit(second);await tab('Visibility');
  await expect(field('Days')).not.toBeChecked();await field('Minutes').uncheck();await apply();
  await expect.poll(()=>rendered(violet)).toEqual([]);await assertPoints(teal,custom);
  await edit(second);await tab('Visibility');await field('Minutes').check();await field('Days').check();
  await apply();await assertPoints(violet,custom);await button('Close indicators').click();
  await button('Active timeframe 1d').click();await expect(canvas()).toHaveAttribute('data-history-interval','1d');
  await assertLevels(violet,[]);await assertStyle(violet,2,1,'cc');
  await openInspectionTab(page,'Object Tree');
  await object(first).getByRole('button',{name:/^Remove /}).click();await expect(object(first)).toHaveCount(0);
  await assertLevels(violet,[]);await expect(object(second)).toHaveCount(1);await button('Close inspection dock').click();
  await button('Indicators').click();await manage();
  await page.getByLabel('Load indicator preset').selectOption({label:'Pressure pair'});await button('Load preset').click();
  await button('Close indicators').click();await assertLevels(teal,[0]);
  await button('Active timeframe 15m').click();await assertLevels(violet,[]);
  await assertStyle(teal,3,2,'80');await assertStyle(violet,2,1,'cc');
  assert.deepEqual(errors,[]);
  console.log('PASS BOP numerical rendering, lines, style, themes, visibility, defaults, independent instances, preset, inspection, replay, projection, lifecycle and restart.');
} catch(error) {
  functionalError = error;
  try {
    await captureFailure({script:'balance-of-power-ui.mjs',directory:output,error,page,errors,observations:{}});
  } finally { throw error; }
} finally {
  try {
    try { await writeFile(join(output,'renderer.json'),JSON.stringify({...report,errors},null,2)); }
    finally { try { await app?.close(); } finally { await rm(profile,{recursive:true,force:true}); } }
  } catch (cleanupError) {
    if (!functionalError) throw cleanupError;
    console.error('GMT BOP finalization incomplete');
  }
}
