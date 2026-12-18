import {ScanHistory} from './ScanHistory';
import './screener.css';
import {useEffect,useRef,useState} from 'react';import type {Instrument,Watchlist} from '../types';import {api} from '../services/api';import {Search} from '../components/Search';import {ConditionBuilder} from './ConditionBuilder';import {MarketUniverseSelector,TimeframeSelector} from './MarketUniverseSelector';import {SavedScreeners} from './SavedScreeners';import {ScanProgress} from './ScanProgress';import {ScreenerResults} from './ScreenerResults';import {defaultConfig,type ConditionDefinition,type Job,type Preset,type ScreenConfig,type ScreenResult,type Universe} from './types';
export function ScreenerPage({active,watchlists,onChart,onAdd,onBack,onAlert,onGrid}:{onGrid:(rows:ScreenResult[],source:string)=>void;active:boolean;watchlists:Watchlist[];onChart:(r:ScreenResult)=>void;onAdd:(r:ScreenResult,list:string)=>Promise<void>;onBack:()=>void;onAlert:(r:ScreenResult)=>void}){
 const [history,setHistory]=useState(false),[saving,setSaving]=useState(false),[ready,setReady]=useState(false);
 const [cancelling,setCancelling]=useState(false),generation=useRef(0);
 const [universes,setUniverses]=useState<Universe[]>([]),[definitions,setDefinitions]=useState<ConditionDefinition[]>([]),[config,setConfig]=useState(defaultConfig),[presets,setPresets]=useState<Preset[]>([]),[selected,setSelected]=useState(''),[name,setName]=useState('My historical screen'),[job,setJob]=useState<Job|null>(null),[rows,setRows]=useState<ScreenResult[]>([]),[notice,setNotice]=useState(''),[discover,setDiscover]=useState(false),[submitting,setSubmitting]=useState(false);const base=useRef<ScreenResult[]>([]),runningConfig=useRef<ScreenConfig|null>(null);const busy=saving||history||cancelling||submitting||!!job&&['running','cooldown'].includes(job.state);
 const refresh=()=>api<Universe[]>('/api/screener/universes').then(setUniverses);
 useEffect(()=>{let live=true;Promise.allSettled([api<Universe[]>('/api/screener/universes'),api<ConditionDefinition[]>('/api/screener/conditions'),api<{presets:Preset[]}>('/api/screener/presets')]).then(([u,d,p])=>{if(live){if(u.status==='fulfilled')setUniverses(u.value);if(d.status==='fulfilled')setDefinitions(d.value);if(p.status==='fulfilled'){setPresets(p.value.presets);setReady(true);}for(const result of [u,d,p])if(result.status==='rejected')setNotice(result.reason.message);}}).catch(e=>setNotice(e.message));return()=>{live=false;};},[]);
 const receive=async(id:string,owner:number)=>{
   const data=await api<{job:Job;results:ScreenResult[]}>(`/api/screener/jobs/${id}/results`);
   if(owner!==generation.current)return;
   setJob(data.job);
   setRows([...new Map([...base.current,...data.results].map(r=>[(r.canonical_id||r.symbol)+'/'+r.timeframe,r])).values()]);
 };
 useEffect(()=>{
   if(!job||cancelling||!['running','cooldown'].includes(job.state))return;
   const owner=++generation.current;
   let pending=false;
   const poll=async()=>{
     if(pending)return;
     pending=true;
     try{await receive(job.id,owner);}
     catch(e){if(owner===generation.current)setNotice((e as Error).message);}
     finally{pending=false;}
   };
   void poll();
   const timer=setInterval(()=>void poll(),700);
   return ()=>{generation.current++;clearInterval(timer);};
 },[job?.id,job?.state,cancelling]);
 const cancel=async()=>{
   if(!job||cancelling)return;
   generation.current++;
   setCancelling(true);
   try{
     await api(`/api/screener/jobs/${job.id}/cancel`,'POST');
     await receive(job.id,generation.current);
   }catch(e){setNotice((e as Error).message);}
   finally{setCancelling(false);}
 };
 const restore=(next:ScreenConfig)=>{
   generation.current++;
   setConfig(structuredClone(next));
   setJob(null);
   setRows([]);
   setSelected('');
   setName('Restored scan');
   setNotice('');
   setHistory(false);
 };
 const signature=config.mode==='watchlist'?JSON.stringify(watchlists.find(w=>w.id===config.watchlist)?.items.map(r=>r.canonical_id||r.instrument_id||r.symbol)??[]):'';
 const scanMembership=useRef('');
 const changed=!!job&&scanMembership.current!==signature;
 const run=async(append=false)=>{setNotice('');setSubmitting(true);const previous=job;setJob(null);setRows(append?rows:[]);const next=append?{...config,offset:job!.next_offset}:config;try{const j=await api<Job>('/api/screener/jobs','POST',next);scanMembership.current=signature;base.current=append?rows:[];runningConfig.current=structuredClone(next);setConfig(next);setRows(base.current);setJob(j);}catch(e){setJob(previous);setRows(rows);setNotice((e as Error).message);}finally{setSubmitting(false);}};
 const save=async(duplicate=false)=>{setSaving(true);try{const id=duplicate||!selected?crypto.randomUUID():selected,n=duplicate?(name.slice(0,59)+' copy'):name.trim(),p={id,name:n,config:structuredClone(config)},next=[...presets.filter(v=>v.id!==id),p];await api('/api/screener/presets','PUT',{version:1,presets:next});setPresets(next);setSelected(id);setName(n);setNotice('Screener preset saved locally.');}catch(e){setNotice((e as Error).message);}finally{setSaving(false);}};
 return <div className="screener-workspace" style={{display:active?'flex':'none'}} data-testid="screener-page"><header className="screener-header"><div><strong>Historical Market Screener</strong><small>Advanced Scanner · local batches</small></div><button onClick={onBack}>Return to charts</button><button disabled={busy} onClick={()=>{setNotice('');setHistory(true);}}>Scan history</button><button disabled={busy||!definitions.length} onClick={()=>void run()}>Run scan</button><button disabled={busy||!job||changed||job.state!=='completed'||job.counts.processed!==job.batch_total||job.next_offset>=job.universe_total||JSON.stringify({...config,offset:0})!==JSON.stringify({...runningConfig.current,offset:0})} onClick={()=>void run(true)}>Next batch</button><button disabled={busy||!job} onClick={()=>void run()}>Re-run scan</button></header>
 <SavedScreeners presets={presets} selected={selected} name={name} busy={busy||!ready} onName={setName} onSelect={id=>{setSelected(id);const p=presets.find(p=>p.id===id);if(p){setName(p.name);setConfig(structuredClone(p.config));}}} onSave={()=>void save()} onDuplicate={()=>void save(true)} onReset={()=>{setConfig({...config,conditions:defaultConfig().conditions,offset:0});setSelected('');}}/>
 <div className="screener-content"><aside className="screener-configuration"><fieldset disabled={busy}><MarketUniverseSelector config={config} universes={universes} watchlists={watchlists} onChange={setConfig} onDiscover={()=>setDiscover(true)}/><TimeframeSelector config={config} onChange={setConfig}/>{definitions.length>0&&<ConditionBuilder scanner group={config.conditions} definitions={definitions} onChange={conditions=>setConfig({...config,conditions})}/>}</fieldset><p>Raw price/ATR thresholds require the exact quote currency (GBP differs from GBp). Volume ratios stay within each instrument; crypto base/quote denomination is not assumed. Historical as-of scans use completed periods and current Yahoo adjustment factors when enabled.</p></aside><main className="screener-output">{changed&&<p role="status">Selection changed. Start a new scan before continuing.</p>}<ScanProgress accumulated={rows.length} preparing={submitting} job={job} onCancel={()=>void cancel()}/><ScreenerResults onGrid={onGrid} onAlert={onAlert} rows={rows} watchlists={watchlists} onOpen={onChart} onAdd={onAdd} onNotice={setNotice}/>{history&&<ScanHistory onLoad={restore} onClose={()=>setHistory(false)}/>}</main></div>
 {notice&&<div className="screener-notice" role="status">{notice}<button aria-label="Dismiss screener notice" onClick={()=>setNotice('')}>×</button></div>}{discover&&<Search onClose={()=>setDiscover(false)} watchlist={[]} onSelect={r=>{setConfig({...config,mode:'symbols',symbols:[...new Set([...config.symbols,r.canonical_id||r.id])],offset:0});setDiscover(false);void refresh();}} onWatch={r=>onAdd(r as unknown as ScreenResult,'favourites').catch(e=>setNotice(e.message))}/>}
 </div>;
}
