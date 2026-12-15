import {useEffect,useState} from 'react';
import {api} from '../services/api';
import type {Run,ScreenConfig} from './types';

export function ScanHistory({onLoad,onClose}:{onLoad:(c:ScreenConfig)=>void;onClose:()=>void}){
 const [runs,setRuns]=useState<Run[]|null>(null),[error,setError]=useState(''),[confirm,setConfirm]=useState(false);
 useEffect(()=>{
   let live=true;
   api<{runs:Run[]}>('/api/screener/history').then(({runs})=>{if(live)setRuns(runs);})
     .catch(e=>{if(live)setError(e.message);});
   return ()=>{live=false;};
 },[]);
 const clear=async()=>{
   if(!confirm){setConfirm(true);return;}
   try{
     await api('/api/screener/history','DELETE');
     setRuns([]);
   }catch(e){setError((e as Error).message);}
 };
 return <section className="scan-history" aria-label="Scan history">
   <header><strong>Scan history</strong>
     {!!runs?.length&&<button onClick={()=>void clear()}>{confirm?'Confirm clear history':'Clear history'}</button>}
     <button onClick={onClose}>Close history</button>
   </header>
   <p>Last 20 batches on this device. Prices stay in memory. Loading a configuration does not run it.</p>
   {error?<p role="alert">{error}</p>:!runs?<p>Loading…</p>:!runs.length?<p>No saved batches yet.</p>:runs.map(run=>{
     const matches=run.outcomes.filter(r=>r.status==='matched');
     const config=run.config;
     const loadSymbols=(rows:Run['outcomes'])=>onLoad({...config,mode:'symbols',symbols:rows.map(r=>r.canonical_id),batch_size:rows.length,offset:0});
     return <details key={run.id}>
       <summary>{new Date(run.created_at*1000).toLocaleString()} · {config.mode==='universe'?config.universe:config.mode==='watchlist'?config.watchlist:'Symbols'} · {config.interval} · {run.state} · {matches.length}/{run.outcomes.length} matched</summary>
       <div>
         <button onClick={()=>onLoad(config)}>Load configuration</button>
         <button onClick={()=>loadSymbols(run.outcomes)}>Load exact batch</button>
         <button disabled={!matches.length} onClick={()=>loadSymbols(matches)}>Load matches</button>
       </div>
       <ul>{run.outcomes.map(row=><li key={row.canonical_id}>{row.symbol} · {row.canonical_id} · {row.status}</li>)}</ul>
     </details>;
   })}
 </section>;
}
