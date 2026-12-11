import {createContext,useContext,useState} from 'react';
import type {Drawing} from '../types';
import {appearanceOf,presetLimit,presetName,presetPatch,supportsPresets,type DrawingPreset} from './presets';

export const DrawingPresetLibrary = createContext<{presets:DrawingPreset[];save:(value:DrawingPreset[])=>void} | null>(null);

export function DrawingPresets({drawing,edit}:{drawing:Drawing;edit:(value:Partial<Drawing>)=>void}) {
  const library = useContext(DrawingPresetLibrary);
  const [selected,select] = useState('');
  const [name,setName] = useState('');
  const [message,setMessage] = useState('');
  if (!library || !supportsPresets(drawing.kind)) return null;
  const {presets,save} = library;
  const kind = drawing.kind;
  const compatible = presets.filter(p=>p.kind===kind);
  const current = compatible.find(p=>p.id===selected);

  function run(action:()=>void) {
    try {setMessage(''); action();} catch (error) {setMessage((error as Error).message);}
  }
  return <details className="drawing-presets"><summary>Drawing presets</summary>
    <label>Preset<select aria-label="Compatible drawing presets" value={current?.id ?? ''} onChange={e=>{
      select(e.target.value);setName(compatible.find(p=>p.id===e.target.value)?.name??'');setMessage('');
    }}><option value="">Choose preset</option>{compatible.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    <button type="button" disabled={!current||drawing.locked} onClick={()=>run(()=>{if(current)edit(presetPatch(drawing,current));})}>Load into draft</button>
    <label>Name<input aria-label="Drawing preset name" maxLength={64} value={name} onChange={e=>setName(e.target.value)}/></label>
    <button type="button" onClick={()=>run(()=>{
      if(presets.length>=presetLimit) throw Error('This workspace supports 32 drawing presets.');
      const p:DrawingPreset={id:crypto.randomUUID(),version:1,kind,name:presetName(name,kind,presets),appearance:appearanceOf(drawing)};
      save([...presets,p]);select(p.id);setName(p.name);
    })}>Save new preset</button>
    <button type="button" disabled={!current} onClick={()=>run(()=>{
      if(!current)return;
      const next=presetName(name,kind,presets,current.id);
      save(presets.map(p=>p.id===current.id?{...p,name:next}:p));setName(next);
    })}>Rename preset</button>
    <button type="button" disabled={!current} onClick={()=>{save(presets.filter(p=>p.id!==selected));select('');setName('');setMessage('');}}>Remove preset</button>
    {message&&<small role="alert">{message}</small>}
  </details>;
}
