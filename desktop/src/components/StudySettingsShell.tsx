import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {ChevronDown,X} from 'lucide-react';
import {timeframeGroups,presentationError,type StudyPresentation} from '../charts/studyPresentation';
const tabs=['Inputs','Style','Visibility'] as const;
type Tab=typeof tabs[number];
export function StudySettingsShell({title,label,closeLabel,inputs,style,value,onPresentation,onClose,onApply,onReset,onDefault,validate,initialTab='Inputs',parameters=true,scaleDefault,hasScale=true,hasValues=true}:{
  title:string;label:string;closeLabel:string;inputs:ReactNode;style:ReactNode;value?:StudyPresentation|null;
  onPresentation:(p:StudyPresentation)=>void;onClose:()=>void;onApply:()=>void;onReset:()=>void;onDefault?:()=>void;
  validate?:()=>string;initialTab?:Tab;parameters?:boolean;scaleDefault?:boolean;hasScale?:boolean;hasValues?:boolean;
}){
  const [tab,setTab]=useState<Tab>(initialTab),[menu,setMenu]=useState(false),[error,setError]=useState(''),[resetEpoch,setResetEpoch]=useState(0);
  const root=useRef<HTMLElement>(null),uid=useId();
  useEffect(()=>{
    const previous=document.activeElement as HTMLElement|null;
    root.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
    return ()=>{if(previous?.isConnected) previous.focus()};
  },[]);
  function accept(action:()=>void){const issue=validate?.()||presentationError(value);setError(issue);if(!issue)action();}
  const update=(patch:StudyPresentation)=>onPresentation({...value,...patch});
  return <div className="modal-backdrop nested-modal" onClick={onClose}><section ref={root} role="dialog" aria-modal="true" aria-label={label} className="indicator-settings-dialog b1-settings" onClick={e=>e.stopPropagation()} onKeyDown={e=>{
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();if(menu)setMenu(false);else onClose();}
    if(e.key==='Tab'){
      const focusable=[...e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),[href]')].filter(el=>el.tabIndex>=0&&el.getClientRects().length);
      const first=focusable[0],last=focusable.at(-1);
      if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}
      if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
    }
  }}>
    <header><h2>{title}</h2><button aria-label={closeLabel} onClick={onClose}><X size={18}/></button></header>
    <div role="tablist" aria-label="Study settings sections">{tabs.map((name,i)=><button key={name} role="tab" id={uid+name} aria-controls={uid+'panel'} aria-selected={tab===name} tabIndex={tab===name?0:-1} onClick={()=>setTab(name)} onKeyDown={e=>{
      const index=({ArrowRight:(i+1)%3,ArrowLeft:(i+2)%3,Home:0,End:2} as Record<string,number>)[e.key];
      if(index!==undefined){e.preventDefault();setTab(tabs[index]);document.getElementById(uid+tabs[index])?.focus();}
    }}>{name}</button>)}</div>
    <div role="tabpanel" id={uid+'panel'} aria-labelledby={uid+tab} className="indicator-fields" key={tab+resetEpoch}>
      {tab==='Inputs'&&inputs}
      {tab==='Style'&&<>{style}{hasValues&&<fieldset><legend>Output values</legend><label>Precision<select aria-label="Precision" value={value?.precision??''} onChange={e=>update({precision:e.target.value===''?null:Number(e.target.value)})}><option value="">Default</option>{[0,1,2,3,4,5,6,7,8].map(n=><option key={n}>{n}</option>)}</select></label>
        {hasScale&&<label><input type="checkbox" checked={value?.scale_label??scaleDefault??false} onChange={e=>update({scale_label:e.target.checked})}/>Labels on price scale</label>}
        <label><input type="checkbox" checked={value?.status_values!==false} onChange={e=>update({status_values:e.target.checked})}/>Values in status line</label></fieldset>}
        {parameters&&<fieldset><legend>Input values</legend><label><input type="checkbox" checked={value?.status_inputs!==false} onChange={e=>update({status_inputs:e.target.checked})}/>Inputs in status line</label></fieldset>}</>}
      {tab==='Visibility'&&timeframeGroups.map(([unit,name,limit])=>{
        const rule=value?.intervals?.[unit]??{enabled:true,min:1,max:limit};
        const set=(patch:Partial<typeof rule>)=>update({intervals:{...value?.intervals,[unit]:{...rule,...patch}}});
        return <fieldset className="study-interval-rule" key={unit}><label><input type="checkbox" checked={rule.enabled} onChange={e=>set({enabled:e.target.checked})}/>{name}</label>
          {limit>1&&(['min','max'] as const).map(bound=><label key={bound}>{bound==='min'?'From':'To'}<input aria-label={name+' '+bound} type="number" min={1} max={limit} disabled={!rule.enabled} value={Number.isFinite(rule[bound])?rule[bound]:''} onChange={e=>set({[bound]:e.target.valueAsNumber})}/></label>)}
          {limit>1&&<div className="study-range-sliders">{(['min','max'] as const).map(bound=><input key={bound} type="range" min={1} max={limit} aria-label={name+' '+bound+' slider'} disabled={!rule.enabled} value={Number.isFinite(rule[bound])?rule[bound]:1} onChange={e=>set({[bound]:Number(e.target.value)})}/>)}</div>}</fieldset>;
      })}
    </div>
    {error&&<p role="alert" className="error">{error}</p>}
    <footer><div className="study-defaults"><button aria-expanded={menu} onClick={()=>setMenu(!menu)}>Defaults <ChevronDown size={12}/></button>{menu&&<div><button onClick={()=>{onReset();setResetEpoch(n=>n+1);setError('');setMenu(false)}}>Reset settings</button>{onDefault&&<button onClick={()=>{setMenu(false);accept(onDefault)}}>Save as default</button>}</div>}</div>
    <button onClick={onClose}>Cancel</button><button className="secondary-button" aria-label="Apply settings" onClick={()=>accept(onApply)}>OK</button></footer>
  </section></div>
}
