import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {holdPendingDebounce} from './workspace-race-barriers.mjs';
import {mkdtemp, mkdir, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron as electron, expect, sourceElectron} from './isolated-electron.mjs';
import {chooseWatchlist, filterWatchlist, openWatchlistOptions} from './watchlist-controls.mjs';

const profile = await mkdtemp(join(tmpdir(), 'gmt-nifty-'));
const file = join(profile, 'fictional.csv');
const symbols = Array.from({length:500}, (_,i)=>'LAB'+String(i).padStart(4,'0'));
await writeFile(file, 'Symbol,Series,ISIN Code\n'+symbols.map((name,i)=>
  name+',EQ,INLAB'+String(i).padStart(7,'0')).join('\n'));
await mkdir('test-results',{recursive:true});
let app, page;
const errors = [];
const workspace = ()=>page.evaluate(()=>window.terminal.request('/workspace'));
const button = name=>page.getByRole('button',{name,exact:true});
const label = name=>page.getByLabel(name,{exact:true});
const rows = ()=>page.getByTestId('watchlist-rows').locator('.watch-select');
const panel=()=>page.getByTestId('watchlist-rows');
const total=()=>page.getByTestId('watchlist-total');
const samples=[];
const metrics=()=>app.evaluate(({app})=>app.getAppMetrics().map(m=>({
  type:m.type,cpu:m.cpu.percentCPUUsage,seconds:m.cpu.cumulativeCPUUsage,rssKiB:m.memory.workingSetSize
})));
async function verifyScroll(count){
  await expect(total()).toHaveText(String(count));
  const sidebar=page.getByTestId('watchlist-sidebar');
  await expect(sidebar.locator('nav, .watch-pages')).toHaveCount(0);
  await expect(sidebar.getByRole('button',{name:/^(Previous|Next|Load more)$/i})).toHaveCount(0);
  await expect(sidebar.getByText(/^\d+[–-]\d+ of \d+$/)).toHaveCount(0);
  if(!count){await expect(rows()).toHaveCount(0);return;}
  const names=Array.from({length:count},(_,i)=>'watchlist-symbol-LAB'+String(i).padStart(4,'0')+'-EQ');
  await expect(rows().first()).toHaveAttribute('data-testid',names[0]);
  const before=await metrics();
  const history=()=>page.evaluate(async()=> (await window.terminal.request('/api/history/status')).history_requests);
  const startHistory=await history();
  const measurements=await panel().evaluate(async (el,count)=>{
    const header=el.querySelector('.watch-columns');
    const height=el.clientHeight-header.offsetHeight;
    const initial=header.getBoundingClientRect().top;
    const max=el.scrollHeight-el.clientHeight,seen=new Map(),times=[];
    let peak=0;
    if(height<=0||max<=0)throw Error('Missing vertical scroll range');
    const visit=async y=>{
      const t=performance.now();
      el.scrollTop=y;
      const start=Math.floor(el.scrollTop/30);
      const stop=Math.min(count-1,Math.ceil((el.scrollTop+height)/30)-1);
      while(!el.querySelector('[data-row-index="'+start+'"]')||!el.querySelector('[data-row-index="'+stop+'"]')){
        if(performance.now()-t>5000)throw Error('Missing visible row '+start+'–'+stop);
        await new Promise(requestAnimationFrame);
      }
      await new Promise(requestAnimationFrame);
      if(Math.abs(initial-header.getBoundingClientRect().top)>1)throw Error('Column headings moved');
      const mounted=el.querySelectorAll('.watch-row');
      peak=Math.max(peak,mounted.length);
      for(const row of mounted){
        const index=Number(row.dataset.rowIndex);
        const name=row.querySelector('.watch-select').dataset.testid;
        if(seen.has(index)&&seen.get(index)!==name)throw Error('Identity changed during scroll');
        seen.set(index,name);
      }
      times.push(performance.now()-t);
    };
    const step=Math.floor(height*.8);
    for(let y=0;y<max;y+=step)await visit(y);
    await visit(max);
    const last=el.querySelector('[data-row-index="'+(count-1)+'"]').getBoundingClientRect();
    if(last.bottom>el.getBoundingClientRect().top+el.clientHeight+1||last.top<header.getBoundingClientRect().bottom)throw Error('Last row clipped');
    for(let y=max-step;y>0;y-=step)await visit(y);
    await visit(0);
    return {ids:Array.from({length:count},(_,i)=>seen.get(i)),peak,height,max,times};
  },count);
  const after=await metrics();
  assert.deepEqual(measurements.ids,names);
  assert(measurements.peak<=Math.ceil(measurements.height/30)+13);
  assert.equal(await history(),startHistory,'Scrolling must not load chart history');
  const sorted=measurements.times.slice().sort((a,b)=>a-b);
  samples.push({count,before,after,peak:measurements.peak,height:measurements.height,
    steps:sorted.length,p95Ms:sorted[Math.floor(sorted.length*.95)],maxMs:sorted.at(-1)});
  await expect(rows().first()).toHaveAttribute('data-testid',names[0]);
}

async function launch(){
  app = await electron.launch({executablePath:sourceElectron,args:['.'],timeout:60000,env:{
    ...process.env,IMT_OFFLINE:'1',IMT_UI_FIXTURE:'1',IMT_FAST_SCREENER_UI:'1',
    GMT_NIFTY_UI:'1',IMT_TEST_DATA_DIR:profile
  }});
  page = await app.firstWindow();
  page.on('pageerror', e=>errors.push(e.name));
  await expect(button('Chart layout')).toBeVisible({timeout:45000});
  await expect(page.locator('.chart-overlay')).toHaveCount(0,{timeout:30000});
}
try{
  await launch();
  const fresh = await workspace();
  assert.equal(fresh.watchlists.length,15);
  assert.equal(fresh.active_watchlist,'nifty-50');
  assert(fresh.watchlists.every(w=>!w.items.length));
  await verifyScroll(0);
  await expect(page.getByText('Constituent data pending',{exact:true})).toBeVisible();
  await page.getByTestId('watchlist-dropdown').click();
  const choices=page.locator('[data-testid^="watchlist-choice-"]:not([data-testid^="watchlist-choice-color:"]) > span');
  assert.deepEqual(await choices.allTextContents(),[
    'Nifty 50','Nifty 500','Nifty Auto','Nifty IT','Nifty Bank','Nifty Metal','Nifty Infrastructure',
    'Nifty FMCG','Nifty Pharma','Nifty Next 50','Nifty Private Bank','Nifty Midcap 50','Nifty Realty',
    'Nifty Healthcare','Nifty Media'
  ]);
  await expect(page.locator('[data-testid^="watchlist-choice-nifty-"] small')).toHaveText(Array(15).fill('Pending'));
  await page.screenshot({path:'test-results/nifty-dropdown.png'});
  await page.keyboard.press('Escape');
  await button('Import authorized index CSV…').click();
  await expect(page.getByText(/0\/15 cached · Automatic downloads disabled/)).toBeVisible();
  await expect(button('Refresh Constituents')).toHaveCount(0);
  await label('Reference index').selectOption('nifty-500');
  await label('Source').fill('Fictional fixture');
  await label('Effective date (IST)').fill('2025-01-01');
  await expect(label('Published count')).toHaveValue('500');
  await app.evaluate(({dialog},path)=>{
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});
  },file);
  await button('Choose authorized CSV…').click();
  await expect(button('fictional.csv')).toBeVisible();
  await expect(button('Validate and import')).toBeDisabled();
  await page.getByRole('checkbox',{name:/I have permission/}).check();
  await button('Validate and import').click();
  await expect(page.getByText('Complete file validated and stored locally.')).toBeVisible();
  await expect(label('Auto-sync local data')).toBeChecked();
  await label('Auto-sync local data').click();
  await expect(label('Auto-sync local data')).not.toBeChecked();
  await button('Refresh Now').click();
  await expect(page.getByText('Checked the local reference cache.')).toBeVisible();
  await page.screenshot({path:'test-results/nifty-local.png'});
  await button('Close watchlist dialog').click();
  await chooseWatchlist(page,'nifty-500');
  await verifyScroll(500);
  const middle=await panel().evaluate(el=>{el.scrollTop=7500;return el.scrollTop;});
  await expect(panel().locator('[data-row-index="250"]')).toHaveAttribute('data-quote-state','ready',{timeout:30000});
  assert.equal(await panel().evaluate(el=>el.scrollTop),middle);
  await page.screenshot({path:'test-results/nifty-middle.png'});
  await panel().evaluate(el=>el.scrollTop=0);
  await expect(rows().first()).toHaveAttribute('data-testid','watchlist-symbol-LAB0000-EQ');
  await page.screenshot({path:'test-results/nifty-500.png'});
  const filter=await filterWatchlist(page);
  await filter.fill('LAB0499');
  await expect(rows()).toHaveCount(1);
  await filter.press('Escape');
  await openWatchlistOptions(page);
  // Keep the edit pending until the normal quit handshake, even on slow hosts.
  await page.evaluate(holdPendingDebounce);
  await label('Watchlist sort').selectOption('symbol_desc');
  await label('Watchlist sort').press('Escape');
  await expect(rows().first()).toHaveAttribute('data-testid','watchlist-symbol-LAB0499-EQ');
  await expect.poll(async()=>(await workspace()).active_watchlist).toBe('nifty-500');
  assert.equal(await page.evaluate(()=>typeof window.releaseWorkspaceDebounce),'function');
  await expect(page.locator('.terminal-shell')).toHaveAttribute('data-workspace-save-state','Saving…');
  await app.close();
  app=null;
  assert.equal(execFileSync('/usr/bin/sqlite3',['-readonly',join(profile,'terminal.sqlite3'),
    "SELECT json_extract(value,'$.sidebar.sort') FROM settings WHERE key='workspace'"],{encoding:'utf8'}).trim(),'symbol_desc');
  await launch();
  const restored=await workspace();
  assert.equal(restored.sidebar.sort,'symbol_desc');
  assert.equal(restored.active_watchlist,'nifty-500');
  assert.equal(restored.watchlists.length,15);
  assert.deepEqual(restored.watchlists[1].items.map(r=>r.symbol),symbols.map(s=>s+'-EQ'));
  await button('500 stocks · Index memberships').click();
  await expect(label('Auto-sync local data')).not.toBeChecked();
  await button('Close watchlist dialog').click();
  await label('Screener workspace').click();
  await label('Screener selection mode').selectOption('watchlist');
  await label('Screener watchlist').selectOption('nifty-500');
  await label('Screener batch size').fill('2');
  await button('Run scan').click();
  await expect(page.getByTestId('scan-state')).toHaveText('COMPLETED',{timeout:30000});
  await expect(page.getByTestId('scan-coverage')).toContainText('Processed 2 of 500');
  await button('Next batch').click();
  await expect(page.getByTestId('scan-coverage')).toContainText('Processed 4 of 500',{timeout:30000});
  await button('Return to charts').click();
  await openWatchlistOptions(page);
  await button('Watchlist Chart Grid actions').click();
  await button('Open watchlist in Grid').click();
  await expect(page.getByTestId('grid-card')).toHaveCount(8);
  await expect(page.getByTestId('chart-grid-workspace')).toContainText('128 symbols');
  await expect(page.getByText(/372 over the 128-symbol limit/)).toBeVisible();
  await page.getByTestId('chart-grid-workspace').getByRole('button',{name:'Charts',exact:true}).click();
  await expect(page.locator('.chart-overlay')).toHaveCount(0,{timeout:30000});
  await expect(page.locator('.terminal-shell')).toHaveAttribute('data-workspace-save-state','Saved locally');
  const all=await workspace();
  const customSource=all.watchlists.find(w=>w.id==='nifty-500').items;
  const sizes=[50,80,94,100,1000];
  for(const n of sizes){
    const items=Array.from({length:n},(_,i)=>{
      if(i<500)return customSource[i];
      const symbol='LAB'+String(i).padStart(4,'0'), key='yahoo:'+symbol+'.NS:NSE:equity';
      return {...customSource[i-500],symbol:symbol+'-EQ',name:'Example '+i,token:'0',
        native_id:symbol+'.NS',canonical_id:key,instrument_id:key};
    });
    all.watchlists.push({id:'scroll-'+n,name:'Custom '+n,items});
  }
  // Hydrated Grid instruments are read-only. Match the workspace save contract.
  all.chart_grid.cards=all.chart_grid.cards.map(({instrument,...card})=>card);
  all.sidebar.sort='manual';
  all.active_watchlist='scroll-50';
  await page.evaluate(w=>window.terminal.request('/workspace','PUT',w),all);
  await page.reload();
  await expect(label('Active watchlist')).toHaveAttribute('data-active-list','scroll-50');
  for(const n of sizes){
    if(n!==50)await chooseWatchlist(page,'scroll-'+n);
    await verifyScroll(n);
  }
  await writeFile('test-results/continuous-scroll.json',JSON.stringify(samples,null,2));
  await panel().hover();
  await page.mouse.wheel(0,620);
  await expect.poll(()=>panel().evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
  await panel().focus();
  await page.keyboard.press('End');
  await expect(rows().last()).toHaveAttribute('data-testid','watchlist-symbol-LAB0999-EQ');
  await expect(rows().last()).toBeFocused();
  await expect(panel().locator('.selected-symbol')).toHaveAttribute('data-row-index','999');
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('watchlist-symbol-LAB0998-EQ')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(rows().first()).toBeFocused();
  await expect(panel().locator('.selected-symbol')).toHaveAttribute('data-row-index','0');
  await expect(page.locator('.chart-overlay')).toHaveCount(0,{timeout:30000});
  await expect(page.locator('.terminal-shell')).toHaveAttribute('data-workspace-save-state','Saved locally');
  await chooseWatchlist(page,'nifty-500');
  await openWatchlistOptions(page);
  await label('Watchlist sort').selectOption('symbol_desc');
  await label('Watchlist sort').press('Escape');
  await expect(rows().first()).toHaveAttribute('data-testid','watchlist-symbol-LAB0499-EQ');
  await expect(page.locator('.terminal-shell')).toHaveAttribute('data-workspace-save-state','Saved locally');
  const extra=await workspace();
  assert.equal(extra.watchlists.length,20);
  assert.equal(extra.sidebar.sort,'symbol_desc');
  assert.equal(extra.active_watchlist,'nifty-500');
  // Rapid successive edits must publish and persist only the latest sort.
  await chooseWatchlist(page,'scroll-1000');
  await openWatchlistOptions(page);
  for(const order of ['symbol_desc','symbol','symbol_desc','symbol'])
    await label('Watchlist sort').selectOption(order);
  await label('Watchlist sort').press('Escape');
  await expect(rows().first()).toHaveAttribute('data-testid','watchlist-symbol-LAB0000-EQ');
  await expect(page.locator('.terminal-shell')).toHaveAttribute('data-workspace-save-state','Saved locally');
  const latest=await workspace();
  assert.equal(latest.active_watchlist,'scroll-1000');
  assert.equal(latest.sidebar.sort,'symbol');

  assert.deepEqual(errors,[]);
  console.log('PASS fictional local import, 500 rows, restart, two scanner batches and bounded Grid');
}catch(error){
  if(page&&!page.isClosed())await page.screenshot({path:'test-results/nifty-failure.png'}).catch(()=>{});
  throw error;
}finally{await app?.close();}
