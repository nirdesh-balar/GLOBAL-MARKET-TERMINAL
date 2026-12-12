import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir, mkdtemp, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron, expect, sourceElectron} from './isolated-electron.mjs';
import {watchlistManagement} from './watchlist-controls.mjs';
import {holdPendingDebounce, installWorkspaceBarriers, readHeaderWorkspace} from './workspace-race-barriers.mjs';

const output = 'test-results/workspace-reconciliation';
await mkdir(output, {recursive:true});
const poll = callback => expect.poll(callback, {timeout:12000, intervals:[25, 100, 200]});
function snapshot(w) {
  return {
    layout:w.layout, theme:w.theme, revision:w.watchlist_revision ?? 0,
    lists:w.watchlists.map(l => [l.id,l.name]), active:w.active_watchlist,
    panes:w.panes.map(p => ({id:p.id, instrument:p.canonical_id, interval:p.timeframe,
      studies:p.indicators.map(s => [s.id,s.kind,s.length]), drawings:p.drawing_sets ?? {}})),
    presets:w.presets, drawingPresets:w.drawing_presets ?? [], defaults:w.indicator_defaults ?? {},
  };
}
function stored(profile) {
  return JSON.parse(execFileSync('/usr/bin/sqlite3', ['-readonly', join(profile,'terminal.sqlite3'),
    "SELECT value FROM settings WHERE key='workspace'"], {encoding:'utf8', maxBuffer:8*1024*1024}));
}

async function launchCase(field, phase, exercise) {
  const profile = await mkdtemp(join(tmpdir(),'gmt-workspace-race-'));
  const app = await _electron.launch({executablePath:sourceElectron, args:['.'],
    env:{...process.env,IMT_TEST_DATA_DIR:profile,IMT_UI_FIXTURE:'1',IMT_OFFLINE:'1'}});
  const evidence = {field,phase,rendererErrors:[]};
  let expected;
  try {
    const page = await app.firstWindow();
    page.on('pageerror', error => evidence.rendererErrors.push(error.message));
    await page.setViewportSize({width:1440,height:850});
    const canvas = page.getByTestId('pane-0').locator('.chart-canvas');
    await expect(canvas).toHaveAttribute('data-rendered-bars',/^[1-9]/,{timeout:45000});
    const context = {
      app, page, profile, canvas, evidence,
      button:name => page.getByRole('button',{name,exact:true}),
      header:() => page.evaluate(readHeaderWorkspace),
      status:() => page.locator('.terminal-shell').getAttribute('data-workspace-save-state'),
      arm:() => app.evaluate(installWorkspaceBarriers),
      read:async index => {
        await poll(() => app.evaluate((_,i) => !!globalThis.workspaceBarrier.reads[i]?.body,index)).toBe(true);
        return app.evaluate((_,i) => globalThis.workspaceBarrier.reads[i].body,index);
      },
      release:index => app.evaluate((_,i) => globalThis.workspaceBarrier.reads[i].release(),index),
    };
    expected = await exercise(context);
    // Restore ordinary transport before making an independent backend read.
    await app.evaluate(() => globalThis.workspaceBarrier.close());
    const restored = await page.evaluate(() => window.terminal.request('/workspace'));
    assert.deepEqual(snapshot(restored),expected);
    assert.deepEqual(evidence.rendererErrors,[]);
    evidence.backend = snapshot(restored);
  } catch (error) {
    evidence.failure = error.stack;
    throw error;
  } finally {
    try {
      evidence.transport = await app.evaluate(() => {
        const g = globalThis.workspaceBarrier;
        if (!g) return;
        g.close();
        return {reads:g.reads.map(r => ({epoch:r.epoch,delivered:r.delivered,fail:r.fail})),
          writes:g.writes.map(w => ({status:w.status,layout:w.body.layout,revision:w.body.watchlist_revision}))};
      });
    } finally {
      await app.close();
      evidence.sqliteAfterExit = snapshot(stored(profile));
      await writeFile(join(output,field+'-'+phase+'.json'), JSON.stringify(evidence,null,2));
    }
  }
  assert.deepEqual(evidence.sqliteAfterExit,expected);
  console.log('PASS',field,phase,'renderer, backend, SQLite after shutdown');
}

async function matrix(field,phase) {
  await launchCase(field,phase,async ({page,app,profile,canvas,header,status,button,arm,read,release,evidence}) => {
    const initial = snapshot((await header()).workspace);
    assert.equal(initial.layout,2);
    const ema = initial.panes[0].studies.find(s => s[1]==='EMA')[0];
    if (field==='layout' || field==='saved-control') await button('Chart layout').click();
    if (field==='addition' || field==='settings') {
      await button('Indicators').click();
      if (field==='addition') await page.getByLabel('Search indicators').fill('SMA');
      else {
        await page.getByRole('button',{name:/^Active indicators/}).click();
        await button('Settings '+ema).click();
        await page.locator('.b1-settings').getByLabel('Length',{exact:true}).fill('37');
      }
    }
    if (field==='saved-control') {
      await button('Layout 1').click();
      await poll(status).toBe('Saved locally');
    }
    const base = await header();
    await arm();
    const captured = snapshot(await read(0));
    const baseState = snapshot(base.workspace);
    if (field==='saved-control') baseState.revision=stored(profile).watchlist_revision;
    assert.deepEqual(captured,baseState);
    if (phase==='no-edit') {
      await release(0);
      await poll(async () => (await header()).version).toBeGreaterThan(base.version);
      const current = snapshot((await header()).workspace);
      assert.deepEqual(current,baseState);
      assert.equal(await app.evaluate(() => globalThis.workspaceBarrier.writes.length),0);
      return current;
    }
    if (phase==='pending') await page.evaluate(holdPendingDebounce);
    if (phase==='inflight') await app.evaluate(() => {globalThis.workspaceBarrier.holdAck=true;});
    if (field==='layout') await button('Layout 1').click();
    if (field==='symbol') await page.getByTestId('watchlist-symbol-ICICIBANK-EQ').click();
    if (field==='addition') await button('Add SMA').click();
    if (field==='settings') await button('Apply settings').click();
    const after = snapshot((await header()).workspace);
    const expected = structuredClone(initial);
    const pane = expected.panes[0];
    let study;
    if (field==='layout') expected.layout=1;
    if (field==='symbol') pane.instrument='yahoo:ICICIBANK.NS:NSE:equity';
    if (field==='settings') {
      study=pane.studies.find(s => s[0]===ema);
      assert.equal(study[2],20);
      study[2]=37;
    }
    if (field==='addition') {
      study=after.panes[0].studies.at(-1);
      assert.deepEqual(study.slice(1),['SMA',20]);
      assert.ok(study[0] && !pane.studies.some(s => s[0]===study[0]));
      pane.studies.push(study);
    }
    assert.deepEqual(after,expected);
    if (phase==='pending') {
      await poll(() => page.evaluate(() => !!window.releaseWorkspaceDebounce)).toBe(true);
      assert.equal(await app.evaluate(() => globalThis.workspaceBarrier.writes.length),0);
    } else {
      if (phase==='inflight') await poll(() => app.evaluate(() => !!globalThis.workspaceBarrier.writes[0]?.release)).toBe(true);
      else await poll(status).toBe('Saved locally');
      const revision = await app.evaluate(() => globalThis.workspaceBarrier.writes[0].receipt.watchlist_revision);
      assert.deepEqual(snapshot(stored(profile)),{...expected,revision});
    }
    await release(0);
    if (phase==='pending') await page.evaluate(() => window.releaseWorkspaceDebounce());
    if (phase==='inflight') await app.evaluate(() => globalThis.workspaceBarrier.writes[0].release());
    await poll(status).toBe('Saved locally');
    const revision = await app.evaluate(() => globalThis.workspaceBarrier.writes[0].receipt.watchlist_revision);
    assert.ok(Number.isInteger(revision) && revision>=expected.revision);
    const persisted = {...expected,revision};
    assert.deepEqual(snapshot(await read(1)),persisted);
    const preApply = await header();
    assert.deepEqual(snapshot(preApply.workspace),expected);
    await release(1);
    await poll(async () => (await header()).version).toBeGreaterThan(preApply.version);
    assert.deepEqual(snapshot((await header()).workspace),persisted);
    const writes = await app.evaluate(() => globalThis.workspaceBarrier.writes.map(w => w.body));
    assert.equal(writes.length,1);
    assert.deepEqual(snapshot(writes[0]),expected);
    await expect(canvas).toHaveAttribute('data-history-symbol',pane.instrument);
    if (study) await poll(async () => JSON.parse(await canvas.getAttribute('data-study-series'))
      .some(s => s.id===study[0] && s.valid>0 && Number.isFinite(s.last))).toBe(true);
    evidence.put=snapshot(writes[0]);
    evidence.history=await canvas.getAttribute('data-history-symbol');
    return persisted;
  });
}

for (const field of ['layout','symbol','addition','settings']) {
  for (const phase of ['pending','inflight','completed']) await matrix(field,phase);
}
for (const field of ['untouched-control','saved-control']) await matrix(field,'no-edit');

// Overlap real health polls, writes and reads in one profile. Each causal boundary
// is acknowledged before changing epoch or releasing the next HTTP response.
await launchCase('catalogue','ownership',async ({app,page,profile,button,arm,read,release,header,status,evidence}) => {
  const initial = (await header()).workspace;
  await arm();
  await read(0);
  const epoch = number => app.evaluate((_,n) => {globalThis.workspaceBarrier.epoch=n;},number);
  const seen = number => poll(() => app.evaluate(() => globalThis.workspaceBarrier.seenEpoch)).toBe(number);
  await epoch(2);
  await read(1);
  await app.evaluate(() => {globalThis.workspaceBarrier.failWrite=true;});
  await button('Chart layout').click();
  await button('Layout 1').click();
  await poll(status).toBe('Save failed');
  assert.equal((await header()).workspace.layout,1);
  assert.equal(stored(profile).layout,2);

  await page.evaluate(holdPendingDebounce);
  await button('Toggle theme').click();
  await poll(() => page.evaluate(() => !!window.releaseWorkspaceDebounce)).toBe(true);
  await epoch(3);
  await seen(3);
  await epoch(4);
  await seen(4);
  assert.equal(await app.evaluate(() => globalThis.workspaceBarrier.reads.length),2);
  await page.evaluate(() => window.releaseWorkspaceDebounce());
  await poll(status).toBe('Saved locally');
  const deferred = await read(2);
  assert.equal(deferred.layout,1);
  assert.notEqual(deferred.theme,initial.theme);

  await (await watchlistManagement(page,'Rename…')).click();
  await page.getByRole('textbox',{name:'Watchlist name'}).fill('Reconciled stocks');
  await button('Save watchlist').click();
  await expect(page.getByTestId('watchlist-dropdown')).toHaveText('Reconciled stocks');
  await poll(status).toBe('Saved locally');
  const edited = (await header()).workspace;
  assert.ok(edited.watchlist_revision>deferred.watchlist_revision);
  await release(2);
  await read(3);
  await app.evaluate(() => {globalThis.workspaceBarrier.reads[3].fail=true;});
  await release(3);
  await read(4);
  const before = await header();
  await release(4);
  await poll(async () => (await header()).version).toBeGreaterThan(before.version);
  const accepted = await header();
  assert.deepEqual(snapshot(accepted.workspace),snapshot(edited));
  await release(1);
  await release(0);
  // Use the next genuine health poll as a boundary after both late deliveries.

  // A changed official instrument display name is normalized by GET /workspace.
  // Change only the isolated fixture catalogue, never synthesize a workspace response.
  execFileSync('/usr/bin/sqlite3',[join(profile,'terminal.sqlite3'),
    "UPDATE securities SET name='Directory rename fixture' WHERE base_symbol='RELIANCE'"]);
  await epoch(5);
  const migrated = await read(5);
  assert.equal(migrated.panes[0].name,'Directory rename fixture');
  assert.equal((await header()).version,accepted.version);
  await release(5);
  await poll(async () => (await header()).workspace.panes[0].name).toBe('Directory rename fixture');
  const final = (await header()).workspace;
  assert.deepEqual(snapshot(final),snapshot(edited));
  await page.getByLabel('More chart options',{exact:true}).click();
  await button('Save workspace').click();
  await poll(() => stored(profile).panes[0].name).toBe('Directory rename fixture');
  await poll(status).toBe('Saved locally');
  evidence.latestEpoch=5;
  evidence.migratedName=final.panes[0].name;
  return {...snapshot(final),revision:stored(profile).watchlist_revision};
});
