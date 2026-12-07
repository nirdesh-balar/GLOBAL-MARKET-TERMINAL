import {useLayoutEffect,useRef,useState} from 'react';
import {X} from 'lucide-react';
import type {Pane,ChartAppearance} from '../types';
import {getCandleColors, LIGHT_THEME, DARK_THEME} from '../charts/appearance';
import {defaultRangeSize, maxRangeSize} from '../charts/rangeBarsProjection';
import {defaultBoxSize, defaultReversalBoxes, maxBoxSize, maxReversalBoxes} from '../charts/pointAndFigureProjection';
import {defaultKagiReversal} from '../charts/kagiProjection';
import {defaultRenkoSize} from '../charts/renkoProjection';

function PriceUnitSetting({label, field, description, size, apply, maximum, integer=false}:{label:string; field:string; description:string; size:number; apply:(value:number)=>void; maximum?:number; integer?:boolean}) {
 const [draft,setDraft]=useState(String(size));
 const value=Number(draft);
 const valid=Number.isFinite(value)&&value>0&&(maximum===undefined||value<=maximum)&&(!integer||Number.isInteger(value));
 return <div>
   <label>{label}<input type="number" step={integer?1:"any"} max={maximum} value={draft} onChange={event=>setDraft(event.target.value)} aria-invalid={!valid}/></label>
   {valid ? <p className="settings-note">{description}</p>
     : <p role="alert">Enter a {integer?'whole':'finite'} {field} greater than zero{maximum!==undefined?` and at most ${maximum.toLocaleString('en-US')}`:''}.</p>}
   <button className="secondary-button" disabled={!valid||value===size} onClick={()=>apply(value)}>Apply {field}</button>
 </div>;
}

function AppearanceNumber({label,value,min,max,step,apply}:{
 label:string;value:number;min:number;max:number;step:number;apply:(value:number)=>void;
}){
 const [draft,setDraft]=useState<string|null>(null);
 const text=draft??String(value);
 const valid=text.trim()!==''&&Number.isFinite(Number(text))&&Number(text)>=min&&Number(text)<=max;
 return <label>{label}<input aria-label={label} type="number" min={min} max={max} step={step}
   aria-invalid={!valid} value={text} onBlur={()=>setDraft(null)} onChange={e=>{
     const raw=e.target.value,n=e.target.valueAsNumber;
     setDraft(raw);
     if(Number.isFinite(n)&&n>=min&&n<=max)apply(n);
   }}/>{!valid&&<small role="status">Enter a value from {min} to {max}.</small>}</label>;
}

export function ChartSettings({pane,theme,onChange,onClose}:{pane:Pane;theme:'dark'|'light';onChange:(v:Partial<Pane>)=>void;onClose:()=>void}){
 const [tab,setTab]=useState('Symbol');const a=pane.appearance;
 const dialog=useRef<HTMLElement>(null);
 useLayoutEffect(()=>{
   const previous=document.activeElement instanceof HTMLElement?document.activeElement:null;
   dialog.current?.querySelector<HTMLButtonElement>('nav button')?.focus();
   return ()=>{if(previous?.isConnected)previous.focus();};
 },[]);
 const candleDefaults=getCandleColors(a,theme);
 const set=(key:keyof ChartAppearance,value:unknown)=>onChange({appearance:{...a,[key]:value}});
 const color=(key:keyof ChartAppearance,label:string,fallback?:string)=><label>{label}<input aria-label={label} type="color" value={String(a[key]||fallback||'#ffffff')} onChange={e=>set(key,e.target.value)}/></label>;
 const toggle=(key:keyof ChartAppearance,label:string)=><label className="checkbox-field"><input aria-label={label} type="checkbox" checked={Boolean(a[key])} onChange={e=>set(key,e.target.checked)}/>{label}</label>;
 const num=(key:keyof ChartAppearance,label:string,min:number,max:number,step:number)=>
   <AppearanceNumber key={key} label={label} min={min} max={max} step={step} value={Number(a[key])} apply={n=>set(key,n)}/>;
 return <div className="modal-backdrop" onClick={onClose}><section ref={dialog} onKeyDown={e=>{
  if(e.key==='Escape'){e.stopPropagation();onClose();return;}
  if(e.key!=='Tab')return;
  const controls=Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled)'));
  if(e.shiftKey&&document.activeElement===controls[0]){e.preventDefault();controls.at(-1)?.focus();}
  if(!e.shiftKey&&document.activeElement===controls.at(-1)){e.preventDefault();controls[0]?.focus();}
 }} className="chart-settings-modal" role="dialog" aria-label="Chart settings" aria-modal="true" onClick={e=>e.stopPropagation()}><header><h2>Chart settings <small>Chart {Number(pane.id)+1} · {pane.name||pane.symbol} · {pane.timeframe}</small></h2><button aria-label="Close chart settings" onClick={onClose}><X size={18}/></button></header><nav aria-label="Chart settings categories" onKeyDown={e=>{
  const buttons=Array.from(e.currentTarget.querySelectorAll('button'));
  const i=buttons.indexOf(e.target as HTMLButtonElement);
  if(i<0||!['ArrowRight','ArrowLeft','Home','End'].includes(e.key))return;
  const next=e.key==='Home'?0:e.key==='End'?buttons.length-1:(i+(e.key==='ArrowRight'?1:-1)+buttons.length)%buttons.length;
  e.preventDefault();buttons[next].focus();buttons[next].click();
 }}>{['Symbol','Canvas','Scales','Time'].map(t=><button key={t} aria-pressed={tab===t} className={tab===t?'selected':''} onClick={()=>setTab(t)}>{t}</button>)}</nav><div className="indicator-fields">
 {tab==='Symbol'&&<>{pane.chart_type==='range-bars'&&<PriceUnitSetting key={pane.id} label="Range Bars size" field="range size" description="Fixed price units between high and low. Completed provider closes generate filled bars at their source time. Dashed outlines show the working bar." size={pane.range_bar_size??defaultRangeSize} maximum={maxRangeSize} apply={value=>onChange({range_bar_size:value})}/>}{pane.chart_type==='point-and-figure'&&<div key={pane.id}>
   <PriceUnitSetting label="Point &amp; Figure box size" field="box size" description="Price units per box. Each completed close adds boxes at its provider timestamp." size={pane.point_figure_box_size??defaultBoxSize} maximum={maxBoxSize} apply={value=>onChange({point_figure_box_size:value})}/>
   <PriceUnitSetting label="Point &amp; Figure reversal boxes" field="reversal boxes" description="Opposite boxes required to start a new column." size={pane.point_figure_reversal_boxes??defaultReversalBoxes} maximum={maxReversalBoxes} integer apply={value=>onChange({point_figure_reversal_boxes:value})}/>
 </div>}{pane.chart_type==='renko'&&<PriceUnitSetting label="Renko brick size" field="brick size" description="Price units per brick. Completed closes confirm bricks on the provider time axis." key={pane.id} size={pane.renko_brick_size??defaultRenkoSize} apply={value=>onChange({renko_brick_size:value})}/>}{pane.chart_type==='kagi'&&<PriceUnitSetting key={pane.id} label="Kagi reversal amount" field="reversal amount" description="Price units against the current direction required for a reversal. Kagi uses completed provider closes." size={pane.kagi_reversal_amount??defaultKagiReversal} apply={value=>onChange({kagi_reversal_amount:value})}/>}{color('up_color','Bullish candle',candleDefaults.upColor)}{color('down_color','Bearish candle',candleDefaults.downColor)}{color('wick_up','Bullish wick',candleDefaults.wickUpColor)}{color('wick_down','Bearish wick',candleDefaults.wickDownColor)}{color('border_up','Bullish border',candleDefaults.borderUpColor)}{color('border_down','Bearish border',candleDefaults.borderDownColor)}{toggle('borders','Candle borders')}{toggle('price_line','Last price line')}{toggle('last_value','Last value label')}<button className="secondary-button" onClick={()=>onChange({appearance:{...a,up_color:theme==='light'?LIGHT_THEME.bullish:DARK_THEME.bullish,down_color:theme==='light'?LIGHT_THEME.bearish:DARK_THEME.bearish,wick_up:theme==='light'?LIGHT_THEME.bullish:DARK_THEME.bullish,wick_down:theme==='light'?LIGHT_THEME.bearish:DARK_THEME.bearish,border_up:theme==='light'?LIGHT_THEME.bullish:DARK_THEME.bullish,border_down:theme==='light'?LIGHT_THEME.bearish:DARK_THEME.bearish}})}>Use theme candle colors</button></>}
 {tab==='Canvas'&&<>{color('background','Chart background',theme==='dark'?DARK_THEME.background:LIGHT_THEME.background)}{color('grid_color','Grid color',theme==='dark'?DARK_THEME.grid:LIGHT_THEME.grid)}{num('grid_opacity','Grid opacity',0,1,.05)}{toggle('grid_visible','Show grid')}{toggle('watermark','Symbol watermark')}{toggle('crosshair','Show crosshair')}<button className="secondary-button" onClick={()=>onChange({appearance:{...a,background:null,grid_color:null}})}>Use theme colors</button></>}
 {tab==='Scales'&&<><label>Price scale<select aria-label="Price scale mode" value={pane.scale.percentage?'percentage':pane.scale.logarithmic?'logarithmic':'linear'} onChange={e=>onChange({scale:{...pane.scale,logarithmic:e.target.value==='logarithmic',percentage:e.target.value==='percentage'}})}><option value="linear">Linear</option><option value="logarithmic">Logarithmic</option><option value="percentage">Percentage</option></select></label><label className="checkbox-field"><input aria-label="Automatic scale" type="checkbox" checked={pane.scale.auto} onChange={e=>onChange({scale:{...pane.scale,auto:e.target.checked}})}/>Automatic scale (off: drag price axis)</label>{num('margin_top','Top margin',0,.4,.01)}{num('margin_bottom','Bottom margin',0,.4,.01)}</>}
 {tab==='Time'&&<>{toggle('dates_visible','Show date axis')}{toggle('time_visible','Show intraday times')}{toggle('session_separators','Session separators')}{num('bar_spacing','Bar spacing',1,50,1)}<p className="settings-note">Intraday times use {pane.timezone||'Asia/Kolkata'}. Session bounds follow the instrument’s exchange or verified provider periods. Daily bars retain their trading date.</p></>}
 </div><footer><span>Saved locally for this chart · no history fetch</span><button className="secondary-button" onClick={onClose}>Done</button></footer></section></div>;
}
