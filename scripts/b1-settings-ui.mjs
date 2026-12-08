import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {_electron,expect,sourceElectron} from './isolated-electron.mjs';

const profile=await mkdtemp(join(tmpdir(),'gmt-b1-settings-'));
const output='test-results/b1-settings';
await mkdir(output,{recursive:true});
const errors=[],inventory=[];
let app,page;
const launch=async()=>{
  app=await _electron.launch({executablePath:sourceElectron,args:['.'],env:{...process.env,IMT_TEST_DATA_DIR:profile,IMT_UI_FIXTURE:'1',IMT_VOLUME_REDESIGN_UI:'1',IMT_OFFLINE:'1'}});
  page=await app.firstWindow();
  page.on('pageerror',error=>errors.push(error.message));
  await page.setViewportSize({width:1440,height:834});
  await expect(button('Indicators')).toBeVisible({timeout:45000});
};
const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true});
const dialog=()=>page.locator('.b1-settings');
const tab=name=>dialog().getByRole('tab',{name,exact:true});
const manage=()=>page.getByRole('button',{name:/^Active indicators/});
const shot=name=>page.screenshot({path:join(output,name+'.png')});
const workspace=()=>page.evaluate(()=>window.terminal.request('/workspace'));
const canvas=()=>page.getByTestId('pane-0').locator('.chart-canvas');
const saved=()=>expect(page.locator('.terminal-shell')).toHaveAttribute('data-workspace-save-state','Saved locally');
try{
  await launch();
  await button('Chart layout').click();await button('Layout 1').click();
  await page.getByTestId('watchlist-symbol-ICICIBANK-EQ').click();
  await button('Active timeframe 15m').click();
  await expect(canvas()).toHaveAttribute('data-history-interval','15m',{timeout:30000});
  await button('Indicators').click();
  const names=await page.locator('.study-catalog-entry button:first-child').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label')));
  assert.equal(new Set(names).size,75);
  for(const add of names){
    const name=add.slice(4), volume=name==='Volume';
    await button(add).click();await manage().click();
    const row=volume?page.getByTestId('indicator-volume'):page.locator('.active-indicators .indicator-row').last();
    const id=(await row.getAttribute('data-testid')).slice('indicator-'.length);
    const edit=button('Settings '+id,row);
    await edit.click();await tab('Inputs').click();
    const inputs=await dialog().getByRole('tabpanel').locator('input,select').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label')??n.closest('label')?.textContent));
    if(name==='SMA'||name==='RSI'||name.includes('Historical Volatility')||name==='VWAP')await shot('inputs-'+name.replace(/[^a-zA-Z]/g,''));
    await tab('Style').click();
    const plots=await dialog().getByRole('checkbox',{name:/^Show /}).evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label')));
    if(!volume)assert.ok(plots.length>0,name);
    const controls=await dialog().getByRole('tabpanel').locator('input,select').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label')??n.labels?.[0]?.textContent?.trim()));
    for(const label of plots.filter(Boolean)){
      const output=label.slice(5);
      const histogram=['Histogram','PPO histogram','Awesome Oscillator','NETVOL'].includes(output);
      const marker=['SAR','Break above','Break below'].includes(output);
      await expect(dialog().getByLabel(output+' width',{exact:true})).toHaveCount(histogram?0:1);
      await expect(dialog().getByLabel(output+' style',{exact:true})).toHaveCount(histogram||marker?0:1);
    }
    if(name==='MACD'){
      const read=()=>canvas().evaluate(el=>el.__chart.panes().flatMap(p=>p.getSeries()).filter(s=>s.options().color?.startsWith('#3366cc')||s.options().color?.startsWith('#aabbcc')).map(s=>({
        type:s.seriesType(),width:s.options().lineWidth,style:s.options().lineStyle,
        colors:[...new Set(s.data().filter(p=>p.value!=null).map(p=>p.color))],
      })));
      await dialog().getByLabel('Signal color',{exact:true}).fill('#3366cc');
      await dialog().getByLabel('Signal width',{exact:true}).selectOption('4');
      await dialog().getByLabel('Signal style',{exact:true}).selectOption('2');
      await dialog().getByLabel('Positive histogram color',{exact:true}).fill('#aabbcc');
      await dialog().getByLabel('Negative histogram color',{exact:true}).fill('#bb1133');
      await dialog().getByLabel('Histogram opacity',{exact:true}).fill('0.5');
      await button('Apply settings',dialog()).click();
      await expect.poll(async()=>(await read()).length).toBe(2);
      const rendered=await read();
      const line=rendered.find(s=>s.type==='Line'),bars=rendered.find(s=>s.type==='Histogram');
      assert.equal(line.width,4);assert.equal(line.style,2);
      assert.deepEqual(new Set(bars.colors),new Set(['#aabbcc80','#bb113380']));
      assert.equal(bars.width,undefined);assert.equal(bars.style,undefined);
      await writeFile(join(output,'macd-renderer.json'),JSON.stringify(rendered,null,2));
      await edit.click();await tab('Style').click();
    }
    if(name==='SMA'||name==='MACD'||volume)await shot('style-'+name);
    const precision=dialog().getByLabel('Precision',{exact:true});
    const profileStudy=name.includes('Visible Range Volume Profile');
    if(!profileStudy)await precision.selectOption('3');
    await tab('Style').press('ArrowRight');
    await expect(tab('Visibility')).toBeFocused();
    if(name==='SMA')await shot('visibility-SMA');
    const minutes=dialog().getByRole('checkbox',{name:'Minutes',exact:true});
    await minutes.uncheck();await tab('Style').click();
    if(!profileStudy)await expect(precision).toHaveValue('3');await tab('Visibility').click();await expect(minutes).not.toBeChecked();
    await button('Cancel',dialog()).click();await expect(edit).toBeFocused();
    await edit.click();await tab('Style').click();if(!profileStudy)await expect(precision).toHaveValue('');
    if(name==='SMA'){
      await button('Defaults',dialog()).click();await shot('defaults');await button('Reset settings',dialog()).click();
      await precision.selectOption('3');await button('Defaults',dialog()).click();await button('Save as default',dialog()).click();
    }
    await button('Cancel',dialog()).click();await button('Delete '+id,row).click();
    await manage().click();inventory.push({name,inputs,plots,controls});
  }
  await button('Add SMA').click();await manage().click();
  const row=page.locator('.active-indicators .indicator-row').last();
  const id=(await row.getAttribute('data-testid')).slice(10);
  await button('Settings '+id,row).click();await tab('Style').click();
  await expect(dialog().getByLabel('Precision')).toHaveValue('3');
  await dialog().getByLabel('Line color',{exact:true}).fill('#c253be');
  await dialog().getByLabel('Labels on price scale').uncheck();
  await dialog().getByLabel('Inputs in status line').uncheck();
  await button('Apply settings',dialog()).click();await button('Close indicators').click();await saved();
  const legend=()=>page.getByTestId('study-legend-0-'+id);
  await expect(legend().locator('.study-legend-name')).toHaveText('SMA');
  await expect(legend().locator('[data-value]')).toHaveText(/^-?[0-9]+\.[0-9]{3}$/);
  const applied=await canvas().evaluate(el=>el.__chart.panes()[0].getSeries().find(s=>s.options().color?.startsWith('#c253be'))?.options());
  assert.equal(applied?.lastValueVisible,false);
  assert.equal(applied.priceFormat.precision,3);
  await legend().hover();await page.getByTestId('legend-settings-'+id).click();
  await tab('Style').click();await dialog().getByLabel('Values in status line').uncheck();
  await button('Apply settings',dialog()).click();
  await expect(legend().locator('[data-study-output]')).toHaveCount(0);
  await saved();
  await app.close();app=null;await launch();
  assert.equal((await workspace()).panes[0].indicators.find(i=>i.id===id).presentation.precision,3);
  await button('Toggle theme').click();await page.setViewportSize({width:900,height:700});
  await legend().hover();await page.getByTestId('legend-settings-'+id).click();await tab('Visibility').click();
  await shot('light-narrow');await dialog().getByRole('spinbutton',{name:'Minutes min',exact:true}).fill('25');await dialog().getByRole('spinbutton',{name:'Minutes max',exact:true}).fill('20');
  await button('Apply settings',dialog()).click();await expect(dialog().getByRole('alert')).toContainText('ordered');
  await dialog().getByRole('spinbutton',{name:'Minutes max',exact:true}).fill('59');await button('Apply settings',dialog()).click();
  await expect(legend()).toHaveCount(0);await saved();assert.equal((await workspace()).panes[0].indicators.find(i=>i.id===id).visible,true);
  await page.setViewportSize({width:1440,height:834});
  await button('Toggle theme').click();await button('Indicators').click();await button('Add VWAP').click();
  await manage().click();const vwapRow=page.locator('.active-indicators .indicator-row').last();
  const vid=(await vwapRow.getAttribute('data-testid')).slice(10);
  const status=()=>page.evaluate(()=>window.terminal.request('/api/history/status'));
  const before=await status(), creations=await canvas().getAttribute('data-chart-creations');
  for(let count=0;count<=3;count++){
    await button('Settings '+vid,vwapRow).click();
    if(count)await dialog().getByLabel('Band #'+count,{exact:true}).check();
    if(count===3)await shot('vwap-three-inputs');
    await tab('Style').click();await expect(dialog().getByRole('checkbox',{name:/^Show VWAP/})).toHaveCount(1+2*count);
    await button('Apply settings',dialog()).click();await saved();
    const series=()=>canvas().evaluate(node=>JSON.parse(node.dataset.studySeries));
    await expect.poll(async()=>(await series()).filter(s=>s.id===vid&&s.valid>0).length).toBe(1+2*count);
  }
  await button('Close indicators').click();await shot('vwap-three-chart');
  assert.equal(await canvas().getAttribute('data-chart-creations'),creations);
  const after=await status();for(const key of ['provider_requests','history_requests'])assert.equal(after[key],before[key],key);
  assert.deepEqual(errors,[]);console.log('PASS 75 entries, cancellation, defaults, presentation, visibility and restart');
} catch(error){if(page&&!page.isClosed())await shot('failure');throw error}
finally{
  await writeFile(join(output,'coverage.json'),JSON.stringify({inventory,errors},null,2));
  await app?.close();await rm(profile,{recursive:true,force:true});
}
