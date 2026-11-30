import {RotateCcw} from 'lucide-react';
import type {ScaleSettings} from '../types';

export function PriceScaleControls({id,scale,onChange,onReset}:{
  id:string;
  scale:ScaleSettings;
  onChange:(value:ScaleSettings)=>void;
  onReset:()=>void;
}){
  return <div className="price-controls">
    <button aria-label={`LOG pane ${id}`} aria-pressed={scale.logarithmic&&!scale.percentage} className={scale.logarithmic&&!scale.percentage?'selected':''}
      onClick={()=>onChange({...scale,logarithmic:!scale.logarithmic,percentage:false})}>LOG</button>
    <button aria-label={`AUTO pane ${id}`} aria-pressed={scale.auto} className={scale.auto?'selected':''}
      onClick={()=>onChange({...scale,auto:!scale.auto})}>AUTO</button>
    <button aria-label={`Percent pane ${id}`} title="Percentage mode is exclusive with logarithmic mode" aria-pressed={scale.percentage} className={scale.percentage?'selected':''}
      onClick={()=>onChange({...scale,percentage:!scale.percentage})}>%</button>
    <button aria-label={`RESET pane ${id}`} onClick={onReset} title="Reset chart"><RotateCcw size={12}/></button>
  </div>;
}
