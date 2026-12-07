import { studyLegendName, type LegendValue, type StudyReferenceLabels } from '../charts/StudyLegend';
import { volumeUnits, isVolume, type VolumeContext } from '../charts/volume';
import {X} from 'lucide-react';
import type {Candle,Pane} from '../types';
import {marketIdentity} from '../providers/label';
import {price,symbolLabel} from '../services/api';

const reading = new Intl.NumberFormat('en-IN',{maximumFractionDigits:8});

interface CandleInspection {
  pane:string; instrument:string; interval:string; zone:string; currency:string; precision:number;
  candle:Candle|null; previous:Candle|null; source:string; stale:boolean; hovered:boolean; replay:boolean;
  dividend:{date:string;amount:number}[];
}

export function ChartDataWindow({pane,current,values,volumeInfo,references,onClose}:{
  pane:Pane; current:CandleInspection; values:ReadonlyMap<string,LegendValue[]>; volumeInfo:VolumeContext;
  references:StudyReferenceLabels; onClose:()=>void;
}){
  const matches=current.pane===pane.id && current.interval===pane.timeframe &&
    current.instrument===(pane.canonical_id||pane.instrument_id||pane.symbol);
  const candle=matches?current.candle:null;
  const precision=current?.precision??pane.precision??2;
  const format=(value:number|null|undefined)=>value!=null&&Number.isFinite(value)?price(value,precision):'—';
  const previous=current?.previous?.close;
  const change=candle&&previous!=null?candle.close-previous:null;
  return <aside className="chart-data-window" aria-label="Data Window" data-pane={pane.id} data-instrument={current.instrument} data-interval={current.interval} data-testid="chart-data-window" data-candle-time={candle?.time}
    onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();onClose();}}}>
    <header><h2>Data Window</h2><button aria-label="Close Data Window" onClick={onClose}><X size={16}/></button></header>
    <div className="data-window-body">
      <strong>{pane.kind==='index'?pane.name:symbolLabel(pane.symbol)}</strong>
      <p className="data-window-source">{[marketIdentity(pane),pane.timeframe,current?.source,current?.currency].filter(Boolean).join(' · ')}</p>
      {candle&&current ? <>
        <p className="data-window-time">{new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:
          /[dwMY]$/.test(current.interval)?undefined:'short',timeZone:current.zone}).format(candle.time*1000)} · {current.zone}</p>
        <p className="data-window-source">{current.hovered?'Crosshair bar':'Latest displayed bar'}{current.replay?' · Replay':''}{current.stale?' · Stale history':''}{candle.partial?' · Partial':''}</p>
        {['heikin-ashi','line-break','renko','kagi','point-and-figure','range-bars'].includes(pane.chart_type)&&
          <p className="data-window-source">Source candle OHLCV · {pane.chart_type} chart</p>}
        <dl>{(['open','high','low','close'] as const).map(key=><div key={key}><dt>{key}</dt><dd data-testid={'inspect-'+key}>{format(candle[key])}</dd></div>)}
          <div><dt>Bar change</dt><dd>{format(change)}{change!==null&&previous!==undefined&&previous!==0?' ('+(change/Math.abs(previous)*100).toFixed(2)+'%)':''}</dd></div>
          <div><dt>Volume <small>{volumeInfo.volume_unit}</small></dt><dd>{candle.volume==null||!Number.isFinite(candle.volume)?'—':reading.format(candle.volume)}</dd></div>
        </dl>
        {[...pane.indicators,...(pane.local_studies??[])].map(study=>{
          const builtin='kind' in study;
          const label=builtin?studyLegendName(study):study.name;
          const outputs=values.get(study.id);
          const reference=references.get(study.id);
          const unit=builtin&&isVolume(study.kind)?volumeUnits(study,volumeInfo):'';
          const reason=builtin&&study.kind==='VRVP'?'Visible-range profile · no per-candle value'
            :pane.indicators_hidden?'Study plots hidden globally':!study.visible?'Study hidden':'No output available for this bar';
          return <section key={study.id} data-inspected-study={study.id}>
            <h3>{label}</h3>
            {reference&&<small title={reference.title}>{reference.brief}</small>}
            {outputs?.length?<dl>{outputs.map((output,i)=><div key={i}><dt>{output.name}{unit&&' · '+unit}</dt>
              <dd data-output={output.name} data-value={output.value??undefined} style={{color:output.color}}>
                {output.value===null?'Unavailable':reading.format(output.value)}
              </dd></div>)}</dl>:<p className="data-window-source">{reason}</p>}
          </section>;
        })}
        {current.dividend.length>0&&<ul className="data-window-events" aria-label="Provider dividends">{current.dividend.map(item=><li key={item.date}>Dividend · {item.date} · {format(item.amount)} {current.currency}</li>)}</ul>}
      </>:<p role="status">{current.hovered?'No source candle at this crosshair position.':'No candle data available.'}</p>}
    </div>
  </aside>;
}
