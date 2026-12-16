import assert from 'node:assert/strict';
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
  await button('Import authorized index CSV…').click();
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
  const pages = page.getByRole('navigation',{name:'Watchlist pages'});
  const rendered = [];
  for(let i=0;i<7;i++){
    if(i)await pages.getByRole('button',{name:'Next'}).click();
    await expect(pages).toContainText((i*80+1)+'–'+Math.min(i*80+80,500)+' of 500');
    await expect(rows()).toHaveCount(i===6?20:80);
    rendered.push(...await rows().evaluateAll(nodes=>nodes.map(n=>n.dataset.testid)));
  }
  assert.deepEqual(rendered,symbols.map(s=>'watchlist-symbol-'+s+'-EQ'));
  await page.screenshot({path:'test-results/nifty-500.png'});
  const filter=await filterWatchlist(page);
  await filter.fill('LAB0499');
  await expect(rows()).toHaveCount(1);
  await filter.press('Escape');
  await openWatchlistOptions(page);
  await label('Watchlist sort').selectOption('symbol_desc');
  await label('Watchlist sort').press('Escape');
  await expect(rows().first()).toHaveAttribute('data-testid','watchlist-symbol-LAB0499-EQ');
  await expect.poll(async()=>(await workspace()).active_watchlist).toBe('nifty-500');
  await app.close();
  app=null;
  await launch();
  const restored=await workspace();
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
  assert.deepEqual(errors,[]);
  console.log('PASS fictional local import, 500 rows, restart, two scanner batches and bounded Grid');
}catch(error){
  if(page&&!page.isClosed())await page.screenshot({path:'test-results/nifty-failure.png'}).catch(()=>{});
  throw error;
}finally{await app?.close();}
