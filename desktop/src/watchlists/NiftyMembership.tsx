import {useEffect,useRef,useState} from 'react';
import type {Workspace} from '../types';
import {WatchlistDialog} from './WatchlistDialog';
import type {WatchlistResult} from './types';
import {scheduleMembership} from './membershipSchedule';
import './nifty.css';

type Publication={source?:string;effective?:string;count?:number};
type IndexInfo={id:string;name:string;fixed:number|null;auto:boolean;updated:string|null;
  current:Publication;pending:Publication;changes?:{added:string[];removed:string[];renamed:{before:string;after:string;name:string}[]}};
export type IndexStatus={indices:IndexInfo[];backup?:'available'|'restored';migration:{
  replace:{name:string;count:number}[];retain:number;fingerprint:string}};
export type IndexAction={action:'import'|'refresh'|'auto'|'background'|'restore'|'preview'|'migrate'|'rollback';
  id?:string;enabled?:boolean;source?:string;effective?:string;count?:number;confirm_reduction?:boolean;content?:string;confirm?:boolean;fingerprint?:string};
export type IndexResult=WatchlistResult & IndexStatus & {watchlist:Workspace['watchlist']};
export type IndexRequest=(op:IndexAction)=>Promise<IndexStatus>;
export const indexList=(id:string)=>id.startsWith('nifty-');

// Only consult the owner's locally authorized reference cache. No remote fallback.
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
  const [id,setId]=useState(indexList(workspace.active_watchlist)?workspace.active_watchlist:'nifty-50');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[note,setNote]=useState('');
  const [source,setSource]=useState(''),[effective,setEffective]=useState(''),[count,setCount]=useState('');
  const [file,setFile]=useState<{name:string;content:string}>(),[authorized,setAuthorized]=useState(false);
  const [reduction,setReduction]=useState(false);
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
      setInfo(value);setConfirm(undefined);
      if(op.action==='import'){setFile(undefined);setAuthorized(false);setNote('Complete file validated and stored locally.');}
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
      <p>Local reference data · {complete}/15 current files. Automatic downloads are disabled.</p>
      {warning&&<p>{warning}</p>}
      {index&&info&&<>
        <label>Index<select aria-label="Reference index" value={id} disabled={busy} onChange={e=>{
          setId(e.target.value);setFile(undefined);setAuthorized(false);setCount('');setEffective('');setSource('');setConfirm(undefined);setNote('');setError('');
        }}>{info.indices.map(i=><option key={i.id} value={i.id}>{i.name} · {i.current.count??'No data'}</option>)}</select></label>
        <strong>{linked?.name??'Not in watchlists'} · {linked?.items.length??0} stocks</strong>
        <div>{index.current.source??'Awaiting an authorized CSV'} {index.current.effective&&' · effective '+index.current.effective+' IST'}</div>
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
        <div className="nifty-actions">
          {legacy&&!info.backup&&<button disabled={busy||complete!==15} onClick={()=>setConfirm('migrate')}>Replace legacy defaults…</button>}
          {!legacy&&<button disabled={busy} onClick={()=>setConfirm('restore')}>Restore Default Watchlists</button>}
          {info.backup==='available'&&<button disabled={busy} onClick={()=>setConfirm('rollback')}>Undo replacement…</button>}
        </div>
        {confirm&&<section>
          {confirm==='migrate'?<p>Back up and export the following lists before replacing {info.migration.replace.map(x=>x.name+' ('+x.count+')').join(', ')} with 15 index lists. Keep {info.migration.retain} custom lists.</p>
            :<p>{confirm==='rollback'?'Restore all replaced lists, including any numbered Nifty lists, from the verified backup?':'Restore missing defaults? Lists without an effective file will be empty.'} Custom lists are preserved.</p>}
          <button disabled={busy} onClick={()=>setConfirm(undefined)}>Cancel</button>
          <button disabled={busy} onClick={()=>void act({action:confirm,confirm:true,fingerprint:info.migration.fingerprint})}>Confirm {confirm}</button>
        </section>}
      </>}
      {error&&<p role="alert">{error}</p>}{note&&<p role="status">{note}</p>}
    </div>
  </WatchlistDialog>;
}
