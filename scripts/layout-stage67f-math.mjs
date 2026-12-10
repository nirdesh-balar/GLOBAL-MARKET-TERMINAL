import {build} from 'esbuild';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';

const bundle=await build({entryPoints:['desktop/src/components/indicatorLibrary.ts'],bundle:true,platform:'node',format:'esm',write:false});
const {searchLibrary,recordRecent}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const kinds=(query,category='All')=>searchLibrary(query,category).map(entry=>entry.kind);
const catalog=searchLibrary('','All');
const expectedOrder=('VOLUME SMA EMA WMA VWMA RSI MACD STOCHRSI BB ATR SUPERTREND VWAP HMA ICHIMOKU SAR ADX ZIGZAG AROON LINREG CMO DPO KAMA LSMA MCGINLEY SMMA TEMA DEMA VORTEX STOCH CCI ROC AO MOM WILLR ULTOSC TSI FISHER PPO KST COPPOCK CKS KC DC STDDEV HV CHAIKIN_VOL CHOP MASS OBV CMF MFI ADL VO EOM NVI PVI PVT TMF VROC PIVOT SWING_PIVOT CPR CPR_MTF ORB PREV_OHLC ALPHATREND HALFTREND RELATIVE_STRENGTH VRVP INDIA_VIX ENVELOPE BOP BBP EFI NETVOL').split(' ');
assert.deepEqual(kinds('  '),expectedOrder);
assert.equal(new Set(catalog.map(entry=>entry.kind)).size,75);
assert.equal(catalog.filter(entry=>entry.kind!=='VOLUME').length,74);
for(const {name,kind} of catalog){
  for(const query of [name,kind,name.replace(' ('+kind+')','')]){
    assert.equal(kinds(query)[0],kind,query);
  }
}
const aliases={
  VOLUME:['Historical Volume','Volume Bars'],SMA:['Simple Moving Average'],EMA:['Exponential Moving Average'],
  WMA:['Weighted Moving Average'],VWMA:['Volume-Weighted Moving Average'],RSI:['Relative Strength Index'],
  MACD:['Moving Average Convergence Divergence'],STOCHRSI:['Stochastic Relative Strength Index'],
  ATR:['Average True Range'],VWAP:['Volume Weighted Average Price'],BBP:['Bollinger %B','BB %B','Percent B','%B'],
  ENVELOPE:['Moving Average Envelope','MA Envelope'],EFI:['Force Index'],SAR:['PSAR','Parabolic Stop and Reverse'],
  WILLR:['Williams Percent R','W%R'],NETVOL:['Signed Volume'],ADL:['A/D','AD','Accumulation Distribution'],
  VO:['PVO','Percentage Volume Oscillator'],EOM:['EMV'],PVT:['VPT','Volume Price Trend'],TMF:['Twiggs'],
  PIVOT:['Classic Pivot Points','Camarilla Pivot Points','Woodie Pivot Points','Traditional pivots','Camarilla'],
  SWING_PIVOT:['Support Resistance','Confirmed swing high low'],CPR:['CPR'],CPR_MTF:['Advanced CPR','Daily Weekly Monthly CPR'],
  RELATIVE_STRENGTH:['Benchmark relative performance'],VRVP:['Visible Range Volume Profile','VRVP','Volume & Liquidity'],
  INDIA_VIX:['India VIX','Volatility index'],AROON:['Aroon Oscillator'],
};
for(const [kind,queries] of Object.entries(aliases)){
  for(const q of queries)assert.equal(kinds('  '+q.toLowerCase().replaceAll(' ','   ')+'  ')[0],kind,q);
}
for(const absent of ['zzzzunavailable','!','order-flow delta','local saved script'])assert.deepEqual(kinds(absent),[]);
assert.ok(!kinds('BB %B').includes('BB'));
assert.ok(!kinds('OBV').includes('NETVOL'));
assert.ok(!kinds('Stochastic RSI').includes('STOCH'));
assert.ok(!kinds('Keltner Channels').includes('ENVELOPE'));
assert.deepEqual(kinds('pivot').slice(0,2),['PIVOT','SWING_PIVOT']);
const groups=['Trend','Momentum','Volatility','Volume','Pivot & Support/Resistance','Custom/Advanced'];
for(const group of groups)assert.ok(searchLibrary('',group).length>0);
assert.deepEqual(kinds('RSI','Volatility'),[]);
assert.equal(kinds('Force Index','Volume')[0],'EFI');
let recent=[];
for(const id of expectedOrder.slice(0,21))recent=recordRecent(id,recent);
assert.deepEqual(recent,expectedOrder.slice(1,21).reverse());
assert.deepEqual(recordRecent('EMA',recent),['EMA',...recent.filter(id=>id!=='EMA')]);
await writeFile('test-results/stage67f-library.json',JSON.stringify({working_types:75,computed_studies:74,full_name_alias_search:true,category_groups:groups,single_volume_entry:true,alias_queries:Object.values(aliases).flat().length},null,2));
console.log('PASS F library: 74 computed indicators plus native Volume, exact IDs and names, aliases, ranking, category scope and 20-entry recent order.');
