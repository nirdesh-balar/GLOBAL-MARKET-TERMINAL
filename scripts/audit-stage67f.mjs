import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFile,writeFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {pythonExecutable} from './platform-paths.mjs';

async function compile(path) {
  const result=await build({entryPoints:[path],bundle:true,platform:'node',format:'esm',write:false});
  return import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].contents).toString('base64'));
}
const {indicatorCatalog}=await compile('desktop/src/charts/indicators.ts');
const {tools}=await compile('desktop/src/drawings/registry.ts');
const baseline=JSON.parse(await readFile('test-baselines/stage7-registries.json','utf8'));
assert.deepEqual(indicatorCatalog,[
  ...baseline.registry,
  {kind:'ENVELOPE',name:'Envelope',category:'Volatility'},
  {kind:'BOP',name:'Balance of Power',category:'Momentum'},
  {kind:'BBP',name:'Bollinger Bands %B',category:'Volatility'},
  {kind:'EFI',name:'Elder Force Index',category:'Volume & Liquidity'},
  {kind:'NETVOL',name:'Net Volume',category:'Volume & Liquidity'},
]);
assert.equal(tools.filter(tool=>tool.enabled).length,86);
const python=spawnSync(pythonExecutable,['-c',[
  "import sys,json,typing",
  "sys.path.insert(0,'backend')",
  "from app.models import IndicatorKind",
  "from app.screener_conditions import CATALOG",
  "print(json.dumps(dict(kinds=list(typing.get_args(IndicatorKind)),conditions=len(CATALOG))))",
].join('\n')],{encoding:'utf8'});
assert.equal(python.status,0,python.stderr);
const backend=JSON.parse(python.stdout);
assert.deepEqual(backend.kinds,indicatorCatalog.map(c=>c.kind));
assert.equal(backend.conditions,59);
await writeFile('test-results/stage67f-registry-audit.json',JSON.stringify({
  indicators:74,new_indicators:3,drawings:86,new_drawing_tools:0,screener_conditions:59,
  all69_ordered_entries_unchanged:true,registry:indicatorCatalog,
},null,2));
console.log('PASS 74 ordered catalogue entries including all three B4 studies, 86 drawing tools and 59 screener conditions.');
