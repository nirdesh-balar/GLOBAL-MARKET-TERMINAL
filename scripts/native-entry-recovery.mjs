// Only these two indicator scenarios exercise recovery. Native reliability,
// keyboard, coordination, and official-directory tests keep their original policy.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {writeFile} from 'node:fs/promises';
import {expect} from './isolated-electron.mjs';
import {fullscreenSummary} from './ui-diagnostic-summary.mjs';

export const entryScripts = ['momentum-stage67e2-ui.mjs','trend-stage67e1-ui.mjs'];
const prefix = 'GMT native entry ';
const entryMs = 15000, cleanupMs = 20000, evidenceMs = 1500;
let recoveryUsed = false;

export function eligible(s) {
  return s?.matchedCancellation === true && s.oneWindow === true && s.clicks === 1 &&
    s.pending === false && s.controllerFull === false && s.nativeFull === false &&
    s.windowValid === true && s.actionable === true && s.healthy === true &&
    s.used === false && Number.isFinite(s.remaining) && s.remaining >= entryMs + cleanupMs + evidenceMs;
}

function assertionTimeout(error) {
  const m = error?.matcherResult;
  if (typeof m?.message !== 'string') return false;
  return m?.name === 'toBe' && m.pass === false && /Received:\s*false/.test(m.message.replace(/\x1b\[[0-9;]*m/g,'')) &&
    m.message.includes('Timeout 15000ms exceeded while waiting on the predicate');
}

export async function exerciseEntry({click,assertEntered,inspect,claim,emit,saveOriginal}) {
  await click(false);
  try {
    await assertEntered();
  } catch (original) {
    if (!assertionTimeout(original)) throw original;
    emit('initial-timeout');
    // Keep the original assertion as the primary error when evidence is unavailable.
    try { await saveOriginal(original); } catch { emit('unattributed'); throw original; }
    const state = await inspect().catch(()=>null);
    if (!eligible(state) || !claim()) {
      emit(state?.cancelObserved ? 'ineligible' : 'unattributed');
      throw original;
    }
    emit('recovery-request');
    try {
      await click(true);
      await assertEntered(true);
    } catch (second) {
      emit('second-failed');
      throw new AggregateError([original,second],'Confirmed cancellation followed by failed entry',{cause:original});
    }
    emit('second-entered');
    return;
  }
  emit('first-entered');
}

export function entryClassification(output,passed) {
  const events = output.split('\n').filter(x=>x.startsWith(prefix)).map(x=>x.slice(prefix.length));
  if (events.includes('second-failed')) return 'FAIL_RECOVERY_ATTEMPT';
  if (events.includes('ineligible')) return 'FAIL_RECOVERY_INELIGIBLE';
  if (events.includes('unattributed')) return 'FAIL_UNATTRIBUTED_ENTRY_TIMEOUT';
  const recovered=events.join(',')==='initial-timeout,recovery-request,second-entered,transitions-verified';
  const first=events.join(',')==='first-entered,transitions-verified';
  if (!passed || !(first || recovered)) return 'FAIL_SUBSEQUENT_ASSERTION';
  return recovered ? 'PASS_WITH_CONFIRMED_NATIVE_ENTRY_RECOVERY' : 'PASS_FIRST_ATTEMPT';
}

const emit = event => console.log(prefix+event);
const bounded = ms => Number.isFinite(ms) ? Math.max(0,Math.min(3600000,Math.round(ms))) : null;
async function boundedRead(read) {
  let timer;
  try { return await Promise.race([read(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Evidence deadline')),evidenceMs);})]); }
  finally { clearTimeout(timer); }
}

export function nativeEntry({app,page,owner,errors,assertEntered,script}) {
  assert.ok(entryScripts.includes(script));
  const button = page.getByLabel('Enter macOS Fullscreen',{exact:true});
  const deadline=Math.min(Number(process.env.GMT_UI_EVIDENCE_DEADLINE),Number(process.env.GMT_FULLSCREEN_SCRIPT_DEADLINE));
  const end=performance.now() + deadline-Date.now();
  let recovered=false;
  async function observe() {
    const [raw,renderer,status]=await Promise.all([
      app.evaluate(({BrowserWindow})=>{
        const w=BrowserWindow.getAllWindows();
        const sample=globalThis.__gmtReadFullscreenFailure?.();
        return {...sample,oneWindow:w.length===1 && !w[0].isDestroyed() && w[0].id===sample?.window};
      }),
      page.evaluate(()=>window.__gmtReadFullscreenButton?.()),
      page.evaluate(()=>window.terminal.windowControl('status')),
    ]);
    const s=fullscreenSummary(raw,renderer,owner,'enter');
    console.log('GMT fullscreen observation '+JSON.stringify({...s,elapsedMs:bounded(raw.elapsed),controllerFull:typeof status?.fullscreen==='boolean'?status.fullscreen:null}));
    return {raw,renderer,status,s};
  }
  return {
    async enter() {
      await exerciseEntry({
        click:recovery=>recovery?button.click({timeout:1000}):button.click(),
        assertEntered:async recovery=>{
          if (!recovery) return assertEntered();
          await Promise.all([assertEntered(),expect.poll(()=>app.evaluate(()=>globalThis.__gmtReadFullscreenFailure?.().entries),{timeout:15000}).toBe(1)]);
        },
        emit,
        saveOriginal:error=>writeFile('test-results/'+script+'.first-entry-error.txt',String(error.stack),{flag:'wx',mode:0o600}),
        inspect:()=>boundedRead(async()=>{
          // Playwright trial performs real hit-testing without delivering a click.
          const actionable=await button.click({trial:true,timeout:350}).then(()=>true,()=>false);
          const {raw,renderer,status,s}=await observe();
          return {cancelObserved:raw.native?.failures>0,matchedCancellation:raw.native?.orderedFailure===true && s.outcome==='appkit-entry-cancelled' && s.visible===true &&
              Number.isFinite(raw.native?.failureMs),
            oneWindow:raw.oneWindow,clicks:renderer?.clicks,pending:status?.transitioning===false && renderer?.pending===false ? false : null,
            controllerFull:status?.fullscreen,nativeFull:raw.native?.fullscreen,windowValid:!page.isClosed() && owner?.pid===app.process().pid,
            actionable,healthy:errors.length===0,used:recoveryUsed,remaining:Math.min(end-performance.now(),deadline-Date.now())};
        }),
        claim:()=>{if(recoveryUsed)return false;recoveryUsed=true;recovered=true;return true;},
      });
    },
    async finish() {
      const {raw,status,s}=await boundedRead(observe);
      assert.equal(s.sameWindow,true);
      assert.equal(raw.enterCalls,recovered?2:1);
      assert.equal(raw.entries,1);
      assert.equal(raw.exitCalls,1);
      assert.equal(raw.leaves,1);
      assert.equal(raw.full,false);
      assert.deepEqual(status,{fullscreen:false,transitioning:false});
      const hook=await app.evaluate(()=>globalThis.__gmtDisposeFullscreenObserver?.());
      assert.ok(hook && (!hook.installed || hook.removed===true),'Native observer cleanup');
      console.log('GMT fullscreen hook '+(hook.installed?'removed':'unavailable'));
      emit('transitions-verified');
    },
  };
}
