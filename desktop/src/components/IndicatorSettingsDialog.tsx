import {parameterFreeLabel,studyLegendName} from '../charts/StudyLegend';
import {E3BIndicatorFields} from './E3BIndicatorFields';
import {E3AIndicatorFields} from './E3AIndicatorFields';
import {E2IndicatorFields} from './E2IndicatorFields';
import {useState} from 'react';
import {useContext} from 'react';
import {StudyDefaults} from './StudyDefaults';
import {StudySettingsShell} from './StudySettingsShell';
import type {IndicatorConfig,PriceSource} from '../types';
import {indicatorLabel,validateIndicator,defaultIndicator,standardVwapBands,envelopeSettings,studyStyleOutputs} from '../charts/indicators';
export function IndicatorSettingsDialog({value,onSave,onClose}:{value:IndicatorConfig;onSave:(value:IndicatorConfig)=>void;onClose:()=>void}){
 const [draft,setDraft]=useState({...defaultIndicator(value.kind,value.id),...value});
 const defaults=useContext(StudyDefaults);
 const set=(key:keyof IndicatorConfig,val:unknown)=>setDraft(d=>({...d,[key]:val}));
 const num=(key:keyof IndicatorConfig,label:string,min=1,max=500,step=1)=><label key={key}>{label}<input aria-label={label} type="number" value={Number.isFinite(draft[key])?String(draft[key]):''} min={min} max={max} step={step} onChange={e=>set(key,e.target.value===''?NaN:Number(e.target.value))}/></label>;
 const color=(key:keyof IndicatorConfig,label:string)=><label key={key}>{label}<input aria-label={label} type="color" value={String(draft[key])} onChange={e=>set(key,e.target.value)}/></label>;
 const kind=draft.kind;const outputs=studyStyleOutputs(draft);
 const hasWidth=outputs.some(output=>!output.histogram);
 const hasStroke=outputs.some(output=>!output.histogram&&!output.dots);
 const setLine=(name:string,key:string,val:unknown)=>set('line_options',{...draft.line_options,[name]:{...draft.line_options?.[name],[key]:val}});
 const band=draft.percent_band;
 const envelope=envelopeSettings(draft.envelope);
 const inputs=<>

 {['BBP','ENVELOPE','SMA','EMA','WMA','VWMA','BB','HMA','LINREG','LSMA','DPO','KAMA','MCGINLEY','SMMA','TEMA','DEMA'].includes(kind)&&num('length','Length')}{['RSI','ATR','SUPERTREND','STOCHRSI','ADX','AROON','CMO','VORTEX'].includes(kind)&&num('period',kind==='SUPERTREND'?'ATR period':'Period',2)}
 {!['ATR','SUPERTREND','ICHIMOKU','SAR','ADX','AROON','VORTEX','ULTOSC','CKS','DC','CHAIKIN_VOL','CHOP','MASS','CMF','ADL','VO','EOM','TMF','VROC','PIVOT','SWING_PIVOT','CPR','CPR_MTF','ORB','PREV_OHLC','HALFTREND','RELATIVE_STRENGTH','VRVP','INDIA_VIX','BOP','EFI','NETVOL'].includes(kind)&&<label>Source<select aria-label="Indicator source" value={draft.source} onChange={e=>set('source',e.target.value as PriceSource)}>{['close','open','high','low','HL2','HLC3','OHLC4'].map(s=><option key={s}>{s}</option>)}</select></label>}
 {kind==='ENVELOPE'&&<>
   <label>Percentage<input aria-label="Envelope percentage" type="number" min={0} max={100} step="any" value={Number.isFinite(envelope.percentage)?envelope.percentage:''}
     onChange={e=>set('envelope',{...envelope,percentage:e.target.valueAsNumber})}/></label>
   <label>Moving average type<select aria-label="Moving average type" value={envelope.basis} onChange={e=>set('envelope',{...envelope,basis:e.target.value})}>
     <option value="sma">SMA</option><option value="ema">EMA</option></select></label>
 </>}
 {kind==='MACD'&&<>{num('fast','Fast period')}{num('slow','Slow period',2)}{num('signal','Signal period')}</>}
 {kind==='STOCHRSI'&&<>{num('stoch_period','Stochastic period',2)}{num('k','K smoothing',1,50)}{num('d','D smoothing',1,50)}</>}
 {['RSI','STOCHRSI'].includes(kind)&&<>{num('overbought','Overbought',0,100)}{num('oversold','Oversold',0,100)}</>}
 {kind==='BBP'&&<label>Standard deviation multiplier<input aria-label="Standard deviation multiplier" type="number" min={0} max={10} step="any" value={Number.isFinite(draft.deviation)?draft.deviation:''} onChange={e=>set('deviation',e.target.valueAsNumber)}/></label>}
 {kind==='BB'&&<>{num('deviation','Standard deviation',.1,10,.1)}</>}
 {kind==='SUPERTREND'&&<>{num('multiplier','Multiplier',.1,20,.1)}</>}
 {kind==='VWAP'&&<label>Anchor<select aria-label="VWAP anchor" value={draft.anchor} onChange={e=>set('anchor',e.target.value)}><option value="session">Session (intraday)</option><option value="week">Week</option><option value="month">Month</option></select></label>}
 {kind==='ICHIMOKU'&&<>{num('tenkan','Tenkan length')}{num('kijun','Kijun length')}{num('span_b','Senkou B length')}{num('displacement','Displacement (trading bars)',0)}</>}
 {kind==='SAR'&&<>{num('acceleration','Initial acceleration',.001,1,.001)}{num('acceleration_step','Acceleration step',.001,1,.001)}{num('acceleration_max','Maximum acceleration',.001,1,.001)}</>}
 {kind==='ZIGZAG'&&<>{num('reversal','Reversal percent',.01,100,.1)}<p>Source-based pivots confirm after the reversal threshold. Dashed final leg is provisional; pivot labels show confirmation time in UTC.</p></>}
 {kind==='KAMA'&&<>{num('kama_fast','Fast smoothing length')}{num('kama_slow','Slow smoothing length',2)}</>}
 {kind==='MCGINLEY'&&<>{num('mcginley_factor','McGinley factor',.01,2,.01)}<p>Undefined at a zero denominator; gaps remain blank.</p></>}
 {kind==='DPO'&&<label><input aria-label="Centered DPO" type="checkbox" checked={draft.centered??false} onChange={e=>set('centered',e.target.checked)}/>Center in the past (calculation still uses only available bars)</label>}
 {kind==='LINREG'&&<p>One least-squares fitted segment over the latest Length bars. Refit as new data arrives; no forward projection. LSMA plots each trailing window’s endpoint.</p>}
 {['ADX','AROON','CMO','DPO','VORTEX'].includes(kind)&&<label>Reference levels (comma separated; empty hides)<input aria-label="Reference levels" defaultValue={(draft.reference_levels??(({ADX:[20,25],AROON:[0,50,100],CMO:[-50,0,50],DPO:[0],VORTEX:[1]} as Record<string,number[]>)[kind]??[])).join(', ')} onChange={e=>set('reference_levels',e.target.value.trim()?e.target.value.split(',').map(Number):[])}/></label>}
 <E3BIndicatorFields draft={draft} set={set} num={num}/><E2IndicatorFields draft={draft} set={set} num={num}/><E3AIndicatorFields draft={draft} set={set} num={num}/>
 {kind==='VWAP'&&(draft.vwap_bands??standardVwapBands()).map((band,i,all)=><fieldset key={i}><label><input type="checkbox" checked={band.enabled} onChange={e=>set('vwap_bands',all.map((v,j)=>j===i?{...v,enabled:e.target.checked}:v))}/>Band #{i+1}</label><label>Multiplier<input aria-label={`Band ${i+1} multiplier`} type="number" step="any" max={20} min={0} value={Number.isFinite(band.multiplier)?band.multiplier:''} onChange={e=>set('vwap_bands',all.map((v,j)=>j===i?{...v,multiplier:e.target.valueAsNumber}:v))}/></label></fieldset>)}
 <p>Calculation timeframe · Chart</p></>;
 const style=<>
 {kind==='BBP'&&band&&<fieldset><legend>Middle background (0 to 1)</legend>
   <label><input type="checkbox" checked={band.visible} onChange={e=>set('percent_band',{...band,visible:e.target.checked})}/>Show middle background</label>
   <label>Background color<input type="color" value={band.color} onChange={e=>set('percent_band',{...band,color:e.target.value})}/></label>
   <label>Background opacity<input type="number" min={0} max={1} step=".01" value={Number.isFinite(band.opacity)?band.opacity:''} onChange={e=>set('percent_band',{...band,opacity:e.target.valueAsNumber})}/></label>
 </fieldset>}
 {kind==='ENVELOPE'&&<fieldset><legend>Channel fill</legend>
   <label><input type="checkbox" checked={envelope.fill_visible} onChange={e=>set('envelope',{...envelope,fill_visible:e.target.checked})}/>Background fill</label>
   <label>Fill color<input type="color" value={envelope.fill_color} onChange={e=>set('envelope',{...envelope,fill_color:e.target.value})}/></label>
   {num('cloud_opacity','Fill opacity',0,1,.01)}
 </fieldset>}
 {kind==='MACD'&&<>{color('up_color','Positive histogram color')}{color('down_color','Negative histogram color')}</>}
 {kind==='STOCHRSI'&&<>{color('signal_color','D line color')}</>}
 {kind==='BB'&&<>{color('upper_color','Upper band color')}{color('lower_color','Lower band color')}</>}
 {kind==='SUPERTREND'&&<>{color('up_color','Uptrend color')}{color('down_color','Downtrend color')}</>}
 {kind==='ICHIMOKU'&&<>{num('cloud_opacity','Cloud opacity',0,1,.01)}{color('up_color','Bullish cloud color')}{color('down_color','Bearish cloud color')}</>}
 {['AO','PPO'].includes(kind)&&<>{(['up_color','down_color'] as const).map((key,i)=><label key={key}>{i?'Negative':'Positive'} histogram color<input type="color" aria-label={(i?'Negative':'Positive')+' histogram color'} value={draft[key]} onChange={e=>set(key,e.target.value)}/></label>)}</>}
 {['KC','DC'].includes(kind)&&<>{(['upper_color','lower_color'] as const).map((key,i)=><label key={key}>{i?'Lower':'Upper'} channel fill color<input type="color" aria-label={(i?'Lower':'Upper')+' channel fill color'} value={draft[key]} onChange={e=>set(key,e.target.value)}/></label>)}</>}
 {['KC','DC'].includes(kind)&&num('cloud_opacity','Channel fill opacity',0,1,.01)}
 {num('opacity',kind==='NETVOL'?'Histogram opacity':'Line opacity',0,1,.01)}
 {outputs.length>0&&<fieldset className="study-lines"><legend>Individual lines</legend>{outputs.map(({name,histogram,dots})=>{const o=draft.line_options?.[name]??{};return <div key={name}><label><input aria-label={`Show ${name}`} type="checkbox" checked={o.visible!==false} onChange={e=>setLine(name,'visible',e.target.checked)}/>{name}</label><input aria-label={`${name} color`} type="color" value={o.color??(name.includes('down')||['-DI','-VI','Senkou B','CKS short stop'].includes(name)?draft.down_color:
 name.includes('up')&&!name.endsWith('upper')||['+DI','+VI','Senkou A','CKS long stop'].includes(name)||(histogram && kind!=='NETVOL')?draft.up_color:
 name.endsWith('upper')||name.startsWith('VWAP Upper')||name==='Envelope Upper'||name==='Chikou'?draft.upper_color:
 name.endsWith('lower')||name.startsWith('VWAP Lower')||name==='Envelope Lower'?draft.lower_color:
 ['Kijun','Stoch RSI D','Signal'].includes(name)||/signal$|%D$|trigger$/.test(name)?draft.signal_color:draft.color)} onChange={e=>setLine(name,'color',e.target.value)}/>{!histogram&&<select aria-label={`${name} width`} value={o.width??draft.width} onChange={e=>setLine(name,'width',Number(e.target.value))}>{[1,2,3,4].map(n=><option key={n}>{n}</option>)}</select>}{!histogram&&!dots&&<select aria-label={`${name} style`} value={o.style??(name==='Provisional leg'?2:draft.style)} onChange={e=>setLine(name,'style',Number(e.target.value))}>{['Solid','Dotted','Dashed','Large dashed','Sparse dotted'].map((v,i)=><option key={v} value={i}>{v}</option>)}</select>}<input aria-label={`${name} opacity`} type="number" min={0} max={1} step={.01} value={o.opacity??draft.opacity??1} onChange={e=>setLine(name,'opacity',Number(e.target.value))}/></div>;})}</fieldset>}
 {hasWidth&&<>{color('color',kind==='BB'?'Middle band color':'Line color')}<label>Line width<select aria-label="Line width" value={draft.width} onChange={e=>set('width',Number(e.target.value))}>{[1,2,3,4].map(n=><option key={n}>{n}</option>)}</select></label></>}{hasStroke&&<label>Line style<select aria-label="Line style" value={draft.style} onChange={e=>set('style',Number(e.target.value))}>{['Solid','Dotted','Dashed','Large dashed','Sparse dotted'].map((v,i)=><option key={v} value={i}>{v}</option>)}</select></label>}<label className="checkbox-field"><input aria-label="Indicator visible" type="checkbox" checked={draft.visible} onChange={e=>set('visible',e.target.checked)}/> Visible</label>
 </>;
 return <StudySettingsShell title={indicatorLabel(value)+' settings'} label="Indicator settings" closeLabel="Close indicator settings"
   value={draft.presentation} onPresentation={v=>set('presentation',v)} inputs={inputs} style={style}
   onReset={()=>setDraft(defaultIndicator(kind,value.id))} onDefault={()=>defaults.saveIndicator(draft)}
   validate={()=>validateIndicator(draft)} onApply={()=>{onSave(draft);onClose()}} onClose={onClose}
   hasValues={kind!=='VRVP'} parameters={parameterFreeLabel(draft)!==studyLegendName(draft)} scaleDefault={['ENVELOPE','SMA','EMA','VWMA','WMA','VWAP','BB','SUPERTREND'].includes(kind)}/>;
}
