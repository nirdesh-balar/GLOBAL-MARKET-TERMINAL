import assert from 'node:assert/strict';
import {appendFileSync} from 'node:fs';
import {lstat,mkdtemp,realpath,rm,writeFile} from 'node:fs/promises';
import {basename,dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import {prepareDiagnosticOutput,verifyDiagnosticSource} from './native-diagnostic-setup.mjs';
import {runNativeScript,nativeScriptBudget} from './native-script-runner.mjs';

const [script,head,tree]=process.argv.slice(2);
const category={'global-ui.mjs':'global','trend-stage67e1-ui.mjs':'trend'}[script];
assert.ok(category==='global'||category==='trend');
await verifyDiagnosticSource(head,tree);
const directory=await prepareDiagnosticOutput(await realpath('.'),category);
const output=await mkdtemp(join(directory,'standalone-'));
const journal=join(output,'journal.jsonl'), launches=new Map();
await writeFile(journal,'',{flag:'wx',mode:0o600});
const deadline=Date.now()+nativeScriptBudget(script);
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>
  !/^(GMT_|IMT_|ELECTRON_|NODE_OPTIONS$)/.test(key)));
const result=await runNativeScript(script,{deadline,env:{...env,IMT_OFFLINE:'1',GMT_SYNTHETIC_DIRECTORY:'1',
  GMT_UI_EVIDENCE_DEADLINE:String(deadline),GMT_DIAGNOSTIC_HEAD:head,GMT_DIAGNOSTIC_TREE:tree},
  mark:event=>{
    appendFileSync(journal,JSON.stringify(event)+'\n');
    if (event.id) {
      if (!launches.has(event.id)) launches.set(event.id,[]);
      launches.get(event.id).push(event);
    }
  }});
const pairs=[];
for (const events of launches.values()) {
  const [reservation]=events;
  const missing=await lstat(reservation.lock).then(()=>false,e=>{if(e.code==='ENOENT')return true;throw e;});
  pairs.push({id:reservation.id,markerRemoved:missing,profile:reservation.profile,
    ordinary:events.map(e=>e.event).join(',')==='launch-reserved,launch-process,launch-verified,cleanup-start,cleanup-complete'
      &&events.every(e=>e.profile===reservation.profile && e.lock===reservation.lock)
      &&dirname(reservation.profile)===result.sessionRoot && reservation.lock===join(reservation.profile,'.imt-test-owner.json'),
    cleanupMs:events.at(-1).at-events.find(e=>e.event==='cleanup-start')?.at});
}
const cleanup=result.childExit && result.childClose && !result.forcedCleanup && result.remaining_owned.length===0 &&
  result.ambiguous_processes.length===0 && Object.values(result.pipes).every(p=>p.end&&p.close) &&
  pairs.length>0 && pairs.every(p=>p.ordinary&&p.markerRemoved) &&
  (!result.failure || result.failure.kind==='child-nonzero');
const acceptance=!!cleanup && result.exit_code===0 && pairs.length===2;
await writeFile(join(output,'result.json'),JSON.stringify({head,tree,result,pairs,cleanup:!!cleanup,acceptance},null,2),{mode:0o600});
if (cleanup) {
  assert.equal(dirname(result.sessionRoot),await realpath(tmpdir()));
  assert.match(basename(result.sessionRoot),/^gmt-native-[A-Za-z0-9]+$/);
  await rm(result.sessionRoot,{recursive:true});
}
process.exitCode=acceptance?0:1;
