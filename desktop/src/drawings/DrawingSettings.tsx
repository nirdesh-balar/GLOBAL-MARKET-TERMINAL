import {useState} from 'react';
import type {Drawing,DrawingParameters} from '../types';
import {GhostEditor} from './GhostEditor';
import {FibonacciEditor} from './FibonacciEditor';
import {DrawingPresets} from './DrawingPresets';
import {factoryAppearance,hasPresetFill,supportsPresets} from './presets';
import {twoPointExtensionLevels} from './finance';
import {priceSources} from './analytics';
import {definition} from './registry';

export function DrawingSettings({drawing,onCommit,onImage,onDelete,onClose}:{
 drawing:Drawing;onCommit:(patch:Partial<Drawing>)=>boolean;onImage:()=>void;onDelete:()=>void;onClose:()=>void
}){
 const [draft,setDraft]=useState<Partial<Drawing>>({});
 const transactional=supportsPresets(drawing.kind);
 const chosen={...drawing,...draft},spec=definition(drawing.kind);
 const dirty=Object.keys(draft).length>0;
 function update(patch:Partial<Drawing>) {
   if(drawing.locked)return;
   if(transactional)setDraft(previous=>({...previous,...patch}));
   else onCommit(patch);
 }
 function apply(){
   if(!dirty)return true;
   if(drawing.locked||!onCommit(draft))return false;
   setDraft({});return true;
 }
 const parameter=(name:string,value:number|string|boolean)=>{update({params:{...chosen.params,[name]:value} as DrawingParameters});};
 return <div className="drawing-editor" role="dialog" aria-label="Drawing settings"><strong>{spec.name} settings</strong>
 {transactional&&<DrawingPresets drawing={chosen} edit={update}/>}
 {chosen.kind==='fib_retracement'&&<button disabled={chosen.locked} onClick={()=>update({params:{...chosen.params,levels:twoPointExtensionLevels()}})}>Two-point extension levels</button>}<label><input aria-label="Drawing visible" type="checkbox" checked={chosen.visible!==false} onChange={e=>onCommit({visible:e.target.checked})}/>Visible</label><label><input aria-label="Drawing locked" type="checkbox" checked={!!chosen.locked} onChange={e=>onCommit({locked:e.target.checked})}/>Lock this drawing</label>
 <label>Color<input aria-label="Drawing color" disabled={chosen.locked} type="color" value={chosen.color} onChange={e=>update({color:e.target.value})}/></label><label>Width<select aria-label="Drawing width" disabled={chosen.locked} value={chosen.width} onChange={e=>update({width:Number(e.target.value) as Drawing['width']})}>{[1,2,3,4].map(n=><option key={n}>{n}</option>)}</select></label><label>Line style<select aria-label="Drawing line style" disabled={chosen.locked} value={chosen.dash||'solid'} onChange={e=>update({dash:e.target.value as Drawing['dash']})}>{['solid','dash','dot'].map(n=><option key={n}>{n}</option>)}</select></label>
 {(['opacity','fill_opacity'] as const).filter(k=>k!=='fill_opacity'||!transactional||hasPresetFill(chosen.kind)).map(k=><label key={k}>{k==='opacity'?'Opacity':'Fill opacity'}<input aria-label={k==='opacity'?'Drawing opacity':'Drawing fill opacity'} disabled={chosen.locked} type="number" min={0} max={1} step={.05} value={chosen[k]??(k==='opacity'?1:.08)} onChange={e=>{const n=Number(e.target.value);if(e.target.value&&Number.isFinite(n)&&n>=0&&n<=1)update({[k]:n});}}/></label>)}
 {spec.parameters.filter(param=>param.type!=='levels'&&param.type!=='image'&&!['ghost_bars','price_source','bull_color','bear_color'].includes(param.key)).map(param=>param.type==='boolean'?<label key={param.key}>{param.label}<input type="checkbox" aria-label={param.label} disabled={chosen.locked} checked={Boolean(chosen.params?.[param.key as keyof DrawingParameters]??param.default)} onChange={e=>parameter(param.key,e.target.checked)}/></label>:param.type==='text'?<label key={param.key}>{param.label}<textarea aria-label={param.label} maxLength={2000} disabled={chosen.locked} value={String(chosen.params?.[param.key as keyof DrawingParameters]??param.default)} onChange={e=>parameter(param.key,e.target.value)}/></label>:<label key={param.key}>{param.label}<input aria-label={param.label} type="number" disabled={chosen.locked} min={param.min} max={param.max} step="any" value={Number(chosen.params?.[param.key as keyof DrawingParameters]??param.default)} onChange={e=>{const n=Number(e.target.value);if(e.target.value&&Number.isFinite(n)&&(param.min===undefined||n>=param.min)&&(param.max===undefined||n<=param.max))parameter(param.key,n);}}/></label>)}
 {spec.parameters.filter(p=>['bull_color','bear_color'].includes(p.key)).map(param=><label key={param.key}>{param.label}<input type="color" aria-label={param.label} disabled={chosen.locked} value={String(chosen.params?.[param.key as keyof DrawingParameters]??param.default)} onChange={e=>parameter(param.key,e.target.value)}/></label>)}
 {chosen.kind==='anchored_vwap'&&<label>Price source<select aria-label="VWAP price source" disabled={chosen.locked} value={chosen.params?.price_source??'HLC3'} onChange={e=>parameter('price_source',e.target.value)}>{priceSources.map(s=><option key={s}>{s}</option>)}</select></label>}
 {chosen.kind==='ghost_feed'&&<GhostEditor key={chosen.id} value={chosen.params?.ghost_bars??'0,0,2,-1,1'} locked={!!chosen.locked} onApply={text=>parameter('ghost_bars',text)}/>}
 {spec.parameters.some(p=>p.type==='levels')&&<FibonacciEditor drawing={chosen} onChange={params=>update({params})}/>}
 {chosen.kind==='image'&&<button disabled={chosen.locked} onClick={onImage}>Choose local image</button>}
 {chosen.anchors.map((a,n)=><label key={n}>Anchor {n+1} price<input aria-label={`Drawing anchor ${n+1} price`} disabled={chosen.locked||chosen.kind==='regression_channel'} type="number" value={a.price} min={chosen.version===2?undefined:.000001} step="any" onChange={e=>{const price=Number(e.target.value);if(e.target.value&&(chosen.version===2||price>0)&&Number.isFinite(price))update({anchors:chosen.anchors.map((v,i)=>i===n?{...v,price}:v)});}}/></label>)}
 {chosen.anchors.map((a,n)=><label key={'time-'+n}>Anchor {n+1} UTC time<input aria-label={`Drawing anchor ${n+1} UTC time`} disabled={chosen.locked} type="datetime-local" value={new Date(a.time*1000).toISOString().slice(0,16)} onChange={e=>{const time=Date.parse(e.target.value+'Z')/1000;if(Number.isInteger(time)&&time>=0&&time<=4102444800)update({anchors:chosen.anchors.map((v,i)=>i===n?{...v,time}:v)});}}/></label>)}
 <small>{spec.description} Anchors store time/price; text offsets are relative pixels. Each chart and timeframe stays independent.</small><button disabled={chosen.locked} onClick={onDelete}>Delete selected</button>{transactional&&<>
 <button disabled={chosen.locked} onClick={()=>update(factoryAppearance(chosen))}>Reset appearance</button>
 <button disabled={!dirty||chosen.locked} onClick={()=>apply()}>Apply</button>
 <button onClick={onClose}>Cancel</button></>}
 <button onClick={()=>{if(apply())onClose();}}>Done</button></div>;
}
