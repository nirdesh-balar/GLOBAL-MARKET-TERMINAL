if(process.platform!=='darwin'||process.arch!=='arm64')throw Error('Native Apple Silicon macOS is required');
import{spawn}from'node:child_process';import{mkdir,readFile,writeFile}from'node:fs/promises';
const calculations=['release-unit.mjs','alerts-stage6-notifications.mjs','macos-platform-tests.mjs','loading-stage7-unit.mjs','refresh-stage66-math.mjs','drawing-math.mjs','drawing-stage2-math.mjs','drawing-stage3-math.mjs','drawing-stage4-math.mjs','screener-stage5-math.mjs','streams-stage67c-math.mjs','analysis-stage67d-math.mjs','trend-stage67e1-math.mjs','momentum-stage67e2-math.mjs','volume-stage67e3a-math.mjs','custom-stage67e3b-math.mjs','layout-stage67f-math.mjs','audit-stage67f.mjs','chart-grid-unit.mjs','chart-clock-unit.mjs'];
const interactions=['release-ui.mjs','replay-series-lifecycle-ui.mjs','providers-stage67-ui.mjs','refresh-stage66-ui.mjs','smoke.mjs','watchlist-ui.mjs','global-ui.mjs','terminal-ui.mjs','drawing-stage1-ui.mjs','drawing-stage2-ui.mjs','drawing-stage3-ui.mjs','drawing-stage4-ui.mjs','drawing-stage4-future-ui.mjs','screener-stage5-ui.mjs','alerts-stage6-ui.mjs','watchlists-stage65-files.mjs','watchlists-stage65-ui.mjs','refresh-stage66-viewport.mjs','hyperliquid-stage67b-ui.mjs','streams-stage67c-ui.mjs','analysis-stage67d-ui.mjs','analysis-stage67d-navigation.mjs','trend-stage67e1-ui.mjs','momentum-stage67e2-settings.mjs','momentum-stage67e2-ui.mjs','volume-stage67e3a-ui.mjs','custom-stage67e3b-ui.mjs','layout-stage67f-ui.mjs','cleanup-stage67e11-ui.mjs','drawing-stage7-live-gesture.mjs','lifecycle-stage7-ui.mjs','chart-grid-ui.mjs','order-flow-ui.mjs','study-pane-resize-ui.mjs','study-legend-ui.mjs','watchlist-panel-ui.mjs','watchlist-management-ui.mjs','symbol-search-ui.mjs'];
interactions.push('watchlist-refresh-race-ui.mjs');
calculations.push('reference-analysis-math.mjs');
interactions.push('reference-analysis-ui.mjs');
interactions.push('index-chart-ui.mjs');
calculations.push('pine-study-math.mjs');
interactions.push('pine-workspace-ui.mjs');
interactions.push('chart-menu-ui.mjs');
interactions.push('chart-ui-cleanup.mjs');
interactions.push('volume-indicator-ui.mjs');
interactions.push('volume-redesign-ui.mjs');
interactions.push('volume-legend-ui.mjs');
interactions.push('reference-study-legend-ui.mjs');
calculations.push('performance-diagnostics-unit.mjs');
calculations.push('source-revision-unit.mjs');
calculations.push('fullscreen-coordination-unit.mjs');
interactions.push('performance-diagnostics-ui.mjs');
const selected=process.argv.includes('--math')?calculations:process.argv.includes('--ui')?interactions:[...calculations,...interactions],file='test-results/macos-'+(process.argv.includes('--math')?'math':process.argv.includes('--ui')?'ui':'all')+'.json';await mkdir('test-results',{recursive:true});let previous=[];if(process.argv.includes('--resume'))try{previous=JSON.parse(await readFile(file,'utf8')).results}catch{}const results=[],rerun=new Set((process.argv.find(a=>a.startsWith('--rerun='))?.slice(8)||'').split(',').filter(Boolean));
for(const script of selected){const old=previous.find(r=>r.script===script&&r.exit_code===0);if(old&&!rerun.has(script)){results.push({...old,reused:true});continue;}console.log('RUN '+process.platform+' '+script);const start=Date.now();const row=await new Promise(resolve=>{const p=spawn(process.execPath,['scripts/'+script],{env:process.env,stdio:['ignore','pipe','pipe'],shell:false});let output='';for(const[s,t]of[[p.stdout,process.stdout],[p.stderr,process.stderr]])s.on('data',b=>{output+=b;t.write(b);});p.once('error',e=>resolve({script,exit_code:1,output:e.message,elapsed_ms:Date.now()-start}));p.once('close',code=>resolve({script,exit_code:code,output,elapsed_ms:Date.now()-start}));});results.push(row);await writeFile(file,JSON.stringify({host_platform:process.platform,host_architecture:process.arch,results,fixtures_not_live_market_acceptance:true},null,2));}
// Persist reused results too; a resumed run may execute no scripts after its first new result.
await writeFile(file,JSON.stringify({host_platform:process.platform,host_architecture:process.arch,results,fixtures_not_live_market_acceptance:true},null,2));
const failed=results.filter(row=>row.exit_code!==0);
if(failed.length){
 console.error(`FAIL ${failed.length}/${results.length} scripts on ${process.platform}: ${failed.map(row=>row.script).join(', ')}`);
 process.exitCode=1;
}else{
 console.log('PASS '+results.length+' scripts on '+process.platform+'; fixtures do not establish live-provider or native release acceptance.');
}
