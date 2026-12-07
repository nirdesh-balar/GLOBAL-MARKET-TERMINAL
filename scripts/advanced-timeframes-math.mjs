import assert from 'node:assert/strict';
import {build} from 'esbuild';

async function load(path) {
  const module=await build({entryPoints:['desktop/src/charts/'+path+'.ts'],bundle:true,write:false,format:'esm',platform:'node'});
  return import('data:text/javascript;base64,'+Buffer.from(module.outputFiles[0].contents).toString('base64'));
}
const {intervalCapability}=await load('advancedIntervals');
const {annualFactor}=await load('momentum');
const {calculateIndicators,defaultIndicator}=await load('indicators');
const crypto={provider:'hyperliquid',kind:'crypto'};
const us={provider:'yahoo',kind:'equity',exchange:'NYSE',calendar:'XNYS'};
const inventory='2m 3m 10m 20m 45m 2h 3h 6h 8h 12h 2d 3d 2w 3M 6M'.split(' ');
assert.deepEqual(inventory.map(frame=>intervalCapability(frame,crypto).source),
  ['1m','3m','5m','5m','15m','2h','1h','1h','8h','12h','1d','3d','1d','1d','1d']);
assert.deepEqual(inventory.map(frame=>intervalCapability(frame,us).source),
  ['2m','1m','5m','5m','15m','1h','1h','1h','1h','1h',undefined,undefined,'1d','1d','1d']);
assert.ok(intervalCapability('2w',{...us,calendar:null}).error);
assert.ok(intervalCapability('10m',{provider:'yahoo',kind:'forex'}).error);
for (const value of ['-1m','0m','001m','2s','90m','5M','0M','1.2m']) assert.ok(intervalCapability(value,us).error);
assert.equal(annualFactor({annualization:'crypto'},'3h'),2920);
assert.equal(annualFactor({annualization:'crypto'},'3M'),4);
const rows=[10,20,30,40].map((close,i)=>({open:close-1,high:close+2,low:close-2,close,time:i*600,volume:i+1,session:'1970-01-01'}));
const study={...defaultIndicator('SMA','sma'),length:2};
const values=calculateIndicators(rows,[study],'10m','UTC').series[0].points;
assert.deepEqual(values.map(p=>p.value),[null,15,25,35]);
assert.deepEqual(values.map(p=>p.time),[0,600,1200,1800]);
const {applyChartSnapshot}=await load('chartSnapshot');
const snapshot={historical_only:true,interval:'10m',canonical_id:'yahoo:IBM:NYSE:equity',candles:rows,fetched_at:1200};
const current=applyChartSnapshot(null,snapshot,5);
assert.equal(applyChartSnapshot(current,{...snapshot,fetched_at:1199},6),current);
assert.equal(applyChartSnapshot(current,{...snapshot,candles:rows.slice(0,2)},4),current);
const corrected={...snapshot,candles:[rows[0],{...rows[1],volume:null},...rows.slice(2)],fetched_at:1201};
assert.equal(applyChartSnapshot(current,corrected,6),corrected);
console.log('PASS independent provider inventory, bounds, annualization and selected-bar SMA timestamps/values.');
