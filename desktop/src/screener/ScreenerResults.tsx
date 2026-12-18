import {initialFilters,passes} from './filters';
import {ResultFilters} from './ResultFilters';
import {operators} from './ComparisonEditor';
import {marketIdentity} from '../providers/label';
import {compareScreenRows} from './sort';
import {useMemo,useState,useRef,useEffect} from 'react';import type {Watchlist} from '../types';import type {ScreenResult} from './types';import type {CSVData} from './csv';
const headers=['Symbol','Name','Market','Exchange','Currency','Timeframe','Historical close','Change %','RSI 14','EMA values','SMA values','MACD 12/26/9','Volume','Relative volume 20 (previous bars)','Volume units','Match status','Candle UTC','Fetched UTC','Provider','Market type','Canonical identity','Analysis basis','Connection','Received UTC'];
const averages=(values?:Record<string,number|null>)=>Object.entries(values||{}).map(([p,v])=>`${p}: ${v===null?'—':v.toFixed(3)}`).join(' · ');
export function resultsCSV(rows:ScreenResult[]):CSVData{return {headers,rows:rows.map(r=>[r.symbol,r.name,r.market,r.exchange,r.currency||'',r.timeframe,r.close??null,r.change??null,r.rsi??null,averages(r.ema),averages(r.sma),r.macd??null,r.volume??null,r.relative_volume??null,r.volume_unit||'',r.status,r.candle_time?new Date(r.candle_time*1000).toISOString():'',r.fetched_at?new Date(r.fetched_at*1000).toISOString():'',r.provider||'',r.market_type||'',r.canonical_id||'',r.analysis_basis||'',r.connection||'',r.received_at?new Date(r.received_at*1000).toISOString():''])};}
export function ScreenerResults({rows,watchlists,onOpen,onAdd,onNotice,onAlert,onGrid}:{onGrid:(rows:ScreenResult[],source:string)=>void;rows:ScreenResult[];watchlists:Watchlist[];onOpen:(r:ScreenResult)=>void;onAdd:(r:ScreenResult,list:string)=>Promise<void>;onNotice:(v:string)=>void;onAlert:(r:ScreenResult)=>void}){
 const scroll=useRef<HTMLDivElement>(null),[height,setHeight]=useState(800);useEffect(()=>{const el=scroll.current;if(!el)return;const observer=new ResizeObserver(entries=>{if(entries[0].contentRect.height>0)setHeight(entries[0].contentRect.height);});observer.observe(el);return()=>observer.disconnect();},[]);
 const [advanced,setAdvanced]=useState(false),[criteria,setCriteria]=useState(initialFilters);
 const [detail,setDetail]=useState<ScreenResult|null>(null),[adding,setAdding]=useState(false);
 const [selectedForGrid,setSelectedForGrid]=useState<Set<string>>(new Set());
 useEffect(()=>{if(!rows.length){
   setSelectedForGrid(old=>old.size?new Set():old);
   setDetail(null);
   setCriteria(old=>old.condition?{...old,condition:''}:old);
 }},[rows.length]);
 const gridRowKey=(row:ScreenResult)=>(row.canonical_id||row.symbol)+'/'+row.timeframe;
 const destinations=watchlists.filter(w=>!w.id.startsWith('nifty-'));
 const [filter,setFilter]=useState(''),[status,setStatus]=useState('all'),[sort,setSort]=useState('symbol'),[descending,setDescending]=useState(false),[top,setTop]=useState(0),[requested,setList]=useState('stocks');
 const list=destinations.find(w=>w.id===requested)?.id??destinations[0]?.id??'';
 const favourites=destinations.some(w=>w.id==='favourites');
 useEffect(()=>{if(scroll.current)scroll.current.scrollTop=0;setTop(0);},[filter,status,sort,descending,criteria]);
 const shown=useMemo(()=>rows.filter(r=>passes(r,criteria)&&(status==='all'||r.status===status)&&`${r.symbol} ${r.name} ${r.exchange} ${r.currency}`.toLowerCase().includes(filter.toLowerCase())).sort((a,b)=>compareScreenRows(a,b,sort,descending)),[rows,filter,status,sort,descending,criteria]);
 const selectedRows=shown.filter(row=>selectedForGrid.has(gridRowKey(row)));
 const addSelected=async()=>{
   const target=watchlists.find(w=>w.id===list);
   if(!target)return onNotice('Choose an available watchlist.');
   const existing=new Set(target.items.map(r=>r.canonical_id));
   const pending=selectedRows.filter(r=>!existing.has(r.canonical_id));
   if(!pending.length)return onNotice('These instruments are already on '+target.name+'.');
   if(target.items.length+pending.length>1000)return onNotice('This selection exceeds the 1,000-instrument watchlist limit.');
   setAdding(true);
   let added=0;
   try{
     for(const row of pending){await onAdd(row,list);added++;}
     onNotice('Added '+added+' to '+target.name+'.');
   }catch(e){onNotice('Added '+added+' of '+pending.length+'. '+(e as Error).message);}
   finally{setAdding(false);}
 };
 const start=Math.max(0,Math.min(Math.floor(top/44)-5,Math.max(0,shown.length-1))),window=shown.slice(start,start+Math.ceil(height/44)+10),cell=(v:number|null|undefined,precision=2)=>v===null||v===undefined?'—':v.toLocaleString('en-US',{maximumFractionDigits:precision});
 return <section className="screener-results" aria-label="Screener results"><header><strong>{shown.length.toLocaleString()} results</strong><small className="screener-source">Historical snapshots may be delayed</small><input aria-label="Filter screener results" placeholder="Filter symbol, name or currency" value={filter} onChange={e=>{setFilter(e.target.value);setTop(0);}}/><select aria-label="Result status" value={status} onChange={e=>{setStatus(e.target.value);setTop(0);}}>{['all','matched','no_match','unknown','missing','failed'].map(v=><option key={v}>{v}</option>)}</select><select aria-label="Sort screener results" value={sort} onChange={e=>setSort(e.target.value)}>{[['symbol','Symbol'],['name','Name'],['market','Market'],['exchange','Exchange'],['currency','Currency'],['close','Close · grouped by currency'],['change','Change %'],['rsi','RSI 14'],['macd','MACD'],['volume','Volume · grouped by units'],['relative_volume','Relative volume'],['status','Status'],['candle_time','Candle time'],['fetched_at','Freshness']].map(([v,n])=><option key={v} value={v}>{n}</option>)}</select><button aria-label="Reverse screener sort" onClick={()=>setDescending(!descending)}>{descending?'↓':'↑'}</button><select aria-label="Result target watchlist" value={list} onChange={e=>setList(e.target.value)}>{!list&&<option value="">Create a custom list first</option>}{destinations.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select><button disabled={!shown.length} onClick={()=>void windowExport()}>Export CSV</button>
   <button aria-expanded={advanced} onClick={()=>setAdvanced(!advanced)}>More filters{JSON.stringify(criteria)!==JSON.stringify(initialFilters)?' •':''}</button>
   <button onClick={()=>{setCriteria(initialFilters);setFilter('');setStatus('all');}}>Clear filters</button>
 </header>
 {advanced&&<ResultFilters rows={rows} value={criteria} onChange={setCriteria}/>}
 <div className="grid-source-actions">
  <button disabled={!selectedRows.length} onClick={()=>onGrid(selectedRows,'Screener · selection')}>Open selected ({selectedRows.length}) in Chart Grid</button>
  <button disabled={!shown.length} onClick={()=>onGrid(shown,'Screener · filtered results')}>Open filtered ({shown.length}) in Chart Grid</button>
  <button disabled={adding||!list||!selectedRows.length} onClick={()=>void addSelected()}>Add selected ({selectedRows.length}) to watchlist</button>
 </div>
 {detail&&<section className="scan-detail" aria-label="Condition results">
   <button onClick={()=>setDetail(null)}>Close details</button>
   <strong>{detail.symbol} · {detail.status}</strong>
   {detail.error&&<p>{detail.error}</p>}
   <ol>{detail.details?.map((d,i)=><li key={i}>
     {d.interval} · {d.kind} · {d.state}
     {d.op&&<span> · {d.left} {operators[d.op]} {d.right}
       {d.previous_left!=null&&<> · previous {d.previous_left} / {d.previous_right}</>}</span>}
     {d.candle_time!=null&&<> · {new Date(d.candle_time*1000).toISOString()}</>}
     {d.reason&&<> · {d.reason}</>}
   </li>)}</ol>
 </section>}
 <div ref={scroll} className="screener-table-scroll" data-testid="screener-table-scroll" onScroll={e=>setTop(e.currentTarget.scrollTop)}><div className="screener-table" role="table" aria-label="Historical screener results" aria-rowcount={shown.length+1}><div className="screener-grid screener-table-head" role="row">{['Symbol / name','Market / exchange','Currency','Interval','Close','Change %','RSI 14','EMA values','SMA values','MACD','Volume / units','RVOL 20 (prev)','Status / reason','Candle (market time)','Freshness','Actions'].map(v=><span role="columnheader" key={v}>{v}</span>)}</div><div style={{height:shown.length*44,position:'relative'}}>{window.map((r,i)=>{const details=r.error||r.details?.filter(d=>d.reason).map(d=>`${d.kind}: ${d.reason}`).join('\n')||r.notice||'';return <div data-provider={r.provider} data-identity={r.canonical_id} data-connection={r.connection} className="screener-grid screener-result-row" role="row" aria-rowindex={start+i+2} data-testid={`screener-result-${r.symbol}`} key={(r.canonical_id||r.symbol)+'/'+r.timeframe} style={{position:'absolute',top:(start+i)*44}}><span role="cell" className="screener-result-symbol" title={r.name+' · '+r.canonical_id}><input type="checkbox" aria-label={'Select '+r.symbol+' result for Chart Grid'} checked={selectedForGrid.has(gridRowKey(r))} onChange={e=>{
 const checked=e.target.checked;
 setSelectedForGrid(old=>{const next=new Set(old);if(checked)next.add(gridRowKey(r));else next.delete(gridRowKey(r));return next;});
 }}/><span><button aria-label={'Inspect '+r.symbol+' conditions'} onClick={()=>setDetail(r)}><strong>{r.symbol}</strong></button><small>{r.name}</small></span></span><span role="cell">{r.market}<small>{marketIdentity(r)}{r.kind!=='crypto'?' · '+r.kind:''}</small></span><span role="cell">{r.currency||'unknown'}</span><span role="cell">{r.timeframe}</span><span role="cell">{cell(r.close,r.precision??2)}</span><span role="cell">{cell(r.change)}{r.change!=null?'%':''}</span><span role="cell">{cell(r.rsi)}</span><span role="cell" title={averages(r.ema)}>{averages(r.ema)||'—'}</span><span role="cell" title={averages(r.sma)}>{averages(r.sma)||'—'}</span><span role="cell">{cell(r.macd,4)}</span><span role="cell" title={r.volume_unit}>{cell(r.volume,3)}<small>{r.volume_unit||'unavailable'}</small></span><span role="cell">{cell(r.relative_volume,3)}</span><span role="cell" title={details} className={'result-'+r.status}>{r.status}<small>{details}</small></span><span role="cell">{r.candle_time?new Date(r.candle_time*1000).toLocaleString('en-GB',{timeZone:['1d','1w','1M'].includes(r.timeframe)?'UTC':r.timezone||'UTC'}):'—'}<small>{['1d','1w','1M'].includes(r.timeframe)?'trading-date UTC':r.timezone}</small></span><span role="cell" title={[r.source,r.analysis_basis,r.connection,r.notice].filter(Boolean).join(' · ')}>{r.fetched_at?new Date(r.fetched_at*1000).toLocaleString('en-GB'):'—'}<small>{r.fetched_at?`${Math.max(0,Math.floor((Date.now()/1000-r.fetched_at)/60))}m since fetch · `:''}{!r.source?'History unavailable':r.live_enabled?'Live-enabled snapshot':'Historical snapshot'}</small></span><span role="cell"><button aria-label={`Create alert screener ${r.symbol}`} onClick={()=>onAlert(r)}>Alert</button><button aria-label={`Open ${r.symbol} in chart`} onClick={()=>onOpen(r)}>Chart</button><button aria-label={`Add ${r.symbol} to watchlist`} disabled={!list} onClick={()=>void onAdd(r,list).catch(e=>onNotice(e.message))}>+</button><button aria-label={`Favourite ${r.symbol} screener`} disabled={!favourites} onClick={()=>void onAdd(r,'favourites').catch(e=>onNotice(e.message))}>☆</button></span></div>;})}</div></div></div>{!shown.length&&<p className="screener-empty">{rows.length?'No results meet these filters.':'Run a batch to see matches and inspect each symbol.'}</p>}</section>;
 async function windowExport(){try{const path=await globalThis.window.terminal.exportScreenerCSV(resultsCSV(shown));if(path)onNotice('Results exported to '+path);}catch(e){onNotice((e as Error).message);}}
}
