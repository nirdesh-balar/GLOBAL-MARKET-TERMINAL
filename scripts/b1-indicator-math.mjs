import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/b1-numerical.json', import.meta.url)));
const bundle = await build({stdin:{contents:"export * from './desktop/src/charts/indicators';export * from './desktop/src/streams/indicators'",resolveDir:process.cwd()}, bundle:true, platform:'node', format:'esm', write:false});
const {calculateIndicators, defaultIndicator, LiveIndicators} = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
for (const test of fixture) {
  const config = {...defaultIndicator(test.kind,'fixture'), ...test.config};
  const rows = test.close.map((close,i) => ({time:test.times?.[i]??1735813800+i*60, open:test.open?.[i]??close, high:close, low:close, close, volume:test.volume ? test.volume[i] : 1, session:test.sessions?.[i]}));
  // Publish a different historical bar first, then reconcile the complete snapshot.
  const live=new LiveIndicators();
  const prior=rows.map((row,i)=>i===0?{...row,close:row.close+7,high:row.high+7}:row);
  live.evaluate(prior,[config],test.interval??'1m',test.zone??'Asia/Kolkata',false);
  const reconciled=live.evaluate(rows,[config],test.interval??'1m',test.zone??'Asia/Kolkata',true);
  assert.equal(reconciled.series.length,test.expected.length);
  for(const [index,line] of reconciled.series.entries()){
    for(const [i,point] of line.points.entries()){
      const golden=test.expected[index][i];
      if(golden===null)assert.equal(point.value,null);
      else assert.ok(point.value!==null&&Math.abs(point.value-golden)<=1e-9,test.kind+' revised snapshot');
    }
  }
  for (let size=1; size<=rows.length; size++) {
    const {series} = calculateIndicators(rows.slice(0,size),[config],test.interval??'1m',test.zone??'Asia/Kolkata');
    assert.equal(series.length,test.expected.length,test.kind);
    series.forEach((line,index) => {
      assert.deepEqual(line.points.map(p=>p.time),rows.slice(0,size).map(r=>r.time));
      line.points.forEach(({value},i) => {
        const expected=test.expected[index][i];
        if (expected===null) assert.equal(value,null,test.kind);
        else assert.ok(value!==null && Math.abs(value-expected)<=1e-9,`${test.kind} at ${i}: ${value} vs ${expected}`);
      });
    });
  }
}
console.log(fixture.length+' independent numerical cases and all replay prefixes passed');
