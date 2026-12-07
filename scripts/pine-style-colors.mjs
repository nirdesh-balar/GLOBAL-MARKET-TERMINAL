import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {expect} from './isolated-electron.mjs';

export async function verifyPineStyleColors({page,canvas,call,output,restart}){
  const colors=['#ff0000','#ff0001','#ff000000','#00ff00','#000000','#FF0000','#ff0000ff','#ff000080'];
  const selected='#3366cc', names=colors.map((_,i)=>'Plot '+(i+1));
  const expected=colors.map(c=>c==='#ff000000'?c:selected);
  const source=['//@version=6','indicator("Color check", overlay=true)',
    ...colors.map((color,i)=>`plot(close + ${i}, "${names[i]}", ${color})`)].join('\n');
  const script={id:randomUUID(),name:'Color check',language:'pine-subset',category:'indicator',
    revisions:[{number:1,version:6,title:'Color check',overlay:true,plot_count:8,source}]};
  const instances=['First','Second'].map(name=>({id:randomUUID(),name,script_id:script.id,visible:true}));
  const w=await call('/workspace');w.pine_scripts=[script];w.panes[0].local_studies=instances;
  await call('/workspace','PUT',w);await restart();
  const rendered=()=>canvas().evaluate(el=>el.__chart.panes()[0].getSeries()
    .filter(s=>s.seriesType()==='Line'&&s.data()[0]?.color)
    .map(s=>({colors:[...new Set(s.data().map(p=>p.color.toLowerCase()))],values:s.data().map(p=>[p.time,p.value])})));
  const original=colors.map(c=>c.toLowerCase());
  const checkColors=async first=>await expect.poll(async()=>(await rendered()).map(s=>s.colors))
    .toEqual([...first,...original].map(c=>[c]));
  const dialog=()=>page().getByRole('dialog',{name:'Pine study settings'});
  async function edit(){
    const row=page().getByTestId('study-legend-0-'+instances[0].id);
    await row.hover();await row.getByRole('button',{name:'Edit First'}).click();
    await dialog().getByRole('tab',{name:'Style'}).click();
    for(const name of names)await dialog().getByRole('group',{name,exact:true}).getByLabel('Color',{exact:true}).fill(selected);
  }
  const counters=async()=>{
    const history=await call('/api/history/status'),streams=await call('/api/streams/status');
    return {history:history.history_requests,provider:history.provider_requests,consumers:streams.consumers,
      subscriptions:streams.subscriptions,creations:await canvas().getAttribute('data-chart-creations')};
  };
  await checkColors(original);
  const before=await rendered(),counts=await counters();
  await edit();await dialog().getByRole('button',{name:'Cancel',exact:true}).click();await checkColors(original);
  await edit();await page().screenshot({path:join(output,'rgb-style.png')});
  await dialog().getByRole('button',{name:'Apply settings'}).click();await checkColors(expected);
  await expect(page().locator('.terminal-shell')).toHaveAttribute('data-workspace-save-state','Saved locally');
  assert.deepEqual((await rendered()).map(s=>s.values),before.map(s=>s.values));
  assert.deepEqual(await counters(),counts);
  await page().screenshot({path:join(output,'rgb-rendered.png')});
  await restart();await checkColors(expected);
  const loaded=await call('/workspace');
  assert.deepEqual(loaded.pine_scripts[0],script);
  assert.deepEqual(loaded.panes[0].local_studies.map(i=>i.id),instances.map(i=>i.id));
  await writeFile(join(output,'rgb-renderer.json'),JSON.stringify({initial:original,applied:expected,
    duplicate:original,counters:counts,restart:true,pointCounts:before.map(s=>s.values.length)},null,2));
}
