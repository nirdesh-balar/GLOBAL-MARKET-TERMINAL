import assert from 'node:assert/strict';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron,expect,sourceElectron} from './isolated-electron.mjs';
import {moveCrosshairToCandle} from './chart-crosshair.mjs';
import {openInspectionTab} from './chart-menu-controls.mjs';

const profile=await mkdtemp(join(tmpdir(),'gmt-envelope-'));
const output='test-results/envelope-ui', errors=[], report={};
const names=['Envelope Upper','Envelope Basis','Envelope Lower'];
const colors=['#28b9cd','#fde628','#db536f'];
let app,page,id;
const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true});
const canvas=()=>page.getByTestId('pane-0').locator('.chart-canvas');
const dialog=()=>page.getByRole('dialog',{name:'Indicator settings',exact:true});
const tab=name=>dialog().getByRole('tab',{name,exact:true});
const field=name=>dialog().getByLabel(name,{exact:true});
const shot=name=>page.screenshot({path:join(output,name+'.png')});
const request=path=>page.evaluate(p=>window.terminal.request(p),path);
const state=()=>request('/workspace');
const summary=()=>canvas().evaluate((node,id)=>JSON.parse(node.dataset.studySeries).filter(s=>s.id===id),id);
const manage=()=>page.getByRole('button',{name:/^Active indicators/}).click();
const edit=()=>button('Settings '+id).click();
const apply=()=>button('Apply settings',dialog()).click();
const legend=()=>page.getByTestId('study-legend-0-'+id);
const launch=async()=>{
  app=await _electron.launch({executablePath:sourceElectron,args:['.'],env:{...process.env,IMT_TEST_DATA_DIR:profile,IMT_UI_FIXTURE:'1',IMT_VOLUME_REDESIGN_UI:'1',IMT_ADVANCED_INTERVAL_UI:'1',IMT_OFFLINE:'1'}});
  page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));
  await page.setViewportSize({width:1440,height:834});
  await expect(button('Indicators')).toBeVisible({timeout:45000});
};
const counters=async()=>{
  const perf=await request('/api/history/status'), stream=await request('/api/streams/status');
  const result={history:perf.history_requests,provider:perf.provider_requests,subscriptions:stream.subscriptions,created:Number(await canvas().getAttribute('data-chart-creations'))};
  for(const v of Object.values(result))assert.ok(Number.isFinite(v));
  assert.ok(result.created>0);return result;
};
const rendered=()=>canvas().evaluate((el,colors)=>el.__chart.panes()[0].getSeries().filter(s=>colors.some(c=>s.options().color?.startsWith(c))).map(s=>{
  const o=s.options();return {type:s.seriesType(),color:o.color,width:o.lineWidth,style:o.lineStyle,label:o.lastValueVisible,precision:o.priceFormat.precision,last:s.data().at(-1)};
}),colors);
await mkdir(output,{recursive:true});
try{
  await launch();await button('Chart layout').click();await button('Layout 1').click();
  await page.getByTestId('watchlist-symbol-ICICIBANK-EQ').click();await button('Active timeframe 15m').click();
  await expect(canvas()).toHaveAttribute('data-history-interval','15m',{timeout:30000});
  await expect.poll(()=>canvas().evaluate(n=>n.__mainSeries.data().length)).toBeGreaterThan(20);
  report.before=await counters();
  await button('Indicators').click();
  for(const term of ['Envelope','MA Envelope','Moving Average Envelope']){
    await page.getByLabel('Search indicators').fill(term);
    await expect(page.locator('.indicator-catalog button[aria-label^="Add "]')).toHaveCount(1);
    await expect(button('Add Envelope')).toBeEnabled();
  }
  await button('Favorite Envelope').click();await expect(button('Favorite Envelope')).toHaveAttribute('aria-pressed','true');
  await shot('search');await button('Add Envelope').click();await manage();
  id=(await page.locator('.active-indicators .indicator-row').last().getAttribute('data-testid')).slice(10);
  await expect.poll(async()=>(await summary()).map(s=>s.name)).toEqual(names);
  assert.ok((await summary()).every(s=>s.pane==='main'&&s.valid>0));
  await button('Close indicators').click();await shot('dark-sma');
  await legend().hover();await page.getByTestId('legend-settings-'+id).click();
  await tab('Inputs').click();
  for(const [label,value] of [['Length','20'],['Moving average type','sma'],['Indicator source','close'],['Envelope percentage','10']])await expect(field(label)).toHaveValue(value);
  await shot('inputs');await field('Length').fill('3');await field('Envelope percentage').fill('2.125');
  await field('Moving average type').selectOption('ema');await field('Indicator source').selectOption('open');
  await tab('Style').click();
  for(const [i,name] of names.entries()){
    await field(name+' color').fill(colors[i]);await field(name+' width').selectOption(String(i+2));
    await field(name+' style').selectOption(String(i+1));await field(name+' opacity').fill('0.5');
  }
  await field('Fill color').fill('#25a84c');await field('Fill opacity').fill('0.24');
  await field('Precision').selectOption('3');await field('Labels on price scale').uncheck();
  await field('Inputs in status line').uncheck();await shot('style');
  await tab('Visibility').click();await shot('visibility');await apply();
  await expect.poll(async()=>(await rendered()).length).toBe(3);
  report.lines=await rendered();
  for(const [i,line] of report.lines.entries()){
    assert.deepEqual([line.type,line.color,line.width,line.style,line.label,line.precision],['Line',colors[i]+'80',i+2,i+1,false,3]);
  }
  await expect(legend().locator('.study-legend-name')).toHaveText('Envelope');
  await expect(legend().locator('[data-study-output]')).toHaveCount(3);
  await shot('ema-fill-lines');
  // Exercise the attached primitive on the real renderer's canvas paint path.
  await page.evaluate(()=>{
    const original=CanvasRenderingContext2D.prototype.fill;
    window.envelopePaint={count:0,ms:0};
    CanvasRenderingContext2D.prototype.fill=function(...args){
      if(this.fillStyle!=='#25a84c'||Math.abs(this.globalAlpha-.24)>.001)return original.apply(this,args);
      const before=performance.now();try{return original.apply(this,args);}finally{window.envelopePaint.count++;window.envelopePaint.ms+=performance.now()-before;}
    };
  });
  await canvas().evaluate(n=>n.__chart.timeScale().scrollToPosition(1,false));
  await expect.poll(()=>page.evaluate(()=>window.envelopePaint.count)).toBeGreaterThan(0);
  report.fillPaint=await page.evaluate(()=>window.envelopePaint);
  await openInspectionTab(page,'Object Tree');
  await expect(page.locator('[data-object-id="'+id+'"]')).toHaveCount(1);await shot('object-tree');
  await openInspectionTab(page,'Data Window');
  const data=await canvas().evaluate(n=>n.__mainSeries.data().filter(x=>x.open!=null));
  const idx=data.length-8,time=data[idx].time;
  let mid=(data[0].open+data[1].open+data[2].open)/3;
  for(let i=3;i<=idx;i++)mid=(mid+data[i].open)/2;
  await moveCrosshairToCandle(page,canvas(),time);
  const inspector=page.getByTestId('chart-data-window');
  await expect(inspector).toHaveAttribute('data-candle-time',String(time));
  const inspected=await inspector.locator('[data-inspected-study="'+id+'"] [data-output]').evaluateAll(nodes=>nodes.map(n=>[n.dataset.output,Number(n.dataset.value)]));
  assert.deepEqual(inspected.map(x=>x[0]),names);
  for(const [i,expected] of [mid*1.02125,mid,mid*.97875].entries())assert.ok(Math.abs(inspected[i][1]-expected)<.00051,JSON.stringify(inspected));
  report.historical={time,inspected};await shot('historical-data-window');
  await button('Close inspection dock').click();
  await button('Indicators').click();await manage();await edit();await tab('Style').click();
  await field('Show Envelope Upper').uncheck();await field('Values in status line').uncheck();await apply();
  await expect.poll(async()=>(await rendered()).length).toBe(2);
  assert.ok((await summary()).every(s=>!s.cloud));await expect(legend().locator('[data-study-output]')).toHaveCount(0);
  await edit();await tab('Style').click();await field('Show Envelope Upper').check();await field('Values in status line').check();
  await field('Background fill').uncheck();await apply();await expect.poll(async()=>(await rendered()).length).toBe(3);
  assert.ok((await summary()).every(s=>!s.cloud));
  await edit();await tab('Style').click();await field('Background fill').check();await tab('Visibility').click();
  await field('Minutes').uncheck();await apply();await expect.poll(summary).toEqual([]);
  await edit();await tab('Visibility').click();await field('Minutes').check();await apply();
  await expect.poll(async()=>(await summary()).some(s=>s.cloud)).toBe(true);
  for(const exit of ['Cancel','Escape']){
    await edit();await tab('Inputs').click();await field('Envelope percentage').fill('99');
    if(exit==='Escape')await page.keyboard.press('Escape');else await button('Cancel',dialog()).click();
    await expect(dialog()).toHaveCount(0);
  }
  await edit();await tab('Inputs').click();await expect(field('Envelope percentage')).toHaveValue('2.125');
  await button('Defaults',dialog()).click();await button('Save as default',dialog()).click();await button('Cancel',dialog()).click();
  await manage();await button('Add Envelope').click();await manage();
  const second=(await page.locator('.active-indicators .indicator-row').last().getAttribute('data-testid')).slice(10);
  assert.notEqual(second,id);await button('Settings '+second).click();await tab('Inputs').click();
  await expect(field('Envelope percentage')).toHaveValue('2.125');
  await button('Defaults',dialog()).click();await button('Reset settings',dialog()).click();
  await expect(field('Envelope percentage')).toHaveValue('10');await apply();
  await page.getByLabel('Preset name').fill('Two channels');await button('Save preset').click();
  await button('Close indicators').click();await expect.poll(async()=>(await state()).presets.some(p=>p.name==='Two channels')).toBe(true);
  report.after=await counters();assert.deepEqual(report.after,report.before);
  await button('Toggle theme').click();await page.setViewportSize({width:930,height:700});await shot('light-narrow');
  await app.close();app=null;await launch();
  await expect.poll(async()=>(await summary()).length).toBe(3);await shot('restored');
  const w=await state(),pair=w.panes[0].indicators.filter(i=>i.kind==='ENVELOPE');
  assert.deepEqual(pair.map(i=>[i.id,i.length,i.envelope.percentage]),[[id,3,2.125],[second,20,10]]);
  assert.deepEqual(w.presets.find(p=>p.name==='Two channels').indicators.filter(i=>i.kind==='ENVELOPE'),pair);
  assert.equal(w.indicator_defaults.ENVELOPE.envelope.basis,'ema');
  assert.ok(w.study_library.favorites.includes('ENVELOPE') && w.study_library.recent.includes('ENVELOPE'));
  assert.equal((await page.locator('.terminal-header').boundingBox()).height,46);
  await button('Active timeframe menu').click();await button('Add custom interval').click();
  await page.getByLabel('Interval unit').selectOption('m');await page.getByLabel('Interval count').fill('10');
  await button('Add interval').click();await button('Select 10m interval').click();
  await expect(canvas()).toHaveAttribute('data-history-interval','10m',{timeout:30000});
  await expect.poll(async()=>(await summary()).filter(s=>s.valid>0).length).toBe(3);
  await openInspectionTab(page,'Object Tree');
  await page.locator('[data-object-id="'+id+'"]').getByRole('button',{name:/^Edit /}).click();
  await tab('Inputs').click();await field('Envelope percentage').fill('100');await apply();
  await openInspectionTab(page,'Data Window');
  const lower=()=>page.locator('[data-inspected-study="'+id+'"] [data-output="Envelope Lower"]');
  await expect(lower()).toHaveAttribute('data-value','0');
  await button('Historical replay').click();await expect(canvas()).toHaveAttribute('data-replay','true');
  const cutoff=Number(await canvas().getAttribute('data-last-rendered-time'));
  await expect(page.getByTestId('chart-data-window')).toContainText('Replay');
  await expect(lower()).toHaveAttribute('data-value','0');
  assert.ok(Number(await page.getByTestId('chart-data-window').getAttribute('data-candle-time'))<=cutoff);
  await button('Exit replay').click();
  assert.deepEqual(errors,[]);console.log('PASS Envelope native rendering, shared settings, historical inspection and durable workspace');
}catch(error){if(page&&!page.isClosed())await shot('failure');throw error;}
finally{
  await writeFile(join(output,'renderer.json'),JSON.stringify({...report,errors},null,2));
  try{await app?.close();}finally{await rm(profile,{recursive:true,force:true});}
}
