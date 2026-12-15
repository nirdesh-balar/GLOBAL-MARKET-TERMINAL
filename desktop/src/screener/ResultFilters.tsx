import {facets,metrics,rangeError,type Facet,type Filters,type Metric} from './filters';
import type {ScreenResult} from './types';

export function ResultFilters({rows,value,onChange}:{rows:ScreenResult[];value:Filters;onChange:(f:Filters)=>void}){
 const update=(change:Partial<Filters>)=>onChange({...value,...change});
 const details=rows.find(r=>r.details?.length)?.details||[];
 const error=rangeError(value);
 return <div className="result-filters">
   {(Object.keys(facets) as Facet[]).map(key=><label key={key}>{facets[key]}
     <select aria-label={'Filter by '+key} value={value[key]} onChange={e=>update({[key]:e.target.value})}>
       <option value="">All</option>
       {[...new Set([value[key],...rows.map(r=>r[key])].filter(Boolean))].sort().map(v=><option key={v}>{v}</option>)}
     </select></label>)}
   <label>Metric<select aria-label="Result metric" value={value.metric}
     onChange={e=>update({metric:e.target.value as Metric,min:'',max:''})}>
     {Object.entries(metrics).map(([k,v])=><option key={k} value={k}>{v}</option>)}
   </select></label>
   <label>Minimum<input type="number" step="any" value={value.min} onChange={e=>update({min:e.target.value})}/></label>
   <label>Maximum<input type="number" step="any" value={value.max} onChange={e=>update({max:e.target.value})}/></label>
   <label>Condition<select aria-label="Filter by condition" value={value.condition} onChange={e=>update({condition:e.target.value})}>
     <option value="">Any</option>
     {details.map((d,i)=><option key={i} value={i+1}>{i+1}. {d.interval} {d.kind}</option>)}
   </select></label>
   {value.condition&&<label>Condition state<select value={value.state} onChange={e=>update({state:e.target.value})}>
     {['matched','no_match','unknown'].map(k=><option key={k}>{k}</option>)}
   </select></label>}
   {error&&<small role="alert">{error}</small>}
 </div>;
}
