import type {Presentable} from './studyPresentation';
import {rolling,smooth,rsi} from './math';
export {rolling,smooth,sma,ema,rsi} from './math';
import {isCustom,customNames,customDefaults,customStudies,customStyleOutputs,validateCustom,type CustomContext} from './custom';
import {isVolume,volumeNames,volumeDefaults,volumeCalculate,volumeStudies,b4VolumeWarning,volumeWarning,volumeGood,type VolumeContext} from './volume';
import {isMomentum,momentumNames,e2Defaults,e2Levels,momentumCalculate,momentumStudies} from './momentum';
import {isTrend,trendNames,trendCalculate,type TrendField} from './trend';
import {marketDay} from '../services/marketTime';
import type {Candle,EnvelopeSettings,IndicatorConfig,IndicatorKind,PriceSource,Timeframe} from '../types';
type N=number|null;
export interface Study extends Presentable {fixedBand?:{color:string;opacity:number};step?:boolean;profile?:{rows:Candle[];config:IndicatorConfig;volumeContext:CustomContext};units?:string;id:string;name:string;pane:string;histogram:boolean;color:string;down_color?:string;width:1|2|3|4;style:0|1|2|3|4;points:{time:number;value:N;color?:string}[];scripted?:boolean;scriptedFills?:{peer:{time:number;value:N}[];colors:(string|null)[]}[];levels:number[];opacity?:number;linear_scale?:boolean;vector?:boolean;offset?:number;dots?:boolean;mutable?:boolean;provisional?:boolean;known_at?:number[];cloud?:{peer:{time:number;value:N}[];up:string;down:string;opacity:number}}
const {BOP:balanceOfPowerName,BBP:percentBName,...e2CatalogNames}=momentumNames;
const {EFI:elderForceName,NETVOL:netVolumeName,...originalVolumeNames}=volumeNames;
export const indicatorCatalog:{kind:IndicatorKind;name:string;category:string}[]=[...['SMA','EMA','WMA','VWMA'].map(kind=>({kind:kind as IndicatorKind,name:kind,category:'Moving averages'})),{kind:'RSI',name:'RSI',category:'Momentum'},{kind:'MACD',name:'MACD',category:'Momentum'},{kind:'STOCHRSI',name:'Stochastic RSI',category:'Momentum'},{kind:'BB',name:'Bollinger Bands',category:'Volatility'},{kind:'ATR',name:'ATR',category:'Volatility'},{kind:'SUPERTREND',name:'Supertrend',category:'Volatility'},{kind:'VWAP',name:'VWAP',category:'Volume'},...Object.entries(trendNames).map(([kind,name])=>({kind:kind as IndicatorKind,name:`${name} (${kind})`,category:kind==='CMO'?'Momentum':'Trend'})),...Object.entries(e2CatalogNames).map(([kind,name],i)=>({kind:kind as IndicatorKind,name:`${name} (${kind})`,category:i<13?'Momentum':'Volatility'})),...Object.entries(originalVolumeNames).map(([kind,name])=>({kind:kind as IndicatorKind,name:`${name} (${kind})`,category:'Volume & Liquidity'})),...Object.entries(customNames).map(([kind,name])=>({kind:kind as IndicatorKind,name,category:['PIVOT','SWING_PIVOT','CPR','CPR_MTF','ORB','PREV_OHLC'].includes(kind)?'Pivots & Sessions':kind==='VRVP'?'Volume & Liquidity':'Advanced studies'})),{kind:'ENVELOPE',name:'Envelope',category:'Volatility'},{kind:'BOP',name:balanceOfPowerName,category:'Momentum'},{kind:'BBP',name:percentBName,category:'Volatility'},{kind:'EFI',name:elderForceName,category:'Volume & Liquidity'},{kind:'NETVOL',name:netVolumeName,category:'Volume & Liquidity'}];
export const envelopeOutputs = ['Envelope Upper','Envelope Basis','Envelope Lower'] as const;
export function envelopeSettings(value?: Partial<EnvelopeSettings>): EnvelopeSettings {
  return {percentage:10,basis:'sma',fill_visible:true,fill_color:'#6d83c9',...value};
}
export const standardVwapBands = () => [1,2,3].map(multiplier => ({enabled:false, multiplier}));
export function defaultIndicator(kind:IndicatorKind,id:string=crypto.randomUUID()):IndicatorConfig{const value:IndicatorConfig={id,kind,visible:true,source:kind==='VWAP'?'HLC3':'close',length:20,period:kind==='SUPERTREND'?10:14,fast:12,slow:26,signal:9,stoch_period:14,k:3,d:3,deviation:2,multiplier:3,overbought:kind==='STOCHRSI'?80:70,oversold:kind==='STOCHRSI'?20:30,color:kind==='RSI'?'#b49cff':'#f4bd61',signal_color:'#86aaf9',upper_color:'#6d83c9',lower_color:'#6d83c9',up_color:'#37c5a2',down_color:'#ee6a79',width:1,style:0,anchor:'session',tenkan:9,kijun:26,span_b:52,displacement:26,acceleration:.02,acceleration_step:.02,acceleration_max:.2,reversal:5,kama_fast:2,kama_slow:30,mcginley_factor:.6,centered:false,opacity:1,cloud_opacity:.16,line_options:{},reference_levels:null,roc_lengths:[10,15,20,30],kst_smoothing:[10,10,10,15],ultimate_periods:[7,14,28],stop_period:9,sample:false,hv_returns:'log',annualization:'per_bar',annual_days:252,session_minutes:390,annual_bars:252,volume_ma:'ema',volume_osc_mode:'percent',eom_divisor:100000000,volume_seed:1000,pivot_variant:'traditional',pivot_reference:'1d',swing_left:3,swing_right:3,orb_minutes:15,session_template:'auto',session_zone:'exchange',session_open:0,alpha_momentum:'mfi',benchmark:'',relative_mode:'percent',profile_bins:24,profile_value_area:70,profile_width:30,reference_source:'provider'};return {...value,...(kind==='ENVELOPE'?{envelope:envelopeSettings()}:{}),...(isMomentum(kind)?e2Defaults[kind]:{}),...(isVolume(kind)?volumeDefaults[kind]:{}),...(isCustom(kind)?customDefaults[kind]:{})};}
export function validateIndicator(c:IndicatorConfig){
 if(c.kind==='BBP'){
   const band=c.percent_band;
   if(!['close','open','high','low','HL2','HLC3','OHLC4'].includes(c.source))return 'Invalid %B price source.';
   if(band!==undefined && (!band || typeof band.visible!=='boolean' || !/^#[0-9a-f]{6}$/i.test(band.color) || !Number.isFinite(band.opacity) || band.opacity<0 || band.opacity>1))return 'Invalid %B background.';
 }
 if(c.kind==='ENVELOPE'){
   const settings=envelopeSettings(c.envelope);
   if(c.envelope===null || !Number.isFinite(settings.percentage) || settings.percentage<0 || settings.percentage>100) return 'Envelope percentage must be between 0 and 100.';
   if(!['sma','ema'].includes(settings.basis) || typeof settings.fill_visible!=='boolean' || !/^#[0-9a-f]{6}$/i.test(settings.fill_color)) return 'Invalid Envelope basis or fill settings.';
   if(!['close','open','high','low','HL2','HLC3','OHLC4'].includes(c.source)) return 'Invalid Envelope price source.';
 }
 if(c.vwap_bands != null && (!Array.isArray(c.vwap_bands) || c.vwap_bands.length !== 3 || c.vwap_bands.some(b=>!b || typeof b.enabled!=='boolean' || !Number.isFinite(b.multiplier) || b.multiplier<=0 || b.multiplier>20))) return 'VWAP band multipliers must be positive and at most 20.';
 if(isCustom(c.kind)){const error=validateCustom(c);if(error)return error;}

 if(isVolume(c.kind)){if(c.kind==='VO'&&c.fast>=c.slow)return 'Fast period must be less than slow period.';if(!['ema','sma'].includes(c.volume_ma??'ema')||!['percent','absolute'].includes(c.volume_osc_mode??'percent'))return 'Invalid volume average or output mode.';if([c.eom_divisor??100000000,c.volume_seed??1000].some(x=>!Number.isFinite(x)||x<=0||x>1e12))return 'Volume seed and EOM divisor must be positive finite values up to 1e12.';}

 if(isMomentum(c.kind)){
  for(const [key,size,fallback] of [['roc_lengths',4,[10,15,20,30]],['kst_smoothing',4,[10,10,10,15]],['ultimate_periods',3,[7,14,28]]] as const){const a=c[key]??fallback;if(!Array.isArray(a)||a.length!==size||a.some(v=>!Number.isInteger(v)||v<1||v>500))return `${key} requires ${size} integer periods from 1 to 500.`;}
  if(c.kind==='ULTOSC'){const a=c.ultimate_periods??[7,14,28];if(!(a[0]<a[1]&&a[1]<a[2]))return 'Ultimate periods must be strictly increasing.';}
  if(['PPO','AO','TSI','COPPOCK'].includes(c.kind)&&c.fast>=c.slow)return 'Fast period must be less than slow period.';
  if(['CCI','STDDEV','HV','CHOP'].includes(c.kind)&&c.length<2)return 'Length must be at least 2.';
  for(const [key,value,min,max,integer] of [['stop_period',c.stop_period??9,1,500,true],['annual_days',c.annual_days??252,1,366,true],['session_minutes',c.session_minutes??390,1,1440,true],['annual_bars',c.annual_bars??252,Number.MIN_VALUE,10000000,false]] as const)if(!Number.isFinite(value)||value<min||value>max||(integer&&!Number.isInteger(value)))return `${key} is outside its supported range.`;
  if(!['log','arithmetic'].includes(c.hv_returns??'log')||!['per_bar','sessions','crypto','custom'].includes(c.annualization??'per_bar'))return 'Invalid volatility return/annualization mode.';
 }

 for(const [key,fallback,min,max,integer] of [['tenkan',9,1,500,true],['kijun',26,1,500,true],['span_b',52,1,500,true],['displacement',26,0,500,true],['acceleration',.02,Number.MIN_VALUE,1,false],['acceleration_step',.02,Number.MIN_VALUE,1,false],['acceleration_max',.2,Number.MIN_VALUE,1,false],['reversal',5,Number.MIN_VALUE,100,false],['kama_fast',2,1,500,true],['kama_slow',30,2,500,true],['mcginley_factor',.6,Number.MIN_VALUE,2,false],['opacity',1,0,1,false],['cloud_opacity',.16,0,1,false]] as const){const x=c[key]??fallback;if(!Number.isFinite(x)||x<min||x>max||(integer&&!Number.isInteger(x)))return `${key} must be ${integer?'an integer':'a number'} from ${min} to ${max}.`;}
 if(c.kind==='KAMA'&&(c.kama_fast??2)>=(c.kama_slow??30))return 'KAMA fast length must be less than slow length.';
 if(c.kind==='SAR'&&(c.acceleration??.02)>(c.acceleration_max??.2))return 'SAR initial acceleration exceeds maximum.';
 if(['HMA','LINREG','LSMA','DPO'].includes(c.kind)&&c.length<2)return 'Length must be at least 2.';
 if(c.reference_levels&&(c.reference_levels.length>6||c.reference_levels.some(v=>!Number.isFinite(v)||Math.abs(v)>1e12)))return 'Use up to six finite reference levels.';
 if(Object.entries(c.line_options??{}).some(([name,o])=>!name||name.length>40||(o.color&&!/^#[0-9a-f]{6}$/i.test(o.color))||(o.opacity!=null&&(!Number.isFinite(o.opacity)||o.opacity<0||o.opacity>1))||(o.width!=null&&![1,2,3,4].includes(o.width))||(o.style!=null&&![0,1,2,3,4].includes(o.style))))return 'Invalid individual line style.';
 const integers=['length','period','fast','slow','signal','stoch_period','k','d'] as const;
 for(const key of integers){const min=['period','slow','stoch_period'].includes(key)?2:1;const max=['k','d'].includes(key)?50:500;if(!Number.isInteger(c[key])||c[key]<min||c[key]>max)return `${key} must be an integer from ${min} to ${max}.`;}
 if(c.kind==='MACD'&&c.fast>=c.slow)return 'MACD fast period must be less than slow period.';
 if(!Number.isFinite(c.multiplier)||c.multiplier<=0||c.multiplier>20||!Number.isFinite(c.deviation)||c.deviation<=0||c.deviation>10)return 'Choose a positive multiplier (up to 20) and deviation (up to 10).';
 if(!Number.isFinite(c.oversold)||!Number.isFinite(c.overbought)||c.oversold<0||c.overbought>100||c.oversold>=c.overbought)return 'Levels must satisfy 0 ≤ oversold < overbought ≤ 100.';
 if(!['color','signal_color','upper_color','lower_color','up_color','down_color'].every(key=>/^#[0-9a-f]{6}$/i.test(String(c[key as keyof IndicatorConfig]))))return 'Choose valid six-digit hex colors.';
 return '';
}
const macdHistogram = {name:'Histogram',histogram:true} as const;
function source(rows:Candle[],key:PriceSource){return rows.map(r=>key==='HL2'?(r.high+r.low)/2:key==='HLC3'?(r.high+r.low+r.close)/3:key==='OHLC4'?(r.open+r.high+r.low+r.close)/4:r[key]);}
function atr(rows:Candle[],p:number){return smooth(rows.map((r,i)=>i?Math.max(r.high-r.low,Math.abs(r.high-rows[i-1].close),Math.abs(r.low-rows[i-1].close)):r.high-r.low),p,true);}
function anchorKey(time:number,anchor:IndicatorConfig['anchor'],zone:string){const d=new Date(marketDay(time,zone)+'T00:00:00Z');if(anchor==='week')d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7));if(anchor==='month')d.setUTCDate(1);return d.toISOString().slice(0,10);}
export function calculateIndicators(rows:Candle[],configs:IndicatorConfig[],interval:Timeframe='1d',timezone='Asia/Kolkata',volumeContext:VolumeContext={},referenceContext:CustomContext={}):{series:Study[];warnings:string[]}{
 const series:Study[]=[],warnings:string[]=configs.some(c=>c.visible&&isCustom(c.kind))?[...(referenceContext.warnings??[])]:[];
 if(rows.some((r,i)=>!Number.isFinite(r.time)||(i>0&&r.time<=rows[i-1].time)))return {series,warnings:['Invalid candle timestamps: require finite, unique, chronological UTC times.']};
 for(const cfg of configs){if(!cfg.visible)continue;const validation=validateIndicator(cfg);if(validation){warnings.push(`${cfg.id}: ${validation}`);continue;}
 if(isCustom(cfg.kind)){const output=customStudies(rows,cfg,interval,{...referenceContext,...volumeContext});series.push(...output.series);warnings.push(...output.warnings.map(w=>cfg.id+': '+w));continue;}
 if(isVolume(cfg.kind)){
   const output=volumeCalculate(rows,cfg,volumeContext);
   const result=volumeStudies(rows,cfg,output.values,volumeContext);
   series.push(...result);
   if(cfg.kind==='EFI'||cfg.kind==='NETVOL'){
     const notice=b4VolumeWarning(cfg.kind,output.state);
     if(notice)warnings.push(notice);
   }else if(rows.some(r=>!volumeGood(r,volumeContext))||!result.some(s=>s.points.some(p=>p.value!==null))){
     warnings.push(volumeWarning(rows,cfg,volumeContext));
   }
   continue;
 }
 if(isMomentum(cfg.kind)){const result=momentumStudies(rows,cfg,momentumCalculate(rows,cfg,interval).fields);series.push(...result);if(!result.some(s=>s.points.some(p=>p.value!==null)))warnings.push(`${cfg.id}: Insufficient candles or undefined values for these parameters.`);continue;}
 if(isTrend(cfg.kind)){const result=trendStudies(rows,cfg,trendCalculate(rows,cfg).fields);series.push(...result);if(!result.some(s=>s.points.some(p=>p.value!==null)))warnings.push(`${cfg.id}: Insufficient candles or undefined values for these parameters.`);continue;}
 const kind=cfg.kind,id=cfg.id,values=source(rows,cfg.source),length=cfg.length,period=cfg.period;const pane=['RSI','MACD','STOCHRSI','ATR'].includes(kind)?id:'main';
 const add=(name:string,arr:N[],color=cfg.color,histogram=false,levels:number[]=[])=>series.push({id,name,pane,histogram,color,width:cfg.width,style:cfg.style,points:rows.map((r,i)=>({time:r.time,value:arr[i]})),levels});
 if(['SMA','EMA','WMA'].includes(kind))add(`${kind} ${length}`,kind==='EMA'?smooth(values,length):rolling(values,length,kind==='WMA'));
 else if(kind==='VWMA'){const vols=rows.map(r=>r.volume),num=rolling(vols.map((v,i)=>v===null?null:v*values[i]),length),den=rolling(vols,length);add(`VWMA ${length}`,num.map((a,i)=>a!==null&&den[i]!==null&&den[i]!>0?a/den[i]!:null));if(vols.some(v=>v===null))warnings.push(`${id}: VWMA omitted where complete valid volume windows are unavailable.`);}
 else if(kind==='RSI')add(`RSI ${period}`,rsi(values,period),cfg.color,false,[cfg.oversold,cfg.overbought]);
 else if(kind==='MACD'){const fast=smooth(values,cfg.fast),slow=smooth(values,cfg.slow),macd=fast.map((a,i)=>a!==null&&slow[i]!==null?a-slow[i]!:null),signal=smooth(macd,cfg.signal),hist=macd.map((a,i)=>a!==null&&signal[i]!==null?a-signal[i]!:null);add('MACD',macd);add('Signal',signal,cfg.signal_color);add(macdHistogram.name,hist,cfg.up_color,macdHistogram.histogram,[0]);series.at(-1)!.down_color=cfg.down_color;}
 else if(kind==='STOCHRSI'){const rs=rsi(values,period),raw=rs.map((x,i)=>{const window=rs.slice(Math.max(0,i-cfg.stoch_period+1),i+1);if(window.length<cfg.stoch_period||window.some(v=>v===null))return null;const lo=Math.min(...window as number[]),hi=Math.max(...window as number[]);return hi===lo?0:100*(x!-lo)/(hi-lo);});const k=rolling(raw,cfg.k);add('Stoch RSI K',k,cfg.color,false,[cfg.oversold,cfg.overbought]);add('Stoch RSI D',rolling(k,cfg.d),cfg.signal_color);}
 else if(kind==='ENVELOPE'){
   const settings=envelopeSettings(cfg.envelope);
   const basis=settings.basis==='ema'?smooth(values,length):rolling(values,length);
   const fraction=settings.percentage/100;
   const band=(factor:number)=>basis.map(v=>v===null?null:v*factor);
   const [upper,middle,lower]=envelopeOutputs;
   add(upper,band(1+fraction),cfg.upper_color);
   const upperSeries=series[series.length-1];
   add(middle,basis);
   add(lower,band(1-fraction),cfg.lower_color);
   if(settings.fill_visible && cfg.line_options?.[upper]?.visible!==false && cfg.line_options?.[lower]?.visible!==false){
     upperSeries.cloud={peer:series[series.length-1].points,up:settings.fill_color,down:settings.fill_color,opacity:cfg.cloud_opacity??.16};
   }
 }
 else if(kind==='BB'){const middle=rolling(values,length),square=rolling(values.map(x=>x*x),length),dev=middle.map((m,i)=>m===null?null:Math.sqrt(Math.max(0,square[i]!-m*m))*cfg.deviation);add('BB upper',middle.map((m,i)=>m===null?null:m+dev[i]!),cfg.upper_color);add('BB middle',middle);add('BB lower',middle.map((m,i)=>m===null?null:m-dev[i]!),cfg.lower_color);}
 else if(kind==='ATR')add(`ATR ${period}`,atr(rows,period));
 else if(kind==='SUPERTREND'){const ranges=atr(rows,period),up:N[]=[],down:N[]=[];let upper:N=null,lower:N=null,bull=false;rows.forEach((r,i)=>{const a=ranges[i];if(a===null){up.push(null);down.push(null);return;}const mid=(r.high+r.low)/2,u=mid+cfg.multiplier*a,l=mid-cfg.multiplier*a;if(upper===null){upper=u;lower=l;bull=false;}else{const previous=rows[i-1].close;upper=u<upper||previous>upper?u:upper;lower=l>lower!||previous<lower!?l:lower;bull=bull?r.close>=lower!:r.close>upper;}const last=bull?lower:upper;up.push(bull?last:null);down.push(bull?null:last);});add('Supertrend up',up,cfg.up_color);add('Supertrend down',down,cfg.down_color);}
 else if(kind==='VWAP'){
   const bands=(cfg.vwap_bands??[]).map((band,i)=>({...band,number:i+1})).filter(b=>b.enabled);
   const unsupported=cfg.anchor==='session'&&/[dwMY]$/.test(interval);
   if(unsupported) warnings.push(`${id}: Session VWAP needs intraday bars; use week/month anchoring for daily bars.`);
   const deviations:N[]=[];
   let total=0,vol=0,origin=0,mean=0,m2=0,lastkey='',broken=false;
   const centers=rows.map((r,i)=>{
     if(unsupported) return null;
     const key=cfg.anchor==='session'&&r.session?r.session:anchorKey(r.time,cfg.anchor,/[dwMY]$/.test(interval)?'UTC':timezone);
     if(key!==lastkey){total=vol=origin=mean=m2=0;broken=false;lastkey=key;}
     if(r.volume===null) broken=true;
     else if(!broken){
       if(bands.length && r.volume>0){
         if(vol===0) origin=values[i];
         const relative=values[i]-origin, delta=relative-mean;
         mean+=delta*(r.volume/(vol+r.volume));
         m2+=r.volume*delta*(relative-mean);
       }
       total+=values[i]*r.volume;
       vol+=r.volume;
     }
     if(bands.length) deviations.push(!broken&&vol>0?Math.sqrt(Math.max(0,m2/vol)):null);
     return !broken&&vol>0?total/vol:null;
   });
   add('VWAP',centers);
   for(const band of bands){
     for(const [side,sign] of [['Upper',1],['Lower',-1]] as const){
       const name=`VWAP ${side} ${band.number}`;
       add(name,centers.map((v,i)=>v===null?null:v+sign*band.multiplier*deviations[i]!),sign===1?cfg.upper_color:cfg.lower_color);
     }
   }
   if(unsupported) continue;
   if(rows.some(r=>r.volume===null)) warnings.push(`${id}: VWAP unavailable after missing volume until the next anchor.`);
 }
 if(!series.filter(s=>s.id===id).some(s=>s.points.some(p=>p.value!==null)))warnings.push(`${id}: Insufficient candles or volume for these parameters.`);
 }
 return {series,warnings};
}
export function indicatorLabel(c:IndicatorConfig){if(c.kind==='NETVOL')return volumeNames.NETVOL;if(c.kind==='EFI')return `${volumeNames.EFI} ${c.length}`;if(c.kind==='BBP')return `${momentumNames.BBP} ${c.length} × ${c.deviation}`;if(c.kind==='BOP')return momentumNames.BOP;if(c.kind==='ENVELOPE'){const e=envelopeSettings(c.envelope);return `Envelope ${c.length} ${e.percentage}% ${e.basis.toUpperCase()}`;}if(isCustom(c.kind))return `${customNames[c.kind]}${c.kind==='PIVOT'?' · '+(c.pivot_variant??'traditional'):''}${['PIVOT','CPR'].includes(c.kind)?' · previous '+(c.pivot_reference??'1d'):''}`;if(isVolume(c.kind))return `${volumeNames[c.kind]}${['CMF','MFI','EOM','TMF','VROC'].includes(c.kind)?' '+c.length:c.kind==='VO'?` ${c.fast}/${c.slow} · ${c.volume_ma??'ema'} · ${c.volume_osc_mode??'percent'}`:['NVI','PVI'].includes(c.kind)?` · seed ${c.volume_seed??1000}`:' · loaded-history cumulative'}`;if(isMomentum(c.kind)){const parameters=c.kind==='STOCH'?`${c.stoch_period}/${c.k}/${c.d}`:c.kind==='ULTOSC'?(c.ultimate_periods??[7,14,28]).join('/'):c.kind==='KST'?`${(c.roc_lengths??[10,15,20,30]).join('/')} · smooth ${(c.kst_smoothing??[10,10,10,15]).join('/')} · signal ${c.signal}`:c.kind==='AO'?`${c.fast}/${c.slow}`:['PPO','TSI'].includes(c.kind)?`${c.fast}/${c.slow}/${c.signal}`:c.kind==='COPPOCK'?`${c.fast}/${c.slow} · WMA ${c.length}`:c.kind==='CKS'?`${c.length} · ATR ${c.period} × ${c.multiplier} · stop ${c.stop_period??9}`:c.kind==='KC'?`${c.length} · ATR ${c.period} × ${c.multiplier}`:['MASS','CHAIKIN_VOL'].includes(c.kind)?`${c.length}/${c.period}`:String(c.length);return `${momentumNames[c.kind]} ${parameters}${c.kind==='HV'?` · ${c.hv_returns??'log'} · ${c.annualization??'per_bar'}`:''}`;}if(c.kind==='ICHIMOKU')return `Ichimoku ${c.tenkan??9}/${c.kijun??26}/${c.span_b??52} · ±${c.displacement??26} bars`;if(c.kind==='ZIGZAG')return `Zig Zag ${c.reversal??5}% · dashed provisional`;if(c.kind==='LINREG')return `Regression ${c.length} · current trailing fit`;if(c.kind==='SAR')return `SAR ${c.acceleration??.02}/${c.acceleration_step??.02}/${c.acceleration_max??.2}`;return `${c.kind} ${['SMA','EMA','WMA','VWMA','BB','HMA','LINREG','LSMA','DPO','KAMA','MCGINLEY','SMMA','TEMA','DEMA'].includes(c.kind)?c.length:c.kind==='MACD'?`${c.fast}/${c.slow}/${c.signal}`:c.kind==='VWAP'?c.anchor:c.period}`;}

export function trendStudies(rows:Candle[],c:IndicatorConfig,fields:TrendField[]):Study[]{
 const colors:Record<string,string>={'Tenkan':c.color,'Kijun':c.signal_color,'Senkou A':c.up_color,'Senkou B':c.down_color,'Chikou':c.upper_color,'+DI':c.up_color,'-DI':c.down_color,'ADX':c.color,'Aroon up':c.up_color,'Aroon down':c.down_color,'Aroon oscillator':c.color,'+VI':c.up_color,'-VI':c.down_color};
 const levels:Record<string,number[]>={ADX:[20,25],AROON:[0,50,100],CMO:[-50,0,50],DPO:[0],VORTEX:[1]};
 const result:Study[]=[];
 for(const f of fields){const o=c.line_options?.[f.name]??{};if(o.visible===false)continue;result.push({id:c.id,name:f.name,pane:['ADX','AROON','CMO','DPO','VORTEX'].includes(c.kind)?c.id:'main',histogram:false,linear_scale:['ADX','AROON','CMO','DPO','VORTEX'].includes(c.kind),vector:!['ADX','AROON','CMO','DPO','VORTEX'].includes(c.kind),color:o.color??colors[f.name]??c.color,width:o.width??c.width,style:o.style??(f.provisional?2:c.style),opacity:o.opacity??c.opacity??1,points:rows.map((r,i)=>({time:r.time,value:f.values[i]})),levels:result.length?[]:c.reference_levels??levels[c.kind]??[],offset:f.offset,dots:f.dots,mutable:f.mutable,provisional:f.provisional,known_at:f.known_at});}
 const a=result.find(s=>s.name==='Senkou A'),b=result.find(s=>s.name==='Senkou B');if(a&&b)a.cloud={peer:b.points,up:c.up_color,down:c.down_color,opacity:c.cloud_opacity??.16};
 return result;
}
const outputProbe = Array.from({length:2}, (_,i) => ({time:i+1,open:1,high:2,low:0,close:1,volume:1}));
const lineOutputs = (names:string[]) => names.map(name => ({name,histogram:false}));

export function studyStyleOutputs(c:IndicatorConfig): Pick<Study,'name'|'histogram'|'dots'>[] {
 if(isMomentum(c.kind)) return momentumCalculate(outputProbe,c).fields;
 if(c.kind==='ENVELOPE') return lineOutputs([...envelopeOutputs]);
 if(c.kind==='NETVOL')return [{name:c.kind,histogram:true}];
 if(c.kind==='MACD') return [...lineOutputs(['MACD','Signal']),macdHistogram];
 if(c.kind==='VRVP') return lineOutputs(['POC','VAH','VAL']);
 if(isCustom(c.kind)) return customStyleOutputs(c).map(output=>({...output,histogram:false}));
 if(isTrend(c.kind)) return trendCalculate(outputProbe,c).fields.map(({name,dots})=>({name,dots,histogram:false}));
 if(c.kind==='VWAP') return lineOutputs(['VWAP',...(c.vwap_bands??[]).flatMap((b,i)=>b.enabled?[`VWAP Upper ${i+1}`,`VWAP Lower ${i+1}`]:[])]);
 const fixed:Partial<Record<IndicatorKind,string[]>>={BB:['BB upper','BB middle','BB lower'],STOCHRSI:['Stoch RSI K','Stoch RSI D'],SUPERTREND:['Supertrend up','Supertrend down']};
 return lineOutputs(fixed[c.kind]??[c.kind]);
}

export function studyLineNames(c:IndicatorConfig){return studyStyleOutputs(c).map(output=>output.name);}
