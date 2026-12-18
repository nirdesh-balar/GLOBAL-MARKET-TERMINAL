import {startReplayEvidence} from './replay-failure-evidence.mjs';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {boundedNativeOperation} from './native-cleanup.mjs';
import {b4Lifecycle} from './b4-lifecycle-evidence.mjs';
import {startBbpEvidence} from './bbp-crosshair-evidence.mjs';
import {captureFailure,crosshairSnapshot,closeAfterDiagnostic} from './native-ui-failure-evidence.mjs';
import {candlePointerTarget,moveCrosshairToCandle} from './chart-crosshair.mjs';
import {openInspectionTab,selectChartStyle} from './chart-menu-controls.mjs';
import {_electron, expect, sourceElectron} from './isolated-electron.mjs';

const output='test-results/b4-indicators';
await mkdir(output,{recursive:true});
const profile=await mkdtemp(join(tmpdir(),'gmt-b4-'));
const studies=[{kind:'BBP',name:'Bollinger Bands %B',color:'#2962ff',levels:[0,.5,1],type:'Line'},
  {kind:'EFI',name:'Elder Force Index',color:'#f44336',levels:[0],type:'Line'},
  {kind:'NETVOL',name:'Net Volume',color:'#2196f3',levels:[],type:'Histogram'}];
let app,page,crosshairContext,functionalError,bbpObserver,replayObserver;
const lifecycle=b4Lifecycle();
const errors=[], evidence={}, ids=new Map();
const button=name=>page.getByRole('button',{name,exact:true});
const canvas=()=>page.getByTestId('pane-0').locator('.chart-canvas');
const shot=name=>page.screenshot({path:join(output,name+'.png')});
// On macOS a DevTools screenshot can deliver a late mouse event at the OS
// cursor, displacing the next Playwright hover. Copy the window surface
// directly for consecutive candle inspections. Keep real pointer events live.
async function inspectShot(name,time){
  const win=await app.browserWindow(page);
  try{
    const png=await win.evaluate(async window=>{
      const image=await window.webContents.capturePage();
      if(image.isEmpty())throw Error('Empty B4 inspection screenshot');
      return image.toPNG().toString('base64');
    });
    await writeFile(join(output,name+'.png'),Buffer.from(png,'base64'));
  } finally {
    await win.dispose();
  }
  assert.equal(await canvas().getAttribute('data-crosshair-time'),String(time),name+' crosshair after capture');
  assert.equal(await page.getByTestId('chart-data-window').getAttribute('data-candle-time'),String(time),name+' Data Window after capture');
}
const request=path=>page.evaluate(p=>window.terminal.request(p),path);
const dialog=()=>page.getByRole('dialog',{name:'Indicator settings',exact:true});
const field=name=>dialog().getByLabel(name,{exact:true});
async function launch(){
  lifecycle.begin();
  app=await _electron.launch({executablePath:sourceElectron,args:['.'],env:{...process.env,
    IMT_TEST_DATA_DIR:profile,IMT_UI_FIXTURE:'1',IMT_OFFLINE:'1',IMT_B4_UI:'1',IMT_BOP_UI:'1',IMT_VOLUME_REDESIGN_UI:'1',IMT_ADVANCED_INTERVAL_UI:'1'}});
  lifecycle.attach(app);
  page=await app.firstWindow();
  lifecycle.mark('window');
  page.on('pageerror',err=>errors.push(err.message));
  await page.setViewportSize({width:1440,height:834});
  await expect(button('Indicators')).toBeVisible({timeout:45000});
  lifecycle.mark('ready');
}
async function counters(){
  const h=await request('/api/history/status'),s=await request('/api/streams/status');
  const counts=[h.history_requests,h.provider_requests,s.subscriptions,Number(await canvas().getAttribute('data-chart-creations'))];
  assert.ok(counts.every(Number.isFinite)&&counts[3]>0);
  assert.ok(Number.isFinite(h.quote_provider_requests));
  return {counts,quoteProviderRequests:h.quote_provider_requests};
}
function rendered(color){
  return canvas().evaluate((el,color)=>el.__chart.panes().slice(1).flatMap(p=>p.getSeries())
    .filter(s=>s.options().color?.startsWith(color)).map(s=>({type:s.seriesType(),data:s.data(),
      levels:s.priceLines().map(l=>l.options().price),color:s.options().color,base:s.options().base,
      width:s.options().lineWidth,style:s.options().lineStyle,precision:s.options().priceFormat.precision,scaleLabel:s.options().lastValueVisible})),color);
}
try{
  await launch();
  await expect(button('Active timeframe 15m')).toBeVisible();
  await expect(canvas()).toHaveAttribute('data-history-interval','15m');
  await expect.poll(()=>canvas().evaluate(el=>el.__mainSeries.data().length)).toBeGreaterThan(20);
  evidence.before=await counters();
  await button('Indicators').click();await shot('catalog');
  for(const study of studies){
    await page.getByLabel('Search indicators').fill(study.kind);
    await expect(button('Add '+study.name)).toBeEnabled();await shot(study.kind+'-search');
    await button('Favorite '+study.name).click();await expect(button('Favorite '+study.name)).toHaveAttribute('aria-pressed','true');
    await button('Add '+study.name).click();
    await expect.poll(async()=>(await rendered(study.color)).map(s=>[s.type,s.levels])).toEqual([[study.type,study.levels]]);
    await page.getByRole('button',{name:/^Active indicators/}).click();
    const id=(await page.locator('.active-indicators .indicator-row').last().getAttribute('data-testid')).slice(10);
    ids.set(study.kind,id);await button('Settings '+id).click();await shot(study.kind+'-inputs');
    if(study.kind==='BBP'){
      await expect(field('Length')).toHaveValue('20');await expect(field('Reference levels')).toHaveValue('0, 0.5, 1');
      await field('Standard deviation multiplier').fill('0.5');
      await dialog().getByRole('tab',{name:'Style'}).click();
      await expect(field('Show middle background')).toBeChecked();await expect(field('Background color')).toHaveValue('#2962ff');
      await expect(field('Background opacity')).toHaveValue('0.1');
    }
    if(study.kind==='EFI'){
      await expect(field('Length')).toHaveValue('13');await expect(field('Indicator source')).toHaveCount(0);
      await expect(field('Reference levels')).toHaveValue('0');await dialog().getByRole('tab',{name:'Style'}).click();
      await expect(field('Line color')).toHaveValue(study.color);
    }
    if(study.kind==='NETVOL'){
      await expect(field('Length')).toHaveCount(0);await expect(field('Indicator source')).toHaveCount(0);
      await dialog().getByRole('tab',{name:'Style'}).click();
      await expect(field('Line width')).toHaveCount(0);await expect(field('Line style')).toHaveCount(0);
      await expect(field('NETVOL color')).toHaveValue(study.color);
    }
    await shot(study.kind+'-style');await button('Apply settings').click();
    await button('Close indicators').click();
    const [s]=await rendered(study.color);
    const source=await canvas().evaluate(el=>el.__mainSeries.data());
    if(study.kind==='BBP'){
      const points=new Map(s.data.map(p=>[p.time,p.value]));
      const values=[];
      for(let i=0;i<source.length;i++){
        const closes=source.slice(Math.max(0,i-19),i+1).map(c=>c.close),actual=points.get(source[i].time);
        const basis=closes.reduce((a,b)=>a+b,0)/closes.length;
        const sigma=Math.sqrt(closes.reduce((sum,x)=>sum+(x-basis)**2,0)/closes.length);
        if(i<19||sigma===0){assert.equal(actual,undefined);continue;}
        const expected=.5+(closes.at(-1)-basis)/sigma;
        assert.ok(Math.abs(actual-expected)<1e-8,'BBP at '+source[i].time);
        values.push(actual);
      }
      assert.ok(Math.min(...values)<0 && Math.max(...values)>1);
      await openInspectionTab(page,'Data Window');
      bbpObserver=await startBbpEvidence(page,id);
      await canvas().evaluate(el=>el.__chart.timeScale().fitContent());
      for(const [label,target] of [['above-one',Math.max(...values)],['below-zero',Math.min(...values)]]){
        const time=[...points].find(([,value])=>value===target)[0];
        crosshairContext={label,time,id,expectedValue:target,sourceIndex:source.findIndex(bar=>bar.time===time)};
        await moveCrosshairToCandle(page,canvas(),time,position=>{
          crosshairContext.pointerTarget=position;
          bbpObserver.mark('target',crosshairContext,position);
        });
        bbpObserver.mark('chart-time-pass',crosshairContext);
        await expect(page.getByTestId('chart-data-window')).toHaveAttribute('data-candle-time',String(time));
        bbpObserver.mark('dock-time-pass',crosshairContext);
        await expect(page.locator('[data-inspected-study="'+id+'"] [data-output]')).toHaveAttribute('data-value',String(target));
        const y=await canvas().evaluate((el,{color,target})=>{
          const p=el.__chart.panes().find(p=>p.getSeries().some(s=>s.options().color?.startsWith(color)));
          const s=p.getSeries().find(s=>s.options().color?.startsWith(color));
          return {coordinate:s.priceToCoordinate(target),height:p.getHeight()};
        },{color:study.color,target});
        assert.ok(Number.isFinite(y.coordinate)&&y.coordinate>=0&&y.coordinate<y.height,'out-of-band point visible '+label);
        bbpObserver.mark('values-pass',crosshairContext);
        bbpObserver.mark('shot-start',crosshairContext);
        await inspectShot('BBP-'+label,time);
        bbpObserver.mark('shot-end',crosshairContext);
        crosshairContext=undefined;
      }
      evidence.bbpObserver=await bbpObserver.finish(false);
      bbpObserver=undefined;
      await button('Close inspection dock').click();
      evidence.percentB={readings:values.length,min:Math.min(...values),max:Math.max(...values)};
    }
    if(study.kind==='EFI'){
      await expect(page.locator('.indicator-warning')).toHaveText('Elder Force Index: Missing or invalid price/volume. EFI reseeds on consecutive valid Force values.');
      await shot('efi-warning');
      const values=new Map(s.data.map(p=>[p.time,p.value]));
      const seed=[];let last;
      for(let i=0;i<source.length;i++){
        const raw=i>1?(source[i].close-source[i-1].close)*(i===2?0:1000+50*i):null;
        if(raw===null){seed.length=0;last=undefined;}
        else if(last===undefined){seed.push(raw);if(seed.length===13)last=seed.reduce((a,b)=>a+b,0)/13;}
        else last=raw/7+last*6/7;
        const value=values.get(source[i].time);
        if(last===undefined)assert.equal(value,undefined);
        else assert.ok(Math.abs(value-last)<1e-7);
      }
      evidence.efi={first:s.data.find(p=>p.value!==undefined)?.time,last};
    }
    if(study.kind==='NETVOL'){
      await openInspectionTab(page,'Object Tree');
      const efi=page.locator('[data-object-id="'+ids.get('EFI')+'"]');
      await efi.getByRole('button',{name:/^Hide /}).click();
      await expect(page.locator('.indicator-warning')).toHaveText('Net Volume: Missing or invalid price/volume. Readings resume with valid inputs.');
      await shot('net-volume-warning');
      await efi.getByRole('button',{name:/^Show /}).click();
      await button('Close inspection dock').click();
      assert.equal(s.base,0);
      const points=new Map(s.data.map(p=>[p.time,p]));
      for(let i=0;i<source.length;i++){
        const point=points.get(source[i].time);
        if(i===1){assert.equal(point?.value,undefined);continue;}
        const direction=i?Math.sign(source[i].close-source[i-1].close):0;
        assert.equal(point.value,(direction*(i===2?0:1000+50*i))||0);
        assert.equal(point.color,study.color+'ff');
      }
      evidence.netVolume={positive:s.data.filter(p=>p.value>0).length,negative:s.data.filter(p=>p.value<0).length};
      assert.ok(evidence.netVolume.positive && evidence.netVolume.negative);
    }
    await shot(study.kind+'-pane');await button('Indicators').click();
    if(study.kind==='BBP'){
      const edit=async()=>{await page.getByRole('button',{name:/^Active indicators/}).click();await button('Settings '+id).click();};
      await edit();await field('Length').fill('500');await field('Reference levels').fill('');
      await dialog().getByRole('tab',{name:'Style'}).click();
      await field('Background color').fill('#18ad72');await field('Background opacity').fill('1');
      await button('Apply settings').click();await button('Close indicators').click();
      async function backgroundPixels(){
        return canvas().evaluate(async(el,color)=>{
          await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
          const pane=el.__chart.panes().slice(1).find(p=>p.getSeries().some(s=>s.options().color?.startsWith(color)));
          if(!pane)return 0;
          const bitmap=pane.getHTMLElement().querySelector('canvas');
          const pixels=bitmap.getContext('2d').getImageData(0,0,bitmap.width,bitmap.height).data;
          let matches=0;
          for(let i=0;i<pixels.length;i+=4)if(pixels[i]===24&&pixels[i+1]===173&&pixels[i+2]===114)matches++;
          return matches;
        },study.color);
      }
      await expect.poll(backgroundPixels).toBeGreaterThan(100);
      assert.ok((await rendered(study.color))[0].data.every(p=>p.value===undefined));
      assert.deepEqual((await rendered(study.color))[0].levels,[]);
      await shot('BBP-warmup-band');
      await button('Indicators').click();await edit();await dialog().getByRole('tab',{name:'Style'}).click();
      await field('Show middle background').uncheck();await button('Apply settings').click();await button('Close indicators').click();
      await expect.poll(backgroundPixels).toBe(0);
      await button('Indicators').click();await edit();await button('Defaults').click();await button('Reset settings').click();
      await expect(field('Reference levels')).toHaveValue('0, 0.5, 1');await button('Apply settings').click();
      await button('Close indicators').click();await button('Indicators').click();
    }
  }
  await button('Close indicators').click();
  const manager=()=>page.getByRole('button',{name:/^Active indicators/}).click();
  const openSettings=async id=>{await button('Settings '+id).click();};
  const tab=name=>dialog().getByRole('tab',{name}).click();
  const apply=()=>button('Apply settings').click();
  const close=()=>button('Close indicators').click();
  const plots=async()=>Object.fromEntries(await Promise.all(studies.map(async study=>[study.kind,(await rendered(study.color))[0].data.map(p=>[p.time,p.value??null])])));
  const initial=await plots(), source=await canvas().evaluate(el=>el.__mainSeries.data());
  await shot('three-dark');
  for(const study of studies){
    await button('Indicators').click();await manager();await openSettings(ids.get(study.kind));
    await button('Defaults').click();await button('Save as default').click();await apply();
    await manager();await page.getByLabel('Search indicators').fill(study.kind);await button('Add '+study.name).click();
    await manager();const duplicate=(await page.locator('.active-indicators .indicator-row').last().getAttribute('data-testid')).slice(10);
    assert.notEqual(duplicate,ids.get(study.kind));
    await expect.poll(async()=>(await rendered(study.color)).length).toBe(2);
    const [original,copy]=await rendered(study.color);assert.deepEqual(original.data,copy.data);
    await openSettings(duplicate);
    if(study.kind==='EFI')await field('Length').fill('1');
    if(study.kind==='BBP')await field('Reference levels').fill('');
    await tab('Style');
    if(study.kind==='BBP')await field('Show middle background').uncheck();
    const name=study.kind==='BBP'?study.name:study.kind;
    await field(name+' color').fill('#cc55aa');await field(name+' opacity').fill('0.5');
    if(study.type==='Line'){await field(name+' width').selectOption('3');await field(name+' style').selectOption('2');}
    await field('Precision').selectOption('4');await field('Labels on price scale').check();
    await apply();await close();
    const [changed]=await rendered('#cc55aa');
    assert.equal(changed.color,'#cc55aa80');
    assert.equal(changed.precision,4);assert.equal(changed.scaleLabel,true);
    if(study.type==='Line'){assert.equal(changed.width,3);assert.equal(changed.style,2);}
    assert.deepEqual((await rendered(study.color))[0].data,original.data);
    if(study.kind==='BBP'){assert.deepEqual(changed.levels,[]);assert.deepEqual(changed.data,copy.data);}
    if(study.kind==='EFI')assert.notDeepEqual(changed.data,copy.data);
    if(study.kind==='NETVOL'){
      assert.deepEqual(changed.data.map(p=>p.value),copy.data.map(p=>p.value));
      assert.ok(changed.data.filter(p=>p.value!==undefined).every(p=>p.color==='#cc55aa80'));
    }
    await shot(study.kind+'-duplicate');
    await button('Indicators').click();await manager();await openSettings(duplicate);await tab('Visibility');
    await field('Minutes').uncheck();await apply();await close();
    await expect.poll(()=>rendered('#cc55aa')).toEqual([]);
    await expect.poll(async()=>(await rendered(study.color)).length).toBe(1);
    await openInspectionTab(page,'Object Tree');
    await page.locator('[data-object-id="'+duplicate+'"]').getByRole('button',{name:/^Remove /}).click();
    await expect(page.locator('[data-object-id="'+ids.get(study.kind)+'"]')).toHaveCount(1);
    await button('Close inspection dock').click();
  }
  evidence.after=await counters();assert.deepEqual(evidence.after.counts,evidence.before.counts);
  await openInspectionTab(page,'Object Tree');await shot('object-tree');await openInspectionTab(page,'Data Window');
  await canvas().evaluate(el=>el.__chart.timeScale().fitContent());
  const inspect=async(index,label)=>{
    const time=source[index].time;await moveCrosshairToCandle(page,canvas(),time);
    await expect(page.getByTestId('chart-data-window')).toHaveAttribute('data-candle-time',String(time));
    for(const study of studies){
      const row=page.locator('[data-inspected-study="'+ids.get(study.kind)+'"] [data-output]');
      const value=new Map(initial[study.kind]).get(time);
      if(value==null)await expect(row).toHaveText('Unavailable');else await expect(row).toHaveAttribute('data-value',String(value));
    }
    await inspectShot(label,time);
  };
  await inspect(1,'unavailable');await inspect(2,'genuine-zero');
  await inspect(source.length-4,'historical');
  await button('Close inspection dock').click();
  evidence.inspection=await counters();assert.deepEqual(evidence.inspection.counts,evidence.before.counts);
  for(const style of ['heikin-ashi','renko','candles']){
    await selectChartStyle(page,style);await expect(button('Active chart type')).toHaveAttribute('data-chart-style',style);
    await expect.poll(plots).toEqual(initial);
  }
  replayObserver=await startReplayEvidence(app,page,'b4-default');
  await button('Historical replay').click();await expect(canvas()).toHaveAttribute('data-replay','true');
  const replay=source.length-6;replayObserver?.mark('request',replay,source[replay].time);await page.getByLabel('Replay position').fill(String(replay));
  await expect(canvas()).toHaveAttribute('data-last-rendered-time',String(source[replay].time));
  for(const study of studies)assert.deepEqual((await plots())[study.kind],initial[study.kind].filter(([t])=>t<=source[replay].time));
  replayObserver?.mark('rendered',replay,source[replay].time);
  await shot('replay');await button('Exit replay').click();await expect.poll(plots).toEqual(initial);
  evidence.replayDefault=await replayObserver?.finish(false).catch(()=>null);replayObserver=null;
  await button('Indicators').click();await manager();
  await page.getByLabel('Preset name').fill('B4 studies');await button('Save preset').click();await close();
  await expect.poll(async()=>(await request('/workspace')).presets.some(p=>p.name==='B4 studies')).toBe(true);
  await app.close();app=null;await launch();
  await expect(canvas()).toHaveAttribute('data-history-interval','15m');
  for(const study of studies){
    await expect.poll(async()=>(await rendered(study.color)).map(plot=>plot.type)).toEqual([study.type]);
  }
  await expect.poll(plots).toEqual(initial);
  const saved=await request('/workspace');
  for(const {kind} of studies){
    assert.ok(saved.study_library.favorites.includes(kind)&&saved.study_library.recent.includes(kind));
    assert.ok(saved.indicator_defaults[kind]);assert.ok(saved.panes[0].indicators.some(c=>c.id===ids.get(kind)));
  }
  await shot('restart');
  await button('Indicators').click();await manager();
  await page.getByLabel('Load indicator preset').selectOption({label:'B4 studies'});
  await button('Load preset').click();await expect(page.getByText('Preset applied to selected panes.')).toBeVisible();await close();
  await expect.poll(plots).toEqual(initial);
  evidence.preTheme=await counters();await button('Toggle theme').click();await expect.poll(plots).toEqual(initial);await shot('light');evidence.postTheme=await counters();
  await button('Active timeframe menu').click();await button('Add custom interval').click();
  await page.getByLabel('Interval unit').selectOption('m');await page.getByLabel('Interval count').fill('10');
  await button('Add interval').click();await button('Select 10m interval').click();
  await expect(canvas()).toHaveAttribute('data-history-interval','10m');
  for(const study of studies)await expect.poll(async()=>(await rendered(study.color))[0]?.data.some(p=>Number.isFinite(p.value))).toBe(true);
  await shot('custom-10m');
  const go=async frame=>{
    await button('Active timeframe menu').click();await button('Select '+frame+' interval').click();
    await expect(canvas()).toHaveAttribute('data-history-interval',frame);
  };
  await go('15m');
  await expect.poll(plots).toEqual(initial);
  const refreshIds=async()=>{
    const configs=(await request('/workspace')).panes[0].indicators;
    for(const study of studies){
      const matching=configs.filter(c=>c.kind===study.kind);
      assert.equal(matching.length,1);
      ids.set(study.kind,matching[0].id);
    }
  };
  await refreshIds();
  const edit=async study=>{await button('Indicators').click();await manager();await openSettings(ids.get(study.kind));};
  const finish=async()=>{await apply();await close();};
  const display=async(study,color=study.color)=>{
    const [plot]=await rendered(color);
    return plot && {...plot,data:plot.data.map(p=>[p.time,p.value??null])};
  };
  const label=s=>s.kind==='BBP'?s.name:s.kind;
  const header=s=>page.locator('[data-study-header="'+ids.get(s.kind)+'"]');
  const palette=['#b342aa','#0b8897','#ba5326'];
  const levels=[-.25,.4,1.25];
  async function band(phase,color,fill,alpha,expectedLevels){
    const sample=await canvas().evaluate(async(el,{color,fill,alpha})=>{
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      const panes=el.__chart.panes(),pane=panes.find(p=>p.getSeries().some(s=>s.options().color?.startsWith(color)));
      const series=pane.getSeries().find(s=>s.options().color?.startsWith(color));
      const canvas=pane.getHTMLElement().querySelector('canvas'),rect=canvas.getBoundingClientRect();
      const {width,height}=canvas, scale=height/rect.height;
      const pixels=canvas.getContext('2d').getImageData(0,0,width,height).data;
      const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
      const base=rgb(el.__chart.options().layout.background.color);
      const tint=rgb(fill).map((c,k)=>Math.round(alpha*c+(1-alpha)*base[k]));
      function matching(y,target,tolerance){
        if(y<0||y>=height)return 0;
        let n=0;for(let x=2;x<width-2;x+=3){
          const at=(y*width+x)*4;
          if(target.every((c,k)=>Math.abs(c-pixels[at+k])<=tolerance))n++;
        }
        return n/Math.floor((width-4)/3);
      }
      const top=series.priceToCoordinate(1)*scale,bottom=series.priceToCoordinate(0)*scale;
      const inspect=(y,expected)=>matching(Math.round(y),expected,2);
      const lines=series.priceLines().map(line=>{
        const {price,color}=line.options(),y=series.priceToCoordinate(price)*scale;
        const coverage=Math.max(...[-2,-1,0,1,2].map(d=>matching(Math.round(y)+d,rgb(color),5)));
        return {price,y,coverage};
      });
      // Locate interior rows clear of dashed reference lines. A line covers alternating
      // pixels and cannot be used to measure the opacity of the fill beneath it.
      const clearInterior=[.1,.25,.65,.85,.9].map(f=>Math.round(top+(bottom-top)*f))
        .filter(y=>lines.every(line=>Math.abs(y-line.y)>2*scale));
      return {height,width,top,bottom,base,tint,inside:clearInterior.map(y=>inspect(y,tint)),
        outside:[top-4,bottom+4].filter(y=>y>=0&&y<height).map(y=>inspect(y,base)),lines};
    },{color,fill,alpha});
    (evidence.band??={})[phase]=sample;
    assert.ok(sample.top>=0 && sample.bottom>sample.top+6 && sample.bottom<sample.height,phase+' oscillator scale '+JSON.stringify(sample));
    assert.ok(sample.inside.length>=2 && sample.inside.every(v=>v>.55)&&sample.outside.length>0&&sample.outside.every(v=>v>.55),phase+' fill '+JSON.stringify(sample));
    assert.deepEqual(sample.lines.map(x=>x.price),expectedLevels);
    for(const line of sample.lines.filter(l=>l.y>=0&&l.y<sample.height))assert.ok(line.coverage>.1,phase+' reference '+JSON.stringify(line));
  }
  await band('light-default',studies[0].color,'#2962ff',.1,[0,.5,1]);
  await button('Toggle theme').click();await expect.poll(plots).toEqual(initial);
  await band('dark-default',studies[0].color,'#2962ff',.1,[0,.5,1]);

  // Verify all five oracle values against the native plot, original candle and one DOM commit.
  for(const study of studies.slice(0,2)){
    await edit(study);await field('Length').fill(study.kind==='BBP'?'2':'1');
    if(study.kind==='BBP')await field('Standard deviation multiplier').fill('1');
    await finish();
  }
  await openInspectionTab(page,'Data Window');
  await canvas().evaluate(async el=>{el.__chart.timeScale().fitContent();await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));});
  const dock=page.getByTestId('chart-data-window');
  await dock.evaluate((el,ids)=>{
    el.b4Readings=[];
    el.b4Observer=new MutationObserver(()=>{
      el.b4Readings.push({time:Number(el.dataset.candleTime),
        crosshair:Number(document.querySelector('[data-testid="pane-0"] .chart-canvas').dataset.crosshairTime),
        cells:ids.map(id=>Array.from(el.querySelectorAll('[data-inspected-study="'+id+'"] [data-output]'),c=>[c.getAttribute('data-value'),c.textContent]))});
    });
    el.b4Observer.observe(el,{subtree:true,attributes:true,childList:true,characterData:true});
  },studies.map(s=>ids.get(s.kind)));
  evidence.historical=[];
  const native=await plots(), bars=await canvas().evaluate(el=>el.__mainSeries.data());
  const oracle=[[12,null,null,0],[10,0,null,null],[10,null,0,0],[7,0,-3450,-1150],[12,1,6000,1200]];
  for(const [i,[closeValue,...values]] of oracle.entries()){
    const time=1796183100+i*900;
    assert.equal(bars[i].time,time);assert.equal(bars[i].close,closeValue);
    assert.deepEqual(studies.map(s=>new Map(native[s.kind]).get(time)??null),values);
    const start=await dock.evaluate(el=>el.b4Readings.length);
    crosshairContext={label:'historical Data Window',time,id:ids.get('BBP'),sourceIndex:i};
    const at=await candlePointerTarget(canvas(),time);crosshairContext.pointerTarget=at;await page.mouse.move(at.x,at.y);
    const snapshots=()=>dock.evaluate((el,{time,start})=>el.b4Readings.slice(start).filter(v=>v.time===time),{time,start});
    await expect.poll(async()=>(await snapshots()).length).toBeGreaterThan(0);
    const readings=await snapshots();
    for(const sample of readings){
      assert.equal(sample.crosshair,time);
      for(const [j,cells] of sample.cells.entries()){
        assert.equal(cells.length,1);
        assert.equal(cells[0][0],values[j]===null?null:String(values[j]));
        if(values[j]===null)assert.equal(cells[0][1],'Unavailable');
      }
    }
    evidence.historical.push(readings.at(-1));
    crosshairContext=undefined;
  }
  await dock.evaluate(el=>el.b4Observer.disconnect());
  await button('Close inspection dock').click();

  for(const [i,s] of studies.entries()){
    const key=label(s), color=palette[i];
    await edit(s);await tab('Style');await field(key+' color').fill(color);
    await dialog().press('Escape');await openSettings(ids.get(s.kind));await tab('Style');
    await expect(field(key+' color')).toHaveValue(s.color);
    await field(key+' color').fill(color);await button('Defaults').click();await button('Reset settings').click();
    await tab('Style');await expect(field(key+' color')).toHaveValue(s.color);
    await field('Precision').selectOption('5');await button('Defaults').click();await button('Save as default').click();
    await apply();await manager();await page.getByLabel('Search indicators').fill(s.kind);await button('Add '+s.name).click();await manager();
    const duplicate=(await page.locator('.active-indicators .indicator-row').last().getAttribute('data-testid')).slice(10);
    await openSettings(duplicate);await tab('Style');await expect(field('Precision')).toHaveValue('5');
    await button('Cancel').click();await button('Delete '+duplicate).click();await close();
    await edit(s);
    if(s.kind!=='NETVOL'){
      await field('Length').fill(s.kind==='BBP'?'7':'4');
      await field('Reference levels').fill(s.kind==='BBP'?levels.join(', '):'0, 25');
    }
    if(s.kind==='BBP'){await field('Indicator source').selectOption('HL2');await field('Standard deviation multiplier').fill('0.5');}
    await tab('Style');await field(key+' color').fill(color);await field(key+' opacity').fill('0.6');
    if(s.type==='Line'){await field(key+' width').selectOption('3');await field(key+' style').selectOption('2');}
    if(s.kind==='BBP'){await field('Background color').fill('#18ad72');await field('Background opacity').fill('0.4');}
    await field('Precision').selectOption('4');await field('Labels on price scale').check();
    await tab('Visibility');await field('Days').uncheck();await finish();
    const current=await display(s,color);
    assert.ok(current?.scaleLabel);assert.equal(current.precision,4);assert.equal(current.color,color+'99');
    const valueCell=header(s).locator('[data-study-output]');
    await expect(valueCell).toHaveCount(1);
    const raw=Number(await valueCell.getAttribute('data-value'));await expect(valueCell).toHaveText(raw.toFixed(4));
    const param=header(s).locator('.study-legend-parameters');
    await expect(param).toHaveCount(s.kind==='NETVOL'?0:1);
    await edit(s);await tab('Style');await field('Values in status line').uncheck();
    if(s.kind==='NETVOL')await expect(field('Inputs in status line')).toHaveCount(0);
    else await field('Inputs in status line').uncheck();
    await field('Labels on price scale').uncheck();await finish();
    await expect(valueCell).toHaveCount(0);await expect(param).toHaveCount(0);
    const muted=await display(s,color);assert.equal(muted.scaleLabel,false);assert.deepEqual(muted.data,current.data);
    await edit(s);await tab('Style');await field('Show '+key).uncheck();await finish();
    await expect.poll(()=>rendered(color)).toEqual([]);
    await edit(s);await tab('Style');await field('Show '+key).check();await finish();
    await expect.poll(async()=>(await display(s,color))?.data).toEqual(current.data);
    await openInspectionTab(page,'Object Tree');
    const object=page.locator('[data-object-id="'+ids.get(s.kind)+'"]');
    await object.getByRole('button',{name:/^Hide /}).click();await expect.poll(()=>rendered(color)).toEqual([]);
    await object.getByRole('button',{name:/^Show /}).click();await expect.poll(async()=>(await rendered(color)).length).toBe(1);
    await object.getByRole('button',{name:/^Edit /}).click();await tab('Visibility');await expect(field('Days')).not.toBeChecked();
    await field('Days').check();await button('Cancel').click();await button('Close inspection dock').click();
  }
  const styled=async()=>Promise.all(studies.map((s,i)=>display(s,palette[i])));
  const target=await styled();
  replayObserver=await startReplayEvidence(app,page,'b4-custom');
  for(const frame of ['1h','1d','1w','15m']){
    await go(frame);
    for(const color of palette)await expect.poll(async()=>(await rendered(color)).length).toBe(frame==='1d'?0:1);
  }
  await expect.poll(styled).toEqual(target);
  const checkedBand=phase=>band(phase,palette[0],'#18ad72',.4,levels);
  await checkedBand('custom');
  await page.setViewportSize({width:1360,height:900});await checkedBand('resized');
  await canvas().evaluate(el=>el.__chart.timeScale().setVisibleLogicalRange({from:12,to:68}));await checkedBand('zoom');
  await canvas().evaluate(el=>el.__chart.timeScale().setVisibleLogicalRange({from:23,to:79}));await checkedBand('pan');
  await button('Historical replay').click();await expect(canvas()).toHaveAttribute('data-replay','true');
  for(const index of [1,2,19,source.length-5,source.length-4]){
    replayObserver?.mark('request',index,source[index].time);
    await page.getByLabel('Replay position').fill(String(index));
    await expect(canvas()).toHaveAttribute('data-last-rendered-time',String(source[index].time));
    replayObserver?.mark('rendered',index,source[index].time);
    if(index===source.length-5){
      replayObserver?.mark('fit',index);
      await canvas().evaluate(el=>el.__chart.timeScale().fitContent());
      await expect.poll(async()=>(await display(studies[0],palette[0])).data.filter(([,v])=>Number.isFinite(v)).length).toBeGreaterThan(10);
      await checkedBand('replay');
    }
    for(const [i,s] of studies.entries()){
      replayObserver?.mark(s.kind,index,source[index].time);
      const finite=ps=>ps.filter(([,v])=>Number.isFinite(v));
      await expect.poll(async()=>finite((await display(s,palette[i]))?.data??[])).toEqual(finite(target[i].data.filter(([t])=>t<=source[index].time)));
    }
  }
  replayObserver?.mark('exit');
  await button('Exit replay').click();await expect.poll(styled).toEqual(target);
  evidence.replayCustom=await replayObserver?.finish(false).catch(()=>null);replayObserver=null;
  await button('Indicators').click();await manager();await page.getByLabel('Preset name').fill('B4 custom');
  await button('Save preset').click();await close();
  const config=async()=>(await request('/workspace')).panes[0].indicators.filter(c=>studies.some(s=>s.kind===c.kind));
  await expect.poll(async()=>(await request('/workspace')).presets.some(p=>p.name==='B4 custom')).toBe(true);
  await expect(page.locator('.terminal-shell')).toHaveAttribute('data-workspace-save-state','Saved locally');
  const intended=await config();
  for(const [i,s] of studies.entries()){
    await edit(s);if(s.kind!=='NETVOL')await field('Length').fill('3');
    await tab('Style');await field(label(s)+' color').fill(s.color);await field('Precision').selectOption('2');
    if(s.kind==='BBP')await field('Show middle background').uncheck();
    await finish();
    const alternate=await display(s);assert.equal(alternate.precision,2);
    if(s.kind==='NETVOL')assert.deepEqual(alternate.data,target[i].data);
    else assert.notDeepEqual(alternate.data,target[i].data);
  }
  await button('Indicators').click();await manager();await page.getByLabel('Load indicator preset').selectOption({label:'B4 custom'});
  await button('Load preset').click();await close();await expect.poll(styled).toEqual(target);
  const semantic=configs=>configs.map(({id,...rest})=>rest);
  await expect.poll(async()=>semantic(await config())).toEqual(semantic(intended));
  await checkedBand('restored-preset');
  await expect(page.locator('.terminal-shell')).toHaveAttribute('data-workspace-save-state','Saved locally');
  // Loading a preset allocates new instance IDs. Confirm those exact live instances are durable.
  const liveIds=await page.locator('[data-study-header]').evaluateAll(rows=>rows.map(r=>r.dataset.studyHeader));
  await expect.poll(async()=>(await config()).every(c=>liveIds.includes(c.id)&&!intended.some(old=>old.id===c.id))).toBe(true);
  const persisted=await config();
  await app.close();app=null;await launch();await expect.poll(styled).toEqual(target);
  assert.deepEqual(await config(),persisted);await refreshIds();
  for(const s of studies){await expect(header(s).locator('[data-study-output],.study-legend-parameters')).toHaveCount(0);}
  await checkedBand('restart');await shot('nondefault-restored');
  evidence.persisted=persisted;
  for(const s of studies){
    await edit(s);await tab('Style');await field('Show '+label(s)).uncheck();await finish();
  }
  await expect(page.locator('.terminal-shell')).toHaveAttribute('data-workspace-save-state','Saved locally');
  await expect.poll(async()=>(await config()).every(c=>c.line_options[label(studies.find(s=>s.kind===c.kind))]?.visible===false)).toBe(true);
  await app.close();app=null;await launch();await expect(canvas()).toHaveAttribute('data-history-interval','15m');
  for(const [i,s] of studies.entries()){
    await expect.poll(()=>rendered(palette[i])).toEqual([]);
    await edit(s);await tab('Style');await expect(field('Show '+label(s))).not.toBeChecked();
    await field('Show '+label(s)).check();await finish();
  }
  await expect.poll(styled).toEqual(target);
  assert.deepEqual(errors,[]);
} catch(error){
  functionalError=error;
  bbpObserver?.mark('assertion-failed',crosshairContext);
  await captureFailure({script:'b4-indicators-ui.mjs',directory:output,error,page,errors,
    context:crosshairContext,observations:{lifecycle:()=>lifecycle.failure(),...(replayObserver && {replay:()=>replayObserver.finish(true)}),...(crosshairContext && {chart:()=>page.evaluate(crosshairSnapshot,crosshairContext)}),
      ...(bbpObserver && {bbpContinuous:()=>bbpObserver.finish(true)})}}).catch(()=>console.error('GMT local failure evidence unavailable'));
  throw error;
} finally {
  try {
    const save=()=>writeFile(join(output,'results.json'),JSON.stringify({...evidence,errors},null,2));
    if (functionalError) await boundedNativeOperation('B4 local summary',save,250);
    else await save();
  } catch (error) {
    if (!functionalError) throw error;
    console.error('GMT local B4 result file unavailable');
  } finally {
    try{await closeAfterDiagnostic(app,functionalError);}finally{await rm(profile,{recursive:true,force:true});}
  }
}
