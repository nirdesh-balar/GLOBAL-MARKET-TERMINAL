// Only these two indicator scenarios exercise recovery. Native reliability,
// keyboard, coordination, and official-directory tests keep their original policy.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {writeSync} from 'node:fs';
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

// One original transition per script in its worker journal. Only project the
// sampled primitives. Unknowns must survive JSON serialization as explicit nulls.
function decisionRecord(script,state,initial,accepted,claimed,reason) {
  assert.ok(entryScripts.includes(script));
  const number = value => Number.isFinite(value) && Math.abs(value)<=Number.MAX_SAFE_INTEGER ? value : null;
  const flag = value => typeof value==='boolean' ? value : null;
  const flags = ['matchedCancellation','cancelObserved','orderedFailure','oneWindow','sameOwner','windowValid','rendererPending','controllerPending',
    'pending','nativeFull','controllerFull','actionable','healthy','used','clicked','sawPending','visible','electronFull'];
  const counts = ['window','clicks','enterCalls','exitCalls','entries','leaves','beginnings','failures'];
  const inputs = {};
  for (const key of flags) inputs[key]=flag(state?.[key]);
  for (const key of counts) {
    const v=state?.[key];
    inputs[key]=Number.isSafeInteger(v) && v>=0 ? v : null;
  }
  for (const key of ['failureMs','elapsedMs','scriptRemainingMs','partitionRemainingMs','remaining']) inputs[key]=number(state?.[key]);
  const settlement=[inputs.rendererPending,inputs.controllerPending,inputs.nativeFull,inputs.electronFull,inputs.controllerFull];
  const ownedWindow=inputs.sameOwner===true && inputs.oneWindow===true && inputs.windowValid===true;
  const settledWindowed=ownedWindow && !settlement.includes(null) ? settlement.every(value=>!value) : null;
  return {version:1,script,transition:1,initial,inputs,
    settledWindowed,
    otherFunctionalFailure:null,lifecycleFailure:null,requiredMs:entryMs+cleanupMs+evidenceMs,
    eligible:accepted,claimed,reason};
}

// A single bounded write to the existing child output is retained in the
// worker result. Keep this namespace separate from the functional event sequence.
function persistDecision(record) {
  const line=Buffer.from('GMT fullscreen recovery decision '+JSON.stringify(record)+'\n');
  assert.ok(line.length<=2048);
  assert.equal(writeSync(1,line),line.length);
}

export async function exerciseEntry({click,assertEntered,inspect,claim,emit,saveOriginal,script,report=persistDecision}) {
  function record(state,initial,accepted,claimed,reason) {
    try { report(decisionRecord(script,state,initial,accepted,claimed,reason)); return true; }
    catch { emit('decision-report-unavailable'); return false; }
  }
  await click(false);
  try {
    await assertEntered();
  } catch (original) {
    if (!assertionTimeout(original)) throw original;
    emit('initial-timeout');
    // Keep the original assertion as the primary error when evidence is unavailable.
    try { await saveOriginal(original); } catch {
      record(null,'entry-timeout',null,null,'original-error-unavailable');
      emit('unattributed'); throw original;
    }
    const state = await inspect().catch(()=>null);
    const accepted=eligible(state);
    const claimed=accepted ? claim() : null;
    const reason=accepted ? (claimed?'granted':'claim-rejected') :
      (state==null?'observation-unavailable':'eligibility-rejected');
    const reported=record(state,'entry-timeout',accepted,claimed,reason);
    if (!accepted || !claimed) {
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
    emit(reported?'second-entered':'second-entered-without-decision');
    return;
  }
  const reported=record(null,'entry-passed',null,null,'not-required');
  emit(reported?'first-entered':'first-entered-without-decision');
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
  const partitionDeadline=Number(process.env.GMT_UI_EVIDENCE_DEADLINE);
  const scriptDeadline=Number(process.env.GMT_FULLSCREEN_SCRIPT_DEADLINE);
  const deadline=Math.min(partitionDeadline,scriptDeadline);
  const end=performance.now() + deadline-Date.now();
  function budgets() {
    const monotonicRemaining=end-performance.now();
    const wallNow=Date.now();
    return {remaining:Math.min(monotonicRemaining,deadline-wallNow),
      scriptRemainingMs:scriptDeadline-wallNow,partitionRemainingMs:partitionDeadline-wallNow};
  }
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
        emit,script,
        saveOriginal:error=>writeFile('test-results/'+script+'.first-entry-error.txt',String(error.stack),{flag:'wx',mode:0o600}),
        inspect:()=>boundedRead(async()=>{
          // Playwright trial performs real hit-testing without delivering a click.
          const actionable=await button.click({trial:true,timeout:350}).then(()=>true,()=>false);
          const {raw,renderer,status,s}=await observe();
          return {orderedFailure:raw.native?.orderedFailure,sameOwner:s.sameWindow,window:raw.window,
            enterCalls:raw.enterCalls,exitCalls:raw.exitCalls,entries:raw.entries,leaves:raw.leaves,
            beginnings:raw.native?.beginnings,failures:raw.native?.failures,
            failureMs:raw.native?.failures===1?raw.native.failureMs:null,
            rendererPending:renderer?.pending,controllerPending:status?.transitioning,
            elapsedMs:raw.elapsed,clicked:renderer?.clicked,sawPending:renderer?.sawPending,
            visible:raw.visible,electronFull:raw.full,cancelObserved:raw.native?.failures>0,matchedCancellation:raw.native?.orderedFailure===true && s.outcome==='appkit-entry-cancelled' && s.visible===true &&
              Number.isFinite(raw.native?.failureMs),
            oneWindow:raw.oneWindow,clicks:renderer?.clicks,pending:status?.transitioning===false && renderer?.pending===false ? false : null,
            controllerFull:status?.fullscreen,nativeFull:raw.native?.fullscreen,windowValid:!page.isClosed() && owner?.pid===app.process().pid,
            actionable,healthy:errors.length===0,used:recoveryUsed,...budgets()};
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
