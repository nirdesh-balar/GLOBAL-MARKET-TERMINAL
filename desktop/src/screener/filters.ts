import type {ScreenResult} from './types';

export const metrics={change:'Change %',rsi:'RSI 14',relative_volume:'Relative volume',close:'Close',macd:'MACD',volume:'Volume'};
export const facets={market:'Market',exchange:'Exchange',currency:'Currency',provider:'Provider',volume_unit:'Volume unit'};
export type Metric=keyof typeof metrics;
export type Facet=keyof typeof facets;
export type Filters=Record<Facet,string>&{metric:Metric;min:string;max:string;condition:string;state:string};
export const initialFilters:Filters={
 market:'',exchange:'',currency:'',provider:'',volume_unit:'',metric:'change',min:'',max:'',condition:'',state:'matched'
};
export function rangeError(f:Filters){
 if(!f.min&&!f.max)return '';
 if((f.metric==='close'||f.metric==='macd')&&!f.currency)return 'Choose one quote currency to filter prices.';
 if(f.metric==='volume'&&(!f.volume_unit||f.volume_unit.startsWith('provider')))return 'Choose confirmed volume units.';
 if((f.min&&!Number.isFinite(Number(f.min)))||(f.max&&!Number.isFinite(Number(f.max))))return 'Enter finite limits.';
 if(f.min&&f.max&&Number(f.min)>Number(f.max))return 'Minimum exceeds maximum.';
 return '';
}
export function passes(r:ScreenResult,f:Filters){
 for(const key of Object.keys(facets) as Facet[])if(f[key]&&f[key]!==r[key])return false;
 if(f.condition&&r.details?.[Number(f.condition)-1]?.state!==f.state)return false;
 if(!f.min&&!f.max)return true;
 const value=r[f.metric];
 return !rangeError(f)&&value!=null&&Number.isFinite(value)&&(!f.min||value>=Number(f.min))&&(!f.max||value<=Number(f.max));
}
