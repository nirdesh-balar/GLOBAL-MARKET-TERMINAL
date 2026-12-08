import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {moveCrosshairToCandle} from './chart-crosshair.mjs';
import {openInspectionTab,selectChartStyle} from './chart-menu-controls.mjs';
import {_electron, expect, sourceElectron} from './isolated-electron.mjs';

const output='test-results/b4-indicators';
await mkdir(output,{recursive:true});
const profile=await mkdtemp(join(tmpdir(),'gmt-b4-'));
const studies=[{kind:'BBP',name:'Bollinger Bands %B',color:'#2962ff',levels:[0,.5,1],type:'Line'},
  {kind:'EFI',name:'Elder Force Index',color:'#f44336',levels:[0],type:'Line'},
  {kind:'NETVOL',name:'Net Volume',color:'#2196f3',levels:[],type:'Histogram'}];
let app,page;
const errors=[], evidence={}, ids=new Map();
const button=name=>page.getByRole('button',{name,exact:true});
const canvas=()=>page.getByTestId('pane-0').locator('.chart-canvas');
const shot=name=>page.screenshot({path:join(output,name+'.png')});
const request=path=>page.evaluate(p=>window.terminal.request(p),path);
const dialog=()=>page.getByRole('dialog',{name:'Indicator settings',exact:true});
const field=name=>dialog().getByLabel(name,{exact:true});
async function launch(){
  app=await _electron.launch({executablePath:sourceElectron,args:['.'],env:{...process.env,
    IMT_TEST_DATA_DIR:profile,IMT_UI_FIXTURE:'1',IMT_OFFLINE:'1',IMT_B4_UI:'1',IMT_BOP_UI:'1',IMT_VOLUME_REDESIGN_UI:'1',IMT_ADVANCED_INTERVAL_UI:'1'}});
  page=await app.firstWindow();
  page.on('pageerror',err=>errors.push(err.message));
  await page.setViewportSize({width:1440,height:834});
  await expect(button('Indicators')).toBeVisible({timeout:45000});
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
      await canvas().evaluate(el=>el.__chart.timeScale().fitContent());
      for(const [label,target] of [['above-one',Math.max(...values)],['below-zero',Math.min(...values)]]){
        const time=[...points].find(([,value])=>value===target)[0];
        await moveCrosshairToCandle(page,canvas(),time);
        await expect(page.getByTestId('chart-data-window')).toHaveAttribute('data-candle-time',String(time));
        await expect(page.locator('[data-inspected-study="'+id+'"] [data-output]')).toHaveAttribute('data-value',String(target));
        await shot('BBP-'+label);
      }
      await button('Close inspection dock').click();
      evidence.percentB={readings:values.length,min:Math.min(...values),max:Math.max(...values)};
    }
    if(study.kind==='EFI'){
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
    await shot(label);
  };
  await inspect(1,'unavailable');await inspect(2,'genuine-zero');
  await inspect(source.length-4,'historical');
  await button('Close inspection dock').click();
  evidence.inspection=await counters();assert.deepEqual(evidence.inspection.counts,evidence.before.counts);
  for(const style of ['heikin-ashi','renko','candles']){
    await selectChartStyle(page,style);await expect(button('Active chart type')).toHaveAttribute('data-chart-style',style);
    await expect.poll(plots).toEqual(initial);
  }
  await button('Historical replay').click();await expect(canvas()).toHaveAttribute('data-replay','true');
  const replay=source.length-6;await page.getByLabel('Replay position').fill(String(replay));
  await expect(canvas()).toHaveAttribute('data-last-rendered-time',String(source[replay].time));
  for(const study of studies)assert.deepEqual((await plots())[study.kind],initial[study.kind].filter(([t])=>t<=source[replay].time));
  await shot('replay');await button('Exit replay').click();await expect.poll(plots).toEqual(initial);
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
  assert.deepEqual(errors,[]);
} catch(error){if(page&&!page.isClosed())await shot('failure');throw error;}
finally{
  await writeFile(join(output,'results.json'),JSON.stringify({...evidence,errors},null,2));
  try{await app?.close();}finally{await rm(profile,{recursive:true,force:true});}
}
