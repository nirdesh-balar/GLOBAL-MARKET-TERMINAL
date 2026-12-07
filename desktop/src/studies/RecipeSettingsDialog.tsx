import {useState} from 'react';
import {StudySettingsShell} from '../components/StudySettingsShell';
import type {Study} from '../charts/indicators';
import {defaultRecipe,recipeSources,validRecipe,type AppliedStudy,type StudyRecipe} from './recipes';

export function RecipeSettingsDialog({item,outputs,onClose,onSave,onEditor}:{
  item:AppliedStudy; outputs:Study[];onClose:()=>void;onSave:(item:AppliedStudy)=>void;onEditor?:()=>void;
}){
  const [draft,setDraft]=useState(item);
  const recipe='recipe' in draft?draft.recipe:null;
  const change=(patch:Partial<StudyRecipe>)=>{if('recipe' in draft)setDraft({...draft,recipe:{...draft.recipe,...patch}})};
  return <StudySettingsShell title={item.name+' settings'} label={recipe?'Legacy study settings':'Pine study settings'}
    closeLabel="Close study settings" parameters={false}
    inputs={recipe?<><label>Source<select value={recipe.source} onChange={e=>change({source:e.target.value as StudyRecipe['source']})}>
      {recipeSources.map(source=><option key={source}>{source}</option>)}</select></label>
      {(['rsi','ema','wma'] as const).map(field=><label key={field}>{field.toUpperCase()} length
        <input type="number" min={2} max={200} value={Number.isFinite(recipe[field])?recipe[field]:''} onChange={e=>change({[field]:e.target.valueAsNumber})}/></label>)}</>:
      <><p>This script has no editable instance inputs.</p><button onClick={onEditor}>Open Pine Editor</button></>}
    style={outputs.map((output,index)=>{
      const key=recipe?output.name:String(index),line=draft.line_options?.[key]??{};
      const update=(patch:typeof line)=>setDraft({...draft,line_options:{...draft.line_options,[key]:{...line,...patch}}});
      return <fieldset key={key}><legend>{output.name}</legend><label><input type="checkbox" checked={line.visible!==false} onChange={e=>update({visible:e.target.checked})}/>Show plot</label>
        <label>Color<input type="color" value={line.color??output.color} onChange={e=>update({color:e.target.value})}/></label>
        {!output.histogram&&<><label>Width<select value={line.width??output.width} onChange={e=>update({width:Number(e.target.value) as Study['width']})}>{[1,2,3,4].map(n=><option key={n}>{n}</option>)}</select></label>
        <label>Line style<select value={line.style??output.style} onChange={e=>update({style:Number(e.target.value) as Study['style']})}>{['Solid','Dotted','Dashed','Large dashed','Sparse dotted'].map((s,i)=><option key={s} value={i}>{s}</option>)}</select></label></>}</fieldset>})}
    value={draft.presentation} onPresentation={presentation=>setDraft({...draft,presentation})}
    validate={()=>recipe&&!validRecipe(recipe)?'Lengths must be whole numbers from 2 to 200.':''}
    onReset={()=>setDraft({...item,...('recipe' in item?{recipe:{...defaultRecipe}}:{}),presentation:undefined,line_options:{}})}
    onClose={onClose} onApply={()=>onSave(draft)}/>;
}
