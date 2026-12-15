import {frames,type Frame,type ConditionDefinition,type Condition,type Group,type Node} from './types';
import {ComparisonEditor,comparison,sources} from './ComparisonEditor';
const labels:Record<string,string>={value:'Threshold / multiplier',period:'Period',fast:'Fast period',slow:'Slow period',signal:'Signal period',source:'Price source',periods:'EMA periods (comma separated)',deviation:'Deviation',multiplier:'Multiplier',currency:'Threshold currency (exact units)',stoch_period:'Stochastic window',k:'K smoothing',d:'D smoothing',volume_basis:'Average window',volume_unit:'Volume unit'};
interface Props {
 group:Group;
 definitions:ConditionDefinition[];
 onChange:(g:Group)=>void;
 depth?:number;
 scanner?:boolean;
}

export function ConditionGroup({group,definitions,onChange,depth=0,scanner}:Props){
 const fresh=(kind=definitions[0].kind):Condition=>{
   const definition=definitions.find(d=>d.kind===kind)!;
   return {type:'condition',kind,params:{...definition.defaults}};
 };
 const full=group.children.length>=12;
 const add=(node:Node)=>onChange({...group,children:[...group.children,node]});
 return <fieldset className="condition-group" data-testid="condition-group">
   <legend><select aria-label={`Group operator level ${depth}`} value={group.op}
     onChange={e=>onChange({...group,op:e.target.value as Group['op']})}>
     <option value="and">AND · all conditions</option><option value="or">OR · any condition</option>
   </select></legend>
   {group.children.map((node,i)=>{
     const id=depth+'-'+i;
     const replace=(next:Node)=>onChange({...group,children:group.children.map((n,j)=>j===i?next:n)});
     return <div key={i} className="condition-row" data-testid="condition-row">
       {node.type==='group'?<ConditionGroup scanner={scanner} group={node} definitions={definitions} depth={depth+1} onChange={replace}/>
       :<div className="condition-fields">
         <select aria-label={'Condition '+id} value={node.type==='comparison'?'comparison':node.kind}
           onChange={e=>replace({...(e.target.value==='comparison'?comparison():fresh(e.target.value)),interval:node.interval})}>
           {scanner&&<option value="comparison">Custom comparison</option>}
           {[...new Set(definitions.map(d=>d.family))].map(f=><optgroup key={f} label={f}>
             {definitions.filter(d=>d.family===f).map(d=><option key={d.kind} value={d.kind}>{d.label}</option>)}
           </optgroup>)}
         </select>
         {scanner&&<select aria-label={'Condition interval '+id} value={node.interval||''}
           onChange={e=>replace({...node,interval:e.target.value as Frame||undefined})}>
           <option value="">Main interval</option>
           {frames.map(t=><option key={t} value={t}>Interval · {t}</option>)}
         </select>}
         {node.type==='comparison'?<ComparisonEditor node={node} id={id} update={replace}/>:
         Object.entries(node.params).map(([key,value])=>{
           const update=(next:string|number)=>replace({...node,params:{...node.params,[key]:next}});
           const choices=key==='source'?sources:key==='volume_basis'?['previous','including_current']:
             key==='volume_unit'?['shares','provider','base','quote','contracts']:null;
           return <label key={key}>{labels[key]||key}
             {choices?<select aria-label={key+' '+id} value={value} onChange={e=>update(e.target.value)}>
               {choices.map(v=><option key={v}>{v}</option>)}</select>:
               <input aria-label={key+' '+id} type={typeof value==='number'?'number':'text'} step="any" value={value}
                 onChange={e=>update(typeof value==='number'?Number(e.target.value):e.target.value)}/>}
           </label>;
         })}
       </div>}
       <button aria-label={'Remove condition '+id} disabled={group.children.length===1}
         onClick={()=>onChange({...group,children:group.children.filter((_,j)=>j!==i)})}>×</button>
     </div>;
   })}
   <div className="condition-actions">
     <button aria-label={'Add condition level '+depth} disabled={full} onClick={()=>add(fresh())}>+ Condition</button>
     {scanner&&<button aria-label={'Add comparison level '+depth} disabled={full} onClick={()=>add(comparison())}>+ Compare</button>}
     <button aria-label={'Add group level '+depth} disabled={full||depth>=3}
       onClick={()=>add({type:'group',op:'or',children:[fresh()]})}>+ Nested group</button>
   </div>
 </fieldset>;
}

export function ConditionBuilder(props:Props){
 return <section className="condition-builder"><header><strong>Conditions</strong>
   <small>{props.scanner?'Use up to three intervals including the main one. Use completed candles for multiple intervals. Limit each batch to 100 symbol and interval pairs. Crosses use consecutive values on the chosen interval.':'Unknown values remain unknown · fresh crosses use consecutive completed candles'}</small>
 </header><ConditionGroup {...props}/></section>;
}
