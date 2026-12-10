import {indicatorCatalog} from '../charts/indicators';
import {volumeAliases} from '../charts/volume';
import {customAliases} from '../charts/custom';
import type {IndicatorKind,StudyLibraryKind} from '../types';
export const overlayKinds=new Set<IndicatorKind>(['SMA','EMA','WMA','VWMA','ENVELOPE','BB','SUPERTREND','VWAP','HMA','ICHIMOKU','SAR','ZIGZAG','LINREG','KAMA','LSMA','MCGINLEY','SMMA','TEMA','DEMA','CKS','KC','DC','PIVOT','SWING_PIVOT','CPR','CPR_MTF','ORB','PREV_OHLC','ALPHATREND','HALFTREND','VRVP']);
// Search labels belong to an existing kind; only the kind enters workspace state.
const discoveryAliases:Partial<Record<StudyLibraryKind,string[]>>={
  VOLUME:['Historical Volume','Volume Bars'],
  SMA:['Simple Moving Average'], EMA:['Exponential Moving Average'],
  WMA:['Weighted Moving Average'], VWMA:['Volume Weighted Moving Average'],
  RSI:['Relative Strength Index'], MACD:['Moving Average Convergence Divergence'],
  STOCHRSI:['Stochastic Relative Strength Index'], ATR:['Average True Range'],
  VWAP:['Volume Weighted Average Price'], BBP:['Bollinger %B','BB %B','Percent B','%B'],
  ENVELOPE:['Moving Average Envelope','MA Envelope'], EFI:['Force Index'],
  SAR:['PSAR','Parabolic Stop and Reverse'], WILLR:['Williams Percent R','W%R'],
};

function normalize(text:string){
  return text.toLowerCase().replace(/['’]/g,'').replace(/%/g,' percent ')
    .replace(/[^a-z0-9]+/g,' ').trim();
}

export function libraryGroup(category:string){return category==='Moving averages'?'Trend':category==='Volume & Liquidity'?'Volume':category==='Pivots & Sessions'?'Pivot & Support/Resistance':category==='Advanced studies'?'Custom/Advanced':category;}

const catalog:{kind:StudyLibraryKind;name:string;category:string}[]=[
  {kind:'VOLUME',name:'Volume',category:'Volume'}, ...indicatorCatalog,
];

const index=catalog.map(entry=>{
  const {kind,name}=entry;
  const suffix=' ('+kind+')';
  const aliases=[
    ...(name.endsWith(suffix)?[name.slice(0,-suffix.length)]:[]),
    ...(discoveryAliases[kind]??[]), ...(volumeAliases[kind]??[]),
    ...(kind==='VOLUME'?[]:customAliases[kind]??[]),
  ].map(normalize);
  const id=normalize(kind), label=normalize(name);
  const words=[...new Set([id,label,...aliases].join(' ').split(' '))];
  return {entry,id,label,aliases,words};
});

function matchRank(row:typeof index[number],query:string,terms:string[]){
  if(row.id===query)return 0;
  if(row.label===query)return 1;
  if(row.aliases.includes(query))return 2;
  if(row.label.startsWith(query)||row.id.startsWith(query))return 3;
  if(row.aliases.some(alias=>alias.startsWith(query)))return 4;
  if(terms.every(term=>row.words.includes(term)))return 5;
  if(terms.every(term=>row.words.some(word=>word.includes(term))))return 6;
  return -1;
}

export function searchLibrary(query:string,category:string){
  const candidates=index.filter(({entry})=>category==='All'||entry.category===category||libraryGroup(entry.category)===category);
  if(!query.trim())return candidates.map(row=>row.entry);
  const normalized=normalize(query);
  if(!normalized)return [];
  const terms=normalized.split(' ');
  return candidates.map(row=>({entry:row.entry,rank:matchRank(row,normalized,terms)}))
    .filter(hit=>hit.rank>=0).sort((a,b)=>a.rank-b.rank).map(hit=>hit.entry);
}

export function recordRecent(kind:StudyLibraryKind,recent:StudyLibraryKind[]){
  return [kind,...recent.filter(previous=>previous!==kind)].slice(0,20);
}
