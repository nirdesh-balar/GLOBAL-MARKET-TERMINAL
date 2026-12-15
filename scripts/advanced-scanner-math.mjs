import assert from 'node:assert/strict';
import {build} from 'esbuild';
const bundle=await build({entryPoints:['desktop/src/screener/filters.ts'],bundle:true,platform:'node',format:'esm',write:false});
const {passes,initialFilters,rangeError}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const row={currency:'GBp',exchange:'LSE',provider:'yahoo',market:'global',change:-2.5,close:150,rsi:null,
  volume:700,volume_unit:'shares',details:[{state:'matched'},{state:'unknown'}]};
const vectors=[
  [{},true], [{exchange:'NSE'},false], [{market:'global',provider:'yahoo',currency:'GBp'},true],
  [{market:'global',provider:'hyperliquid'},false], [{min:'-2.5',max:'-2.5'},true],
  [{min:'0'},false], [{min:'-2.6',max:'-2.55'},false], [{metric:'rsi',min:'0'},false],
  [{metric:'close',min:'10'},false], [{metric:'close',min:'10',currency:'GBP'},false],
  [{metric:'close',min:'10',currency:'GBp'},true], [{metric:'volume',min:'0'},false],
  [{metric:'volume',volume_unit:'shares',min:'700'},true], [{condition:'2',state:'unknown'},true],
  [{condition:'1',state:'no_match'},false], [{condition:'3'},false], [{min:'Infinity'},false]
];
for(const [criteria,expected] of vectors)assert.equal(passes(row,{...initialFilters,...criteria}),expected,JSON.stringify(criteria));
assert.ok(rangeError({...initialFilters,max:'1',min:'2'}));
assert.ok(rangeError({...initialFilters,metric:'volume',volume_unit:'provider units',max:'500'}));
assert.equal(passes({...row,change:NaN},{...initialFilters,min:'1'}),false);
console.log('PASS 20 scanner filters, exact units, inclusive bounds, unknowns and condition states.');
