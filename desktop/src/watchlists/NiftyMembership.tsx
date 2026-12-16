import {useEffect,useRef,useState} from 'react';
import type {Workspace} from '../types';
import {WatchlistDialog} from './WatchlistDialog';
import type {WatchlistResult} from './types';
import {scheduleMembership} from './membershipSchedule';
import './nifty.css';

type Publication={effective_known?:boolean;source?:string;effective?:string;count?:number};
type IndexInfo={id:string;name:string;fixed:number|null;auto:boolean;updated:string|null;
  current:Publication;pending:Publication;changes?:{added:string[];removed:string[];renamed:{before:string;after:string;name:string}[]}};
export type IndexStatus={replaced?:boolean;delivery:{enabled:boolean;hours:number;last?:string;date?:string;failed:boolean;bundle_error:boolean};indices:IndexInfo[];backup?:'available'|'restored';migration:{
  numbered:boolean;replace:{name:string;count:number}[];retain:number;fingerprint:string}};
export type IndexAction={include_numbered?:boolean;action:'sync'|'import'|'refresh'|'auto'|'background'|'restore'|'preview'|'migrate'|'rollback';
  id?:string;enabled?:boolean;source?:string;effective?:string;count?:number;confirm_reduction?:boolean;content?:string;confirm?:boolean;fingerprint?:string};
export type IndexResult=WatchlistResult & IndexStatus & {watchlist:Workspace['watchlist']};
export type IndexRequest=(op:IndexAction)=>Promise<IndexStatus>;
export const indexList=(id:string)=>id.startsWith('nifty-');

// Licensed delivery and the optional local reference cache share a single schedule.
export function useMembershipSchedule(active:boolean,request:IndexRequest,scheduleVersion:number) {
  const latest=useRef(request);
  latest.current=request;
  const [warning,setWarning]=useState('');
  useEffect(()=>{
    if(!active){setWarning('');return;}
    return scheduleMembership(()=>latest.current({action:'background'}),setWarning);
  },[active,scheduleVersion]);
  return warning;
}

export function NiftyMembership({workspace,request,onClose,warning}:{
  workspace:Workspace;request:IndexRequest;onClose:()=>void;warning:string;
}){
  const [info,setInfo]=useState<IndexStatus>();
  const [online,setOnline]=useState(navigator.onLine);
  useEffect(()=>{
    const update=()=>setOnline(navigator.onLine);
    window.addEventListener('online',update);
    window.addEventListener('offline',update);
    return ()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update);};
  },[]);
  const [id,setId]=useState(indexList(workspace.active_watchlist)?workspace.active_watchlist:'nifty-50');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[note,setNote]=useState('');
  const [source,setSource]=useState(''),[effective,setEffective]=useState(''),[count,setCount]=useState('');
  const [file,setFile]=useState<{name:string;content:string}>(),[authorized,setAuthorized]=useState(false);
  const [reduction,setReduction]=useState(false);
  const [numbered,setNumbered]=useState(false);
  const [confirm,setConfirm]=useState<'restore'|'migrate'|'rollback'>();
  const index=info?.indices.find(x=>x.id===id);
  const linked=workspace.watchlists.find(x=>x.id===id);
  const change=index?.changes;
  const reduced=!index?.fixed&&Number(count)>0&&Number(count)<(index?.current.count??0);
  useEffect(()=>{setReduction(false);setAuthorized(false);},[id,count,effective,file,source]);
  const act=async(op:IndexAction)=>{
    setBusy(true);setNote('');setError('');
    try{
      const value=await request(op);
      setInfo(value);setConfirm(undefined);if(!op.include_numbered)setNumbered(false);
      if(op.action==='import'){setFile(undefined);setAuthorized(false);setNote('Complete file validated and stored locally.');}
      if(op.action==='sync')setNote('Checked for constituent updates.');
      if(op.action==='refresh')setNote('Checked the local reference cache.');
      if(op.action==='migrate')setNote('Replaced the confirmed lists. Verified backup retained in this profile.');
      if(op.action==='rollback')setNote('Previous watchlists restored.');
      if(op.action==='restore')setNote('Default lists restored. Custom lists retained.');
    }catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  };
  useEffect(()=>{void act({action:'preview'});},[]);
  const choose=async()=>{
    setBusy(true);setError('');setFile(undefined);setAuthorized(false);
    try{
      const input=await window.terminal.watchlistFile('import');
      if(input&&typeof input!=='string')setFile(input);
    }catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  };
  const legacy=Boolean(info?.migration.replace.length);
  const complete=info?.indices.filter(x=>x.current.count).length??0;
  return <WatchlistDialog title="Index memberships" onClose={()=>{if(!busy)onClose();}}>
    <div className="watchlist-dialog-body nifty-membership">
      <p>{complete}/15 cached · {info?.delivery.enabled
        ? !online?'Offline · saved lists retained':info.delivery.failed?'Sync unavailable · saved lists retained':'Automatic constituent updates enabled'
        :'Automatic downloads disabled · no authorized feed'}</p>
      {info?.delivery.bundle_error&&<p role="alert">Offline dataset unavailable or invalid. Saved lists retained.</p>}
      {info?.delivery.date&&<div>Dataset · {info.delivery.date} · Last online sync · {info.delivery.last?new Date(info.delivery.last).toLocaleString():'Never'}</div>}
      {info?.delivery.enabled&&<button disabled={busy} onClick={()=>void act({action:'sync'})}>Refresh Constituents</button>}
      {legacy&&!complete&&<p>Previous lists preserved. Replacement needs a complete authorized dataset for all 15 indices.</p>}
      {warning&&<p>{warning}</p>}
      {index&&info&&<>
        <label>Index<select aria-label="Reference index" value={id} disabled={busy} onChange={e=>{
          setId(e.target.value);setFile(undefined);setAuthorized(false);setCount('');setEffective('');setSource('');setConfirm(undefined);setNote('');setError('');
        }}>{info.indices.map(i=><option key={i.id} value={i.id}>{i.name} · {i.current.count??'No data'}</option>)}</select></label>
        <strong>{linked?.name??'Not in watchlists'} · {linked?.items.length??0} stocks</strong>
        <div>{index.current.source??'No authorized membership available'} {index.current.effective&&(index.current.effective_known===false?' · as of ':' · effective ')+index.current.effective+' IST'}</div>
        <div>Last synchronized · {index.updated?new Date(index.updated).toLocaleString():'Never'}</div>
        {index.pending.effective&&<div>Scheduled · {index.pending.count} stocks on {index.pending.effective} IST</div>}
        {linked&&<div className="nifty-actions">
          <label><input type="checkbox" checked={index.auto} disabled={busy} onChange={e=>void act({action:'auto',id,enabled:e.target.checked})}/> Auto-sync local data</label>
          <button disabled={busy||!index.current.count&&!index.pending.count} onClick={()=>void act({action:'refresh',id})}>Refresh Now</button>
        </div>}
        {change&&<details><summary>Last changes · +{change.added.length} / −{change.removed.length} · {change.renamed.length} renamed</summary>
          <p>Added · {change.added.join(', ')||'None'}</p><p>Removed · {change.removed.join(', ')||'None'}</p>
          <p>Renamed · {change.renamed.map(x=>x.before+' → '+x.after+' ('+x.name+')').join(', ')||'None'}</p>
        </details>}
        <fieldset disabled={busy}>
          <legend>Complete index CSV</legend>
          <p>Symbol, Series and ISIN Code required. Check the full published count independently. Future files apply from their effective date.</p>
          <label>Source<input value={source} maxLength={120} placeholder="Source label" onChange={e=>setSource(e.target.value)}/></label>
          <label>Effective date (IST)<input type="date" value={effective} onChange={e=>setEffective(e.target.value)}/></label>
          <label>Published count<input type="number" min={1} max={1000} readOnly={!!index.fixed} value={index.fixed??count} onChange={e=>setCount(e.target.value)}/></label>
          <button onClick={()=>void choose()}>{file?.name||'Choose authorized CSV…'}</button>
          <label><input type="checkbox" checked={authorized} onChange={e=>setAuthorized(e.target.checked)}/> I have permission to use this complete file for {index.name}.</label>
          {reduced&&<label><input type="checkbox" checked={reduction} onChange={e=>setReduction(e.target.checked)}/> I verified the published reduction from {index.current.count} to {count}.</label>}
          <button className="primary-button" disabled={(reduced&&!reduction)||!authorized||!file||!source.trim()||!effective||!(index.fixed??Number(count))}
            onClick={()=>void act({action:'import',id,content:file?.content,confirm_reduction:reduction,effective,source,count:index.fixed??Number(count),confirm:true})}>Validate and import</button>
        </fieldset>
        {legacy&&info.migration.numbered&&!info.backup&&<label><input type="checkbox" checked={numbered} disabled={busy}
          onChange={e=>{const checked=e.target.checked;setNumbered(checked);void act({action:'preview',include_numbered:checked});}}/>
          Also replace my custom lists named Nifty 1 through Nifty 5</label>}
        <div className="nifty-actions">
          {legacy&&!info.backup&&<button disabled={busy||complete!==15} onClick={()=>setConfirm('migrate')}>Replace legacy defaults…</button>}
          {!legacy&&<button disabled={busy} onClick={()=>setConfirm('restore')}>Restore Default Watchlists</button>}
          {info.backup==='available'&&<button disabled={busy} onClick={()=>setConfirm('rollback')}>Undo replacement…</button>}
        </div>
        {confirm&&<section>
          {confirm==='migrate'?<p>Back up and export the following lists before replacing {info.migration.replace.map(x=>x.name+' ('+x.count+')').join(', ')} with 15 index lists. Keep {info.migration.retain} custom lists.</p>
            :<p>{confirm==='rollback'?'Restore all replaced lists, including any numbered Nifty lists, from the verified backup?':'Restore missing defaults? Lists without an effective file will be empty.'} Custom lists are preserved.</p>}
          <button disabled={busy} onClick={()=>setConfirm(undefined)}>Cancel</button>
          <button disabled={busy} onClick={()=>void act({action:confirm,confirm:true,include_numbered:confirm==='migrate'&&numbered,fingerprint:info.migration.fingerprint})}>Confirm {confirm}</button>
        </section>}
      </>}
      {error&&<p role="alert">{error}</p>}{note&&<p role="status">{note}</p>}
    </div>
  </WatchlistDialog>;
}
