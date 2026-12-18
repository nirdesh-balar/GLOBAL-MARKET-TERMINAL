import {useEffect,useRef,useState} from 'react';
import type {Workspace} from '../types';
import {WatchlistDialog} from './WatchlistDialog';
import type {WatchlistResult} from './types';
import {scheduleMembership} from './membershipSchedule';
import './nifty.css';

type Publication={verified?:string;reference?:string;hash?:string;published?:string;effective_known?:boolean;source?:string;effective?:string;count?:number};
type IndexInfo={id:string;name:string;fixed:number|null;auto:boolean;updated:string|null;
  applied?:Publication;current:Publication;pending:Publication;changes?:{added:string[];removed:string[];renamed:{before:string;after:string;name:string}[]}};
export type IndexStatus={replaced?:boolean;delivery:{outcome?:string;next_check_ms?:number|null;enabled:boolean;hours:number;last?:string;date?:string;failed:boolean;bundle_error:boolean};indices:IndexInfo[];backup?:'available'|'restored';migration:{
  numbered:boolean;replace:{name:string;count:number}[];retain:number;fingerprint:string}};
export type IndexAction={include_numbered?:boolean;action:'sync'|'refresh'|'auto'|'background'|'restore'|'preview'|'migrate'|'rollback';
  id?:string;enabled?:boolean;confirm?:boolean;fingerprint?:string};
export type IndexResult=WatchlistResult & IndexStatus & {watchlist:Workspace['watchlist']};
export type IndexRequest=(op:IndexAction)=>Promise<IndexStatus>;
export const indexList=(id:string)=>id.startsWith('nifty-');

// Licensed delivery and the optional local reference cache share a single schedule.
export function useMembershipSchedule(active:boolean,request:IndexRequest,scheduleVersion:number,feedEnabled:boolean,privateRevision?:string|null) {
  const latest=useRef(request);
  latest.current=request;
  const [warning,setWarning]=useState('');
  useEffect(()=>{
    if(!active){setWarning('');return;}
    return scheduleMembership(()=>latest.current({action:'background'}),setWarning);
  },[active,scheduleVersion,feedEnabled,privateRevision]);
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
  const [numbered,setNumbered]=useState(false);
  const [confirm,setConfirm]=useState<'restore'|'migrate'|'rollback'>();
  const index=info?.indices.find(x=>x.id===id);
  const linked=workspace.watchlists.find(x=>x.id===id);
  const change=index?.changes;
  const applied=linked?.items.length ? index?.applied : undefined;
  const referenceDay=applied?.verified??applied?.published??applied?.effective;
  // Review dates use IST. A scheduled change stays current until its effective date.
  const stale=!applied?.verified&&referenceDay&&Date.now()>=Date.parse(referenceDay+'T00:00:00+05:30')+
    Math.max(24,info?.delivery.hours??24)*3600000;
  const reviewDue=applied?.verified&&Date.now()>=Date.parse(applied.verified+'T00:00:00+05:30')+30*86400000;
  const act=async(op:IndexAction)=>{
    setBusy(true);setNote('');setError('');
    try{
      const value=await request(op);
      setInfo(value);setConfirm(undefined);if(!op.include_numbered)setNumbered(false);
      if(op.action==='sync'){
        const outcome=value.delivery.outcome;
        if(value.delivery.failed)setError('Constituent update failed. Last saved lists retained.');
        else setNote(outcome==='pending'?'Publication verified and synchronized.':
          outcome==='cooldown'?'Please wait one minute between checks.':
          outcome==='paused'?'No active automatic memberships.':'Feed unavailable. Saved lists retained.');
      }
      if(op.action==='refresh')setNote('Checked the local reference cache.');
      if(op.action==='migrate')setNote('Replaced the confirmed lists. Verified backup retained in this profile.');
      if(op.action==='rollback')setNote('Previous watchlists restored.');
      if(op.action==='restore')setNote('Default lists restored. Custom lists retained.');
    }catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  };
  useEffect(()=>{
    let current=true;
    void request({action:'preview'}).then(value=>{if(current)setInfo(value);},
      e=>{if(current)setError((e as Error).message);});
    return ()=>{current=false;};
  },[workspace.watchlist_revision]);
  const legacy=Boolean(info?.migration.replace.length);
  const complete=info?.indices.filter(x=>x.current.count).length??0;
  const verified=info?.indices.filter(x=>x.applied?.verified&&workspace.watchlists.some(
    list=>list.id===x.id&&list.items.length===x.applied?.count)).length??0;
  return <WatchlistDialog title="Index memberships" onClose={()=>{if(!busy)onClose();}}>
    <div className="watchlist-dialog-body nifty-membership">
      {info&&<p>{verified}/15 verified lists · {info.delivery.enabled
        ? !online?'Offline · saved lists retained':info.delivery.failed?'Sync unavailable · saved lists retained':'Automatic constituent updates enabled'
        :'Local updates only'}</p>}
      {info?.delivery.bundle_error&&<p role="alert">Offline dataset unavailable or invalid. Saved lists retained.</p>}
      {info&&<div>Last online sync · {info.delivery.last?new Date(info.delivery.last).toLocaleString():'Never'}
        {info.delivery.date&&' · Dataset '+info.delivery.date}</div>}
      {info?.delivery.enabled&&<button disabled={busy||!online} onClick={()=>void act({action:'sync'})}>Refresh Constituents</button>}
      {legacy&&!complete&&<p>Previous lists preserved. Replacement needs a complete authorized dataset for all 15 indices.</p>}
      {warning&&<p>{warning}</p>}
      {index&&info&&<>
        <label>Index<select aria-label="Reference index" value={id} disabled={busy} onChange={e=>{
          setId(e.target.value);setConfirm(undefined);setNote('');setError('');
        }}>{info.indices.map(i=><option key={i.id} value={i.id}>{i.name} · {workspace.watchlists.find(list=>list.id===i.id)?.items.length||'Pending'}</option>)}</select></label>
        <strong>{linked?.name??'Not in watchlists'} · {linked?.items.length??0} stocks</strong>
        <div>{applied?.verified ? <>
          Verified {applied.verified} · effective {applied.effective} IST
          <div>Source · {applied.source}</div><div>{applied.reference}</div>
        </> : applied ? <>{applied.published?'Publication':'Local import'} · {applied.source}
          {referenceDay&&' · '+referenceDay+' IST'}
          {applied.published&&applied.effective_known&&' · effective '+applied.effective+' IST'}</>
          :linked?.items.length?'Saved membership · source date unverified':'Membership unverified · awaiting verified constituents'}</div>
        {applied&&<div>Last applied · {index.updated?new Date(index.updated).toLocaleString():'Unknown'}</div>}
        {reviewDue&&<p role="status">Review overdue · showing last verified constituents</p>}
        {stale&&<p role="status">Stale reference date · showing saved constituents</p>}
        {index.current.count&&(!applied||applied.hash!==index.current.hash||applied.effective!==index.current.effective)&&
          <p>Cached membership not applied · {index.current.count} constituents · {index.current.effective} IST</p>}
        {index.pending.effective&&<div>Scheduled · {index.pending.count} stocks on {index.pending.effective} IST</div>}
        {linked&&<div className="nifty-actions">
          <label><input type="checkbox" checked={index.auto} disabled={busy} onChange={e=>void act({action:'auto',id,enabled:e.target.checked})}/> Apply membership updates automatically</label>
          <button disabled={busy||!index.current.count&&!index.pending.count} onClick={()=>void act({action:'refresh',id})}>Refresh Now</button>
        </div>}
        {change&&<details><summary>Last changes · +{change.added.length} / −{change.removed.length} · {change.renamed.length} renamed</summary>
          <p>Added · {change.added.join(', ')||'None'}</p><p>Removed · {change.removed.join(', ')||'None'}</p>
          <p>Renamed · {change.renamed.map(x=>x.before+' → '+x.after+' ('+x.name+')').join(', ')||'None'}</p>
        </details>}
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
