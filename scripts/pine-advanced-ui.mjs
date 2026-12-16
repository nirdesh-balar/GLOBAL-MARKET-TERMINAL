import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron,expect,sourceElectron} from './isolated-electron.mjs';

const profile=await mkdtemp(join(tmpdir(),'gmt-pine-advanced-'));
await mkdir('test-results',{recursive:true});
const output=await mkdtemp('test-results/pine-advanced-');
const env={...process.env,IMT_TEST_DATA_DIR:profile,IMT_UI_FIXTURE:'1',IMT_OFFLINE:'1',
  IMT_E3B_UI:'1',IMT_FAST_SCREENER_UI:'1',GMT_SYNTHETIC_DIRECTORY:'1'};
const file=join(profile,'study.pine');
const source=`//@version=6
indicator("Advanced sample",overlay=true)
period=input.int(3, "Lag",minval=1,maxval=12)
show=input.bool(true,"Draw history")
tone=input.color(#188adc,"Study tone")
delay(float x,int n)=>x[n]
plot(show ? delay(close,period) : na,"History",tone,style=plot.style_stepline)
plot(close,"Bars",close>=close[1] ? #15aec4 : #ca7755,style=plot.style_histogram)
plot(ta.highest(high,4),"Peaks",#a1b2cf,style=plot.style_circles)`;
let app,page;
const errors=[];
const canvas=()=>page.getByTestId('pane-0').locator('.chart-canvas');
const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true});
const request=path=>page.evaluate(p=>window.terminal.request(p),path);
const shot=name=>page.screenshot({path:join(output,name+'.png')});
async function start(){
  app=await _electron.launch({executablePath:sourceElectron,args:['.'],env,timeout:60000});
  page=await app.firstWindow();
  page.on('pageerror',e=>errors.push(e.message));
  await page.setViewportSize({width:1440,height:834});
  await expect(button('Chart layout')).toBeEnabled({timeout:45000});
  await expect(page.getByTestId('pane-0').locator('.chart-overlay')).toHaveCount(0,{timeout:45000});
  await expect.poll(()=>canvas().evaluate(el=>el.__mainSeries.data().length)).toBeGreaterThan(20);
}
const recorded=()=>canvas().evaluate(el=>el.__chart.panes()[0].getSeries().flatMap(s=>{
  const data=s.data();
  if(!data.some(p=>['#188adc','#15aec4','#ca7755','#a1b2cf'].includes(p.color)))return [];
  const {lineType,pointMarkersVisible}=s.options();
  return [{kind:s.seriesType(),lineType,pointMarkersVisible,data:data.map(p=>[p.time,p.value??null,p.color??null])}];
}));
async function selectFile(path){
  await app.evaluate(({dialog},path)=>{
    dialog.showSaveDialog=async()=>({canceled:false,filePath:path});
    dialog.showOpenDialog=async()=>({canceled:!path,filePaths:path?[path]:[]});
  },path);
}
async function counters(){
  const h=await request('/api/history/status'),s=await request('/api/streams/status');
  return [h.history_requests,h.provider_requests,s.subscriptions,await canvas().getAttribute('data-chart-creations')];
}
try{
  await start();
  await button('Chart layout').click();await button('Layout 1').click();
  await expect(page.locator('.chart-pane:visible')).toHaveCount(1);
  const rows=await canvas().evaluate(el=>el.__mainSeries.data());
  assert.ok(rows.every(r=>Number.isFinite(r.close)));
  const before=await counters();
  await button('Indicators').click();
  await button('My Scripts').click();await button('New Script').click();
  const editor=page.getByRole('complementary',{name:'Pine-compatible Editor'});
  const code=editor.getByRole('textbox',{name:'Pine source code'});
  await code.fill('indicator("Demo")\nplot(ta.crosso');
  await expect(editor.getByRole('option',{name:/ta.crossover/})).toBeVisible();
  await shot('suggest');
  await code.press('Tab');
  await expect(code).toHaveValue(/ta\.crossover\(\)$/);
  await code.fill('indicator("Demo")\nplot(close[-1])');
  await button('Verify',editor).click();
  await expect(editor.getByRole('alert')).toContainText('Line 2, column 12: History offset');
  await editor.getByRole('alert').click();
  assert.equal(await code.evaluate(el=>el.value[el.selectionStart]),'-');
  await code.fill(source);
  await expect(editor.locator('.pine-constant').first()).toBeVisible();
  await selectFile(file);
  await button('Export Pine source',editor).click();
  await expect(editor.getByRole('status')).toHaveText('Exported Pine source.');
  assert.equal(await readFile(file,'utf8'),source);
  const invalid=join(profile,'bad.pine');
  await writeFile(invalid,'indicator("demo")\nplot(request.security(close))');
  await selectFile(invalid);
  await button('Import Pine source',editor).click();
  await expect(editor.getByRole('status')).toContainText('Unsupported function request.security');
  await expect(code).toHaveValue(source);
  await writeFile(invalid,Buffer.alloc(40000));
  await button('Import Pine source',editor).click();
  await expect(editor.getByRole('status')).toContainText('regular UTF-8 Pine file');
  await expect(code).toHaveValue(source);
  await selectFile(null);
  await button('Import Pine source',editor).click();
  await expect(button('Import Pine source',editor)).toBeEnabled();
  await expect(code).toHaveValue(source);
  await selectFile(file);await code.fill('draft');
  await button('Import Pine source',editor).click();
  await button('Keep editing',editor).click();await expect(code).toHaveValue('draft');
  await button('Import Pine source',editor).click();
  await button('Discard edits',editor).click();await expect(code).toHaveValue(source);
  await expect(editor.getByLabel('Script filename')).toHaveValue('Advanced sample');
  await button('Save',editor).click();await button('Add to Chart',editor).click();
  await expect.poll(async()=>(await recorded()).length).toBe(3);
  const original=await recorded();
  assert.deepEqual(original.map(s=>s.kind),['Line','Histogram','Line']);
  assert.equal(original[0].lineType,1);
  assert.equal(original[2].pointMarkersVisible,true);
  const history=lag=>rows.slice(lag).map((r,i)=>[r.time,rows[i].close,'#188adc']);
  assert.deepEqual(original[0].data,history(3));
  assert.deepEqual(original[1].data,rows.map((r,i)=>[r.time,r.close,r.close>=rows[i-1]?.close?'#15aec4':'#ca7755']));
  await shot('applied');
  await button('Close editor',editor).click();
  await expect(page.locator('.terminal-shell')).toHaveAttribute('data-workspace-save-state','Saved locally');
  const instance=(await request('/workspace')).panes[0].local_studies[0];
  const legend=page.getByTestId('study-legend-0-'+instance.id);
  await legend.hover();await button('Edit Advanced sample',legend).click();
  const settings=page.getByRole('dialog',{name:'Pine study settings'});
  await settings.getByLabel('Lag',{exact:true}).fill('13');
  await button('Apply settings',settings).click();
  await expect(settings.getByRole('alert')).toContainText('bounds');
  await settings.getByLabel('Lag',{exact:true}).fill('5');
  await button('Apply settings',settings).click();
  await expect.poll(async()=>(await recorded())[0]?.data).toEqual(history(5));
  const changed=await recorded();
  await button('Historical replay').click();
  await expect(canvas()).toHaveAttribute('data-replay','true');
  const index=rows.length-7;
  await page.getByLabel('Replay position').fill(String(index));
  await expect(canvas()).toHaveAttribute('data-last-rendered-time',String(rows[index].time));
  const cutoff=i=>changed.map(s=>({...s,data:s.data.filter(p=>p[0]<=rows[i].time)}));
  assert.deepEqual(await recorded(),cutoff(index));
  await button('Step replay').click();
  await expect(canvas()).toHaveAttribute('data-last-rendered-time',String(rows[index+1].time));
  assert.deepEqual(await recorded(),cutoff(index+1));await shot('replay');
  await button('Exit replay').click();await expect.poll(recorded).toEqual(changed);
  assert.deepEqual(await counters(),before);
  await expect(page.locator('.terminal-shell')).toHaveAttribute('data-workspace-save-state','Saved locally');
  await app.close();app=null;await start();
  const loaded=await request('/workspace');
  assert.equal(loaded.pine_scripts[0].revisions[0].source,source);
  assert.deepEqual(loaded.panes[0].local_studies[0].inputs,{'0':5});
  await expect.poll(recorded).toEqual(changed);
  assert.deepEqual(errors,[]);await shot('restore');
  console.log('PASS Advanced Pine completions, diagnostics, file round trip and rejection, 3 native series, per-instance settings, replay cutoff, restart and unchanged requests.',{output,rows:rows.length});
}catch(error){
  if(page&&!page.isClosed())await shot('failure').catch(()=>{});
  console.error('Advanced Pine evidence',output);throw error;
}finally{await app?.close();}
