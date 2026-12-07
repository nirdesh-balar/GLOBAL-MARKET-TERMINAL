export const timeframeGroups = [
  ['m','Minutes',59], ['h','Hours',23], ['d','Days',6],
  ['w','Weeks',4], ['M','Months',6], ['Y','Years',1],
] as const;
type Unit = typeof timeframeGroups[number][0];
export interface IntervalRule {enabled:boolean; min:number; max:number}
export interface StudyPresentation {
  precision?:number|null;
  scale_label?:boolean|null;
  status_values?:boolean;
  status_inputs?:boolean;
  intervals?:Partial<Record<Unit,IntervalRule>>;
}
export interface Presentable {presentation?:StudyPresentation|null}
export function visibleOnInterval(study:Presentable, timeframe:string) {
  const rule=study.presentation?.intervals?.[timeframe.slice(-1) as Unit];
  const count=parseInt(timeframe,10);
  return !rule || (rule.enabled && count>=rule.min && count<=rule.max);
}
export function presentationError(value?:StudyPresentation|null) {
  for(const [unit,label,limit] of timeframeGroups){
    const rule=value?.intervals?.[unit];
    if(rule && (!Number.isInteger(rule.min)||!Number.isInteger(rule.max)||rule.min<1||rule.max>limit||rule.max<rule.min))
      return `${label} must have ordered whole-number bounds between 1 and ${limit}.`;
  }
  return '';
}
