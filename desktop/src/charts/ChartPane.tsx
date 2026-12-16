import {visibleOnInterval} from './studyPresentation';
import {frames} from './TimeframeSelector';
import {hasChartPopup, isEditingText} from './keyboardTarget';
import {VolumeSettingsDialog} from '../components/VolumeSettingsDialog';
import {VOLUME_OVERLAY_MARGINS,VOLUME_SCALE_ID,volumeColors,volumeInstance,volumeInstancePatch,volumePoint,volumeSettings,volumeValue} from './volumeIndicator';
import {recipeSeries, type AppliedStudy} from '../studies/recipes';
import {RecipeSettingsDialog} from '../studies/RecipeSettingsDialog';
import {pineSeries,type PineScript} from '../studies/pineScripts';
import {chartDividends} from './dividends';
import {ChartDataWindow} from '../components/ChartDataWindow';
import {InspectionDock, type InspectionTab} from '../components/InspectionDock';
import {ObjectTree} from '../components/ObjectTree';
import {applyChartSnapshot} from './chartSnapshot';
import {nextHistoryOrder} from '../streams/snapshotRevisions';
import {onlyTailChanged} from '../streams/candleRevisions';
import {defaultRangeSize, projectRangeBars} from './rangeBarsProjection';
import {defaultBoxSize, defaultReversalBoxes, projectPointAndFigure} from './pointAndFigureProjection';
import {defaultKagiReversal, projectKagi} from './kagiProjection';
import {defaultRenkoSize, projectRenko} from './renkoProjection';
import {chartPoint,chartPoints,createMainSeries,styleColors} from './chartStyles';
import {chartFailure,failureTitle,type ChartFailure}from '../services/errors';
import {marketIdentity} from '../providers/label';
import {StudyPaneControls,useStudyWorkspace} from './StudyWorkspace';
import {referenceFreshness} from './custom';
import {useReferences} from './useReferences';
import {isVolume,volumeContext} from './volume';
import {legacyCrypto,legacyMessage} from '../providers/legacy';
import {LiveIndicators} from '../streams/indicators';
import {useStreamStatus,useStreamFeed,mergeLive,streamView,type StreamFeed} from '../streams/client';
import {useRefreshTask} from '../refresh/hooks';
import {updatedView} from '../refresh/scheduler';
import { memo,useCallback,useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createChart, createSeriesMarkers, HistogramSeries, createTextWatermark, ColorType, CrosshairMode, TickMarkType, PriceScaleMode, type IChartApi, type IPriceScaleApi, type ISeriesApi, type SeriesType, type UTCTimestamp, type Time } from 'lightweight-charts';
import { getCandleColors, LIGHT_THEME, DARK_THEME } from './appearance';
import { BellPlus, CandlestickChart, RefreshCw, X, Upload } from 'lucide-react';
import type { Candle, Pane, Indicator, Timeframe, HistoryResult, ChartQuote } from '../types';
import {marketDay,marketMidnight} from '../services/marketTime';
import { acquireHistory, subscribeHistory, price, symbolLabel } from '../services/api';
import { ChartToolbar } from './ChartToolbar';
import { createPortal } from 'react-dom';
import { PriceScaleControls } from './PriceScaleControls';
import { ChartTimeZone } from './ChartTimeZone';
import { ChartClock } from './ChartClock';
import { CandleCountdown } from './CandleCountdown';
import { countdownBounds } from './candleTiming';
import { StudyLegend, studyLegendValues } from './StudyLegend';
import { ChartSettings } from '../components/ChartSettings';
import { IndicatorSettingsDialog } from '../components/IndicatorSettingsDialog';
import type { DrawingTool } from '../components/DrawingToolbar';
import {DrawingsPrimitive} from './Drawings';
import {drawingStorageKey} from '../drawings/storage';
import {useDrawings} from './useDrawings';
import {ReplayControls,replayPrefix} from './ReplayControls';
import { renderIndicatorPanes,updateIndicatorPanes,detachIndicatorPrimitives } from './IndicatorPane';
const rangeDays:Record<string,number>={'1D':1,'5D':5,'1M':30,'3M':90,'6M':180,'1Y':365,'5Y':1825};
function date(time:Time){return new Date(typeof time==='number'?time*1000:typeof time==='string'?time:`${time.year}-${String(time.month).padStart(2,'0')}-${String(time.day).padStart(2,'0')}T00:00:00Z`);}
function tickLabel(time:Time,type:TickMarkType,zone:string){return new Intl.DateTimeFormat('en-IN',{timeZone:zone,...(type===TickMarkType.Year?{year:'numeric'}:type===TickMarkType.Month?{month:'short'}:type===TickMarkType.DayOfMonth?{day:'2-digit',month:'short'}:{hour:'2-digit',minute:'2-digit',hour12:false})} as Intl.DateTimeFormatOptions).format(date(time));}

export function setPriceScaleRange(scale:IPriceScaleApi,from:number,to:number){
  if(!Number.isFinite(from)||!Number.isFinite(to)||from>=to)return;
  if(scale.options().mode===PriceScaleMode.Logarithmic){
    if(from<=0)return;
    const defLog={logicalOffset:4,coordOffset:0.0001};
    const diff=Math.abs(to-from);
    const formula=(diff>=1||diff<1e-15)?defLog:{
      logicalOffset:defLog.logicalOffset+Math.ceil(Math.abs(Math.log10(diff))),
      coordOffset:1/Math.pow(10,defLog.logicalOffset+Math.ceil(Math.abs(Math.log10(diff))))
    };
    const toLogVal=(p:number)=>{
      const m=Math.abs(p);
      if(m<1e-15)return 0;
      const r=Math.log10(m+formula.coordOffset)+formula.logicalOffset;
      return p<0?-r:r;
    };
    const lFrom=toLogVal(from);
    const lTo=toLogVal(to);
    if(Number.isFinite(lFrom)&&Number.isFinite(lTo)&&lFrom<lTo){
      scale.setVisibleRange({from:lFrom,to:lTo});
    }
  }else{
    scale.setVisibleRange({from,to});
  }
}

function streamLabel(state:string){
  return ({live:'Live',stale:'Live data stale',reconnecting:'Reconnecting',offline:'Offline',disconnected:'Disconnected',
    connecting:'Connecting',pending:'Waiting for live data',disabled:'Live data unavailable',unavailable:'Live data unavailable'} as Record<string,string>)[state]??'Live data unavailable';
}

export const ChartPane=memo(function ChartPane({dock,panel,onPanel,onClosePanel,singleChart,sharedFooter,refreshPaused=false,refreshSeconds=300,refreshVisible=true,hidden=false,pane,pineScripts,onScriptEdit,theme,active,expanded,onActive,onChange,onSearch,onMigration,onExpand,onData,onVolume,tool,onTool,magnet,syncTime,syncCrosshair,onAlert}:{dock:HTMLDivElement|null;panel:InspectionTab|null;onPanel:(tab:InspectionTab)=>void;onClosePanel:()=>void;singleChart:boolean;sharedFooter:HTMLDivElement|null;refreshPaused?:boolean;refreshSeconds?:number;refreshVisible?:boolean;hidden?:boolean;pane:Pane;pineScripts?:readonly PineScript[];onScriptEdit?:(id:string)=>void;theme:'dark'|'light';active:boolean;expanded:boolean;onActive:()=>void;onChange:(value:Partial<Pane>)=>void;onSearch:()=>void;onMigration:(choose:boolean)=>void;onExpand:()=>void;onData:(symbol:string,row:ChartQuote)=>void;onVolume:(id:string,key:string,available:boolean)=>void;tool:DrawingTool;onTool?:(tool:DrawingTool)=>void;magnet:boolean;syncTime:boolean;syncCrosshair:boolean;onAlert:(price?:number)=>void}){
  const instrumentZone=pane.timezone||'Asia/Kolkata';
  const precision=pane.precision??2;
  const instrumentKey=pane.canonical_id||pane.instrument_id||pane.symbol;
  const layoutResizing=useRef(false),previousHidden=useRef(false),layoutSnapshot=useRef<{range:{from:number;to:number}|null;price:{from:number;to:number}|null}|null>(null);
  const viewport=useRef<HTMLDivElement>(null);const container=useRef<HTMLDivElement>(null);const chart=useRef<IChartApi|null>(null);
  const [chartEpoch,setChartEpoch]=useState(0),[studyEpoch,setStudyEpoch]=useState(0);const [data,setData]=useState<HistoryResult|null>(null);const [crosshairTime,setCrosshairTime]=useState<number|null>(null);
  const chartZone=data?.timezone||instrumentZone;
  const daily=/[dwMY]$/.test(pane.timeframe);
  const preferredZone=useMemo(()=>{
    const value=pane.display_timezone;
    if(!value)return chartZone;
    try{new Intl.DateTimeFormat('en-IN',{timeZone:value});return value;}
    catch{return chartZone;}
  },[pane.display_timezone,chartZone]);
  const displayZone=daily?'UTC':preferredZone;
  const calendarZone=daily?'UTC':chartZone;
  const chartDisplayZone=useRef(displayZone);
  const timeFormatOptions=useMemo<Intl.DateTimeFormatOptions>(()=>({timeZone:displayZone,dateStyle:'medium',...(!daily?{timeStyle:'short'}:{})}),[displayZone,daily]);
  const timeFormatter=useMemo(()=>new Intl.DateTimeFormat('en-IN',timeFormatOptions),[timeFormatOptions]);
  const actualPrecision=data?.precision??precision;
  const pricePrecision=useRef(actualPrecision);pricePrecision.current=actualPrecision;
  const formatActualPrice=(n:number)=>price(n,actualPrecision);
  const [refreshing,setRefreshing]=useState(false),[refreshError,setRefreshError]=useState('');
  const refreshLease=useRef<{release:()=>void}|null>(null),refreshGeneration=useRef(0),renderedLength=useRef(0);
  const [failure,setFailure]=useState<ChartFailure|null>(null),[waiting,setWaiting]=useState(false),[retryUntil,setRetryUntil]=useState(0),[retryClock,setRetryClock]=useState(Date.now());const loadBusy=useRef(false);
  useEffect(()=>{if(!failure?.retry_after){setRetryUntil(0);return;}setRetryUntil(Date.now()+failure.retry_after*1000);const timer=setInterval(()=>setRetryClock(Date.now()),1000);return()=>clearInterval(timer);},[failure]);
  const [loading,setLoading]=useState(true);const [error,setError]=useState('');const [refresh,setRefresh]=useState(0);const force=useRef(false);
  const [editVolume,setEditVolume]=useState(false);
  const [appearanceOpen,setAppearanceOpen]=useState(false),[editIndicator,setEditIndicator]=useState<Indicator|null>(null),[dataOpen,setDataOpen]=useState(false),[timeZoneOpen,setTimeZoneOpen]=useState(false);
  const priceAlertButton=useRef<HTMLButtonElement>(null),cursorPrice=useRef<number|null>(null);
  const [replay,setReplay]=useState<number|null>(null),[playing,setPlaying]=useState(false),[speed,setSpeed]=useState(1),[goDate,setGoDate]=useState('');
  const primitive=useRef<DrawingsPrimitive|null>(null),mainSeries=useRef<ISeriesApi<SeriesType>|null>(null),volumeSeries=useRef<ISeriesApi<'Histogram'>|null>(null);
  const syncedCrosshair=useRef<number|null|undefined>(undefined);
  const syncRef=useRef({active,syncTime,syncCrosshair});syncRef.current={active,syncTime,syncCrosshair};
  const [range,setRange]=useState('MAX');const [custom,setCustom]=useState(false);
  const [dates,setDates]=useState({start:'',end:''});const [requested,setRequested]=useState<{start?:string;end?:string}>({});
  const [rangeNotice,setRangeNotice]=useState('');const [source,setSource]=useState<'yahoo'|'nse'|'hyperliquid'>(pane.provider==='hyperliquid'?'hyperliquid':'yahoo');const [adjusted,setAdjusted]=useState(false);
  useLayoutEffect(()=>{
    cursorPrice.current=null;
    if(priceAlertButton.current)priceAlertButton.current.hidden=true;
  },[instrumentKey,pane.timeframe,pane.chart_type,pane.scale.percentage,pane.scale.logarithmic,active,replay]);
  const sourceKey=useRef(instrumentKey);const onDataRef=useRef(onData);onDataRef.current=onData;
  // LWC applies target ranges on its next draw. Study rebuilds must retain
  // that intent rather than snapshot the previous base-index range.
  const view=useRef<{from:number;to:number}|null>(null);
  const rebuiltRange=useRef<{from:number;to:number}|null>(null);
  const pendingStudyView=useRef<{from:number;to:number}|null>(null),replayRestore=useRef<{from:number;to:number}|null>(null);
  const dataFor=useRef('');const chartIdentity=useRef('');const paneHeights=useRef(new Map<string,number>());const indicatorRender=useRef<ReturnType<typeof renderIndicatorPanes>>({slots:new Map(),handles:[],primitives:[],owners:[]});
  const replayActive=useRef(false);replayActive.current=replay!==null;
  const liveIdentity=`${instrumentKey}/${pane.timeframe}/${requested.start}/${requested.end}/${source}/${adjusted}`;const latestIdentity=useRef(liveIdentity);latestIdentity.current=liveIdentity;
  const initialHistory=useRef<'waiting'|'scaling'|'ready'>('waiting');
  const renderRevision=useRef(0);
  const incrementalStudies=useRef(false),studyLayout=useRef('');
  const replayRows=useRef<Candle[]|null>(null),renderedRows=useRef<Candle[]>([]);
  const stream=useStreamStatus(),[streamFrame,setStreamFrame]=useState<StreamFeed|null>(null);
  const advancedInterval=!frames.includes(pane.timeframe);
  const streamEnabled=!advancedInterval&&stream.enabled&&pane.auto_refresh&&pane.provider==='hyperliquid'&&source==='hyperliquid'&&refreshVisible&&!refreshPaused&&replay===null&&!requested.end;
  const streamTarget=useRef({identity:instrumentKey,interval:pane.timeframe});streamTarget.current={identity:instrumentKey,interval:pane.timeframe};
  useEffect(()=>setStreamFrame(null),[instrumentKey,pane.timeframe]);
  const receiveEnabled=useRef(streamEnabled);receiveEnabled.current=streamEnabled;
  const receiveLive=useCallback((frame:StreamFeed)=>{if(!receiveEnabled.current||replayActive.current||frame.identity!==streamTarget.current.identity||frame.interval!==streamTarget.current.interval)return;const order=nextHistoryOrder();setStreamFrame(frame);if(frame.history){dataFor.current=latestIdentity.current;setLoading(false);setError('');}if(frame.candle_gap||frame.history||frame.candle_revisions?.length||(!frame.candle_revisions&&frame.candle))setData(old=>old?mergeLive(old,frame,order):frame.history?mergeLive(frame.history,frame,order):old);},[]);
  useStreamFeed('chart:'+pane.id,pane,'candle',pane.timeframe,streamEnabled,receiveLive);
  const rows=useMemo(()=>replayPrefix(replay!==null?(replayRows.current||[]):data?.candles||[],replay),[data,replay]);
  useEffect(()=>{onVolume(pane.id,instrumentKey+'/'+pane.timeframe,!loading&&pane.kind!=='index'&&pane.kind!=='forex'&&rows.some(r=>r.volume!==null&&Number.isFinite(r.volume)&&r.volume>0));},[rows,loading,pane.id,instrumentKey,pane.timeframe,pane.kind,onVolume]);
  const brickSize = pane.renko_brick_size ?? defaultRenkoSize;
  const renko = useMemo(() => pane.chart_type === 'renko' ? projectRenko(rows, brickSize, data?.candle_clock, data?.fetched_at) : null,
    [rows, pane.chart_type, brickSize, data?.candle_clock, data?.fetched_at]);
  const rangeSize = pane.range_bar_size ?? defaultRangeSize;
  const rangeBars = useMemo(() => pane.chart_type === 'range-bars'
    ? projectRangeBars(rows, rangeSize, data?.candle_clock, data?.fetched_at) : null,
    [pane.chart_type, rows, rangeSize, data?.candle_clock, data?.fetched_at]);
  const boxSize = pane.point_figure_box_size ?? defaultBoxSize;
  const reversalBoxes = pane.point_figure_reversal_boxes ?? defaultReversalBoxes;
  const pointFigure = useMemo(() => pane.chart_type === 'point-and-figure'
    ? projectPointAndFigure(rows, boxSize, reversalBoxes, data?.candle_clock, data?.fetched_at) : null,
    [pane.chart_type, rows, boxSize, reversalBoxes, data?.candle_clock, data?.fetched_at]);
  const reversal = pane.kagi_reversal_amount ?? defaultKagiReversal;
  const kagi = useMemo(() => pane.chart_type === 'kagi' ? projectKagi(rows, reversal, data?.candle_clock, data?.fetched_at) : null,
    [rows, pane.chart_type, reversal, data?.candle_clock, data?.fetched_at]);
  // Custom-series price labels use per-point colors, including the last visible historical bar.
  const volumeCandleUp=pane.chart_type==='volume-candles'?pane.appearance.up_color:undefined;
  const volumeCandleDown=pane.chart_type==='volume-candles'?pane.appearance.down_color:undefined;
  const rowsRef=useRef(rows);rowsRef.current=rows;const indexed=useMemo(()=>new Map(rows.map(r=>[r.time,r])),[rows]);
  const indexedRef=useRef(indexed);indexedRef.current=indexed;
  const candleIndexMap=useMemo(()=>new Map(rows.map((r,i)=>[r.time,i])),[rows]);
  const drawing=useDrawings({container,chart,primitive,pane,rows,active,interactionScope:liveIdentity+'/'+replay,tool:active?tool:'cursor',magnet,onChange,onActive,onTool});
  const [recipeId,setRecipeId]=useState<string|null>(null);
  useEffect(()=>{
    setEditIndicator(null);setRecipeId(null);setEditVolume(false);
  },[instrumentKey,pane.timeframe,active]);
  const pendingRecipe=pane.local_studies?.find(item=>item.id===recipeId);
  const openLocalStudy=(item:AppliedStudy)=>setRecipeId(item.id);
  const volumeConfig=volumeSettings(pane);
  const showVolume=pane.volume && visibleOnInterval(volumeConfig,pane.timeframe);
  const {up_color:volumeUpColor,down_color:volumeDownColor}=volumeConfig;
  const volumeStyle=useMemo(()=>volumeColors(theme,{up_color:volumeUpColor,down_color:volumeDownColor}),[theme,volumeUpColor,volumeDownColor]);
  const volumeInfo=useMemo(()=>volumeContext(pane),[pane.provider,pane.base_asset,pane.kind]);
  const volumeZeroIsMissing=!!volumeInfo.zero_volume_is_missing;
  const renderedVolume=useRef<{rows:Candle[];colors:typeof volumeStyle;zeroIsMissing:boolean}|null>(null);
  const referenceContext=useReferences(pane,pane.indicators_hidden?[]:pane.indicators,adjusted,`${refresh}/${data?.fetched_at??0}`,replay===null,!advancedInterval&&replay===null&&refreshVisible&&!refreshPaused&&pane.auto_refresh);
  const studies=useRef(new LiveIndicators());
  const studyTiming=useRef(0);
  const calculated=useMemo(()=>{
    const start=performance.now();
    const value=studies.current.evaluate(rows,pane.indicators_hidden?[]:pane.indicators,pane.timeframe,chartZone,
      !!data?.stream_update_only&&replay===null,volumeInfo,referenceContext);
    const result=!pane.indicators_hidden&&pane.local_studies?.length
      ? {...value,series:[...value.series,...recipeSeries(rows,pane.local_studies),...pineSeries(rows,pane.local_studies,pineScripts??[])]}
      : value;
    studyTiming.current=performance.now()-start;
    return result;
  },[rows,pane.indicators,pane.local_studies,pineScripts,pane.indicators_hidden,pane.timeframe,chartZone,volumeInfo,referenceContext]);
  const computed=useMemo(()=>{
    const instances=new Map([...pane.indicators,...(pane.local_studies??[])].map(item=>[item.id,item]));
    const plotIndices=new Map<string,number>();
    const series=calculated.series.flatMap(study=>{
      const instance=instances.get(study.id);
      if(!instance || !visibleOnInterval(instance,pane.timeframe)) return [];
      const index=plotIndices.get(study.id)??0;
      plotIndices.set(study.id,index+1);
      const key='script_id' in instance?String(index):'kind' in instance && ['SMA','EMA','WMA','VWMA','ATR','RSI'].includes(instance.kind)?instance.kind:study.name;
      const line=instance.line_options?.[key];
      if(line?.visible===false) return [];
      const edited={...study,presentation:instance.presentation,color:line?.color??study.color,width:line?.width??study.width,
        style:line?.style??study.style,opacity:line?.opacity??study.opacity??('kind' in instance?instance.opacity:undefined)};
      if(study.scripted && line?.color){
        // Only an explicit zero alpha hides a point. An RGB blue channel of 00 is opaque.
        edited.points=study.points.map(p=>({...p,color:p.color && /^#[0-9a-f]{6}00$/i.test(p.color)?p.color:edited.color}));
      }
      return [edited];
    });
    return {...calculated,series};
  },[calculated,pane.indicators,pane.local_studies,pane.timeframe]);
  const studySeriesSummary=useMemo(()=>JSON.stringify(computed.series.map(s=>{
    let valid=0;
    for(const point of s.points)if(point.value!==null)valid++;
    return {id:s.id,name:s.name,pane:s.pane,...(s.units?{units:s.units}:{}),offset:s.offset??0,cloud:!!s.cloud,
      ...(s.scripted?{scripted:true,fill_colors:[...new Set(s.scriptedFills?.flatMap(fill=>fill.colors.filter(Boolean))??[])]}:{}),
      provisional:!!s.provisional,valid,last:s.points.at(-1)?.value??null};
  })),[computed]);
  const referenceLabels=useMemo(()=>new Map(pane.indicators.filter(c=>['RELATIVE_STRENGTH','INDIA_VIX'].includes(c.kind)).map(c=>[c.id,referenceFreshness(c,referenceContext,rows.at(-1)?.time??0)])),[pane.indicators,referenceContext,rows]);
  useEffect(()=>{setReplay(null);setPlaying(false);},[instrumentKey,pane.timeframe,source,adjusted,requested.start,requested.end]);
  useEffect(()=>{if(!playing||replay===null)return;const timer=setInterval(()=>setReplay(v=>{if(v===null)return v;if((replayRows.current?.length||0)<=v+1){setPlaying(false);return v;}return Math.min((replayRows.current?.length||1)-1,v+1);}),1000/speed);return()=>clearInterval(timer);},[playing,speed,data]);
  const scaleMode=pane.scale.percentage?PriceScaleMode.Percentage:pane.scale.logarithmic?PriceScaleMode.Logarithmic:PriceScaleMode.Normal;
  const scaleRef=useRef(pane.scale);scaleRef.current=pane.scale;
  const onChangeRef=useRef(onChange);onChangeRef.current=onChange;
  const prevModeRef=useRef<PriceScaleMode>(scaleMode);
  useEffect(()=>{
    const c=chart.current;
    if(!c)return;
    const ps=c.priceScale('right');
    const prevMode=prevModeRef.current;
    const modeChanged=prevMode!==scaleMode;
    prevModeRef.current=scaleMode;

    if(modeChanged){
      const prevVr=ps.getVisibleRange();
      const isValidPrev=prevVr!==null&&
        Number.isFinite(prevVr.from)&&
        Number.isFinite(prevVr.to)&&
        prevVr.from<prevVr.to&&
        (scaleMode!==PriceScaleMode.Logarithmic||prevVr.from>0);

      if(pane.scale.auto){
        ps.applyOptions({mode:scaleMode,autoScale:true});
        ps.setAutoScale(true);
      }else if(isValidPrev){
        ps.applyOptions({mode:scaleMode,autoScale:false});
        setPriceScaleRange(ps,prevVr.from,prevVr.to);
        const postVr=ps.getVisibleRange();
        if(!postVr||!Number.isFinite(postVr.from)||!Number.isFinite(postVr.to)||postVr.from>=postVr.to||(scaleMode===PriceScaleMode.Logarithmic&&postVr.from<=0)){
          ps.applyOptions({mode:scaleMode,autoScale:true});
          ps.setAutoScale(true);
          scaleRef.current={...scaleRef.current,auto:true};
          onChangeRef.current({scale:{...scaleRef.current,auto:true}});
        }
      }else{
        ps.applyOptions({mode:scaleMode,autoScale:true});
        ps.setAutoScale(true);
        scaleRef.current={...scaleRef.current,auto:true};
        onChangeRef.current({scale:{...scaleRef.current,auto:true}});
      }
    }else{
      ps.applyOptions({mode:scaleMode,autoScale:pane.scale.auto});
      ps.setAutoScale(pane.scale.auto);
    }

    if(container.current){
      container.current.dataset.priceMode=String(ps.options().mode);
      container.current.dataset.autoScale=String(ps.options().autoScale);
    }
    const frame=requestAnimationFrame(()=>{
      if(!chart.current||!container.current)return;
      const vr=chart.current.priceScale('right').getVisibleRange();
      if(vr&&Number.isFinite(vr.from)&&Number.isFinite(vr.to)){
        container.current.dataset.priceRangeFrom=String(vr.from);
        container.current.dataset.priceRangeTo=String(vr.to);
      }
    });
    return()=>cancelAnimationFrame(frame);
  },[pane.scale.logarithmic,pane.scale.auto,pane.scale.percentage,scaleMode]);
  useEffect(()=>{
    const el=container.current;
    if(!el)return;
    const onWheel=(e:WheelEvent)=>{
      const c=chart.current;
      if(!c)return;
      const rect=el.getBoundingClientRect();
      const scaleWidth=c.priceScale('right').width()||70;
      const isOverPriceScaleX=e.clientX>=rect.right-scaleWidth&&e.clientX<=rect.right;
      const timeScaleHeight=c.timeScale().height()||26;
      const mainPaneHeight=c.panes()[0]?c.panes()[0].getHeight():(rect.height-timeScaleHeight);
      const isOverMainPriceScaleY=e.clientY>=rect.top&&e.clientY<=rect.top+mainPaneHeight;

      if(!isOverPriceScaleX||!isOverMainPriceScaleY)return;

      e.preventDefault();
      e.stopPropagation();

      const delta=e.deltaY;
      if(delta===0)return;

      const priceScale=c.priceScale('right');
      const currentRange=priceScale.getVisibleRange();
      if(!currentRange||!Number.isFinite(currentRange.from)||!Number.isFinite(currentRange.to)||currentRange.from>=currentRange.to)return;

      const rawFactor=Math.exp(delta*0.0015);
      const factor=Math.min(Math.max(rawFactor,0.5),2.0);

      const pointerY=e.clientY-rect.top;
      const anchorPrice=mainSeries.current?.coordinateToPrice(pointerY);
      const hasValidAnchor=anchorPrice!==null&&anchorPrice!==undefined&&Number.isFinite(anchorPrice)&&anchorPrice>=currentRange.from&&anchorPrice<=currentRange.to;

      const isLog=priceScale.options().mode===PriceScaleMode.Logarithmic;
      let newFrom:number;
      let newTo:number;

      if(isLog&&currentRange.from>0&&currentRange.to>0){
        const lFrom=Math.log(currentRange.from);
        const lTo=Math.log(currentRange.to);
        const lSpan=lTo-lFrom;
        const newLSpan=lSpan*factor;
        if(hasValidAnchor&&(anchorPrice as number)>0){
          const lAnchor=Math.log(anchorPrice as number);
          const ratio=(lAnchor-lFrom)/lSpan;
          newFrom=Math.exp(lAnchor-ratio*newLSpan);
          newTo=Math.exp(lAnchor+(1-ratio)*newLSpan);
        }else{
          const lMid=(lFrom+lTo)/2;
          newFrom=Math.exp(lMid-newLSpan/2);
          newTo=Math.exp(lMid+newLSpan/2);
        }
      }else{
        const span=currentRange.to-currentRange.from;
        const newSpan=span*factor;
        if(hasValidAnchor){
          const ratio=((anchorPrice as number)-currentRange.from)/span;
          newFrom=(anchorPrice as number)-ratio*newSpan;
          newTo=(anchorPrice as number)+(1-ratio)*newSpan;
        }else{
          const mid=(currentRange.from+currentRange.to)/2;
          newFrom=mid-newSpan/2;
          newTo=mid+newSpan/2;
        }
      }

      const midPrice=(currentRange.from+currentRange.to)/2;
      const minSpan=Math.max(1e-5,Math.abs(midPrice)*1e-4);
      const maxSpan=Math.max(1e6,Math.abs(midPrice)*1e4);

      if(newTo-newFrom<minSpan){
        const center=(newFrom+newTo)/2;
        newFrom=center-minSpan/2;
        newTo=center+minSpan/2;
      }else if(newTo-newFrom>maxSpan){
        const center=(newFrom+newTo)/2;
        newFrom=center-maxSpan/2;
        newTo=center+maxSpan/2;
      }

      if(isLog&&newFrom<=0){
        newFrom=Math.max(1e-4,currentRange.from*0.1);
        if(newTo<=newFrom)newTo=newFrom+Math.max(1e-4,currentRange.from*0.5);
      }

      if(!Number.isFinite(newFrom)||!Number.isFinite(newTo)||newFrom>=newTo)return;

      setPriceScaleRange(priceScale,newFrom,newTo);
      priceScale.setAutoScale(false);

      if(el){
        el.dataset.autoScale='false';
        el.dataset.priceRangeFrom=String(newFrom);
        el.dataset.priceRangeTo=String(newTo);
      }

      if(scaleRef.current.auto){
        scaleRef.current={...scaleRef.current,auto:false};
        onChangeRef.current({scale:{...scaleRef.current,auto:false}});
      }
    };
    el.addEventListener('wheel',onWheel,{passive:false,capture:true});
    return()=>{el.removeEventListener('wheel',onWheel,{capture:true});};
  },[]);
  useEffect(()=>{const c=chart.current,m=mainSeries.current;if(c&&m){const p=data?.precision??precision;m.applyOptions({priceFormat:{type:'price',precision:p,minMove:10**-p}});c.applyOptions({localization:{priceFormatter:formatActualPrice}});}},[data?.precision,precision]);
  // Fetch only when symbol, timeframe, range, source or Refresh changes.
  // Indicator, volume and layout changes only rebuild series from data in RAM.
  useEffect(()=>{
    let alive=true;
    const changed=sourceKey.current!==instrumentKey;
    if(changed){sourceKey.current=instrumentKey;setSource(pane.provider==='hyperliquid'?'hyperliquid':'yahoo');setAdjusted(false);setRequested({});setRange('MAX');setData(null);if(source!==(pane.provider==='hyperliquid'?'hyperliquid':'yahoo')||adjusted||requested.start||requested.end)return;}
    setLoading(true);loadBusy.current=true;setWaiting(false);setError('');setFailure(null);setRefreshError('');if(dataFor.current!==liveIdentity){setData(null);setCrosshairTime(null);renderedLength.current=0;}
    if(legacyCrypto(pane)){setLoading(false);setError(legacyMessage);return;}
    if(pane.token==='0'){setLoading(false);setError(pane.kind==='crypto'?'Select a supported market to recover this legacy crypto instrument.':'This symbol is unavailable in the current NSE directory. Search and select a currently listed equity.');return;}
    const params=new URLSearchParams({symbol:instrumentKey,interval:pane.timeframe,period:'max',source,adjusted:String(adjusted),priority:active?'0':'1'});
    if(pane.provider==='hyperliquid'&&pane.native_mapping)params.set('native_mapping',pane.native_mapping);
    if(requested.start)params.set('start',requested.start);if(requested.end)params.set('end',requested.end);
    if(force.current){params.set('refresh','true');force.current=false;}
    const path='/api/history?'+params.toString();
    const unsubscribe=subscribeHistory(path,(value,order)=>{if(alive&&latestIdentity.current===liveIdentity){const same=dataFor.current===liveIdentity;dataFor.current=liveIdentity;setData(old=>applyChartSnapshot(same?old:null,value,order));setError('');setFailure(value.stale&&value.provider_error?chartFailure(value.provider_error):null);setLoading(false);loadBusy.current=false;}});
    const lease=acquireHistory(path),timer=setTimeout(()=>{if(alive)setWaiting(true);},1500);
    lease.promise.then(()=>clearTimeout(timer),e=>{clearTimeout(timer);if(alive){const problem=chartFailure(e);setFailure(problem);setError(problem.message);if(dataFor.current===liveIdentity)setData(old=>old?{...old,stale:true,provider_error:problem}:old);setLoading(false);loadBusy.current=false;}});
    return()=>{alive=false;clearTimeout(timer);loadBusy.current=false;unsubscribe();lease.release();};
  },[instrumentKey,pane.token==='0',pane.timeframe,requested.start,requested.end,source,adjusted,refresh]);
  useEffect(()=>{
    if(!container.current)return;
    const preserve=chartIdentity.current===liveIdentity;
    if(!preserve)view.current=null;
    chartIdentity.current=liveIdentity;
    const isLight=theme==='light';
    const bg=pane.appearance.background||(isLight?LIGHT_THEME.background:DARK_THEME.background);
    const gridColor=pane.appearance.grid_color||(isLight?LIGHT_THEME.grid:DARK_THEME.grid);
    const textColor=isLight?LIGHT_THEME.textColor:DARK_THEME.textColor;
    const borderColor=isLight?LIGHT_THEME.borderColor:DARK_THEME.borderColor;
    const crosshairColor=isLight?LIGHT_THEME.crosshair:DARK_THEME.crosshair;
    const crosshairBg=isLight?LIGHT_THEME.crosshairLabel:DARK_THEME.crosshairLabel;
    const candleColors=getCandleColors(pane.appearance,theme);
    const c=createChart(container.current,{autoSize:true,layout:{background:{type:ColorType.Solid,color:bg},textColor,fontFamily:'system-ui, sans-serif',fontSize:13,attributionLogo:false,panes:{enableResize:true,separatorColor:borderColor,separatorHoverColor:'#527baa'}},grid:{vertLines:{color:gridColor},horzLines:{color:gridColor}},rightPriceScale:{borderColor,minimumWidth:60,mode:scaleMode,autoScale:true},timeScale:{shiftVisibleRangeOnNewBar:false,lockVisibleTimeRangeOnResize:true,borderColor,timeVisible:!/[dwMY]$/.test(pane.timeframe),rightOffset:7,barSpacing:7,minBarSpacing:0.001,tickMarkFormatter:(t:Time,k:TickMarkType)=>tickLabel(t,k,displayZone)},localization:{locale:'en-IN',priceFormatter:formatActualPrice,timeFormatter:(time:Time)=>timeFormatter.format(date(time))},crosshair:{mode:CrosshairMode.Normal,vertLine:{color:crosshairColor,labelBackgroundColor:crosshairBg},horzLine:{color:crosshairColor,labelBackgroundColor:crosshairBg}},handleScroll:true,handleScale:true});
    chart.current=c;chartDisplayZone.current=displayZone;(container.current as any).__chart=c;setChartEpoch(v=>v+1);container.current.dataset.chartCreations=String(Number(container.current.dataset.chartCreations??0)+1);if(container.current){container.current.dataset.priceMode=String(c.priceScale('right').options().mode);container.current.dataset.autoScale=String(c.priceScale('right').options().autoScale);}
    const main=createMainSeries(c,pane.chart_type,candleColors,data?.precision??precision);
    const ready=dataFor.current===liveIdentity;
    const initialRows=ready?rowsRef.current:[];
    mainSeries.current=main;if(container.current)(container.current as any).__mainSeries=main;const drawingsPrimitive=new DrawingsPrimitive();primitive.current=drawingsPrimitive;main.attachPrimitive(drawingsPrimitive);drawingsPrimitive.volumeSupported=pane.kind!=='index'&&pane.kind!=='forex';drawingsPrimitive.rows=initialRows;drawingsPrimitive.currency=data?.currency||pane.currency||"";drawingsPrimitive.precision=data?.precision??precision;drawingsPrimitive.update(pane.drawing_sets[drawingStorageKey(pane)]||[],drawing.selected,pane.drawings_hidden);
    indicatorRender.current={slots:new Map(),handles:[],primitives:[],owners:[]};
    // A rebuilt series has no settled logical range until the next paint.
    // Carry the previous range through the data and study effects in this commit.
    rebuiltRange.current=preserve?view.current:null;
    // The data effect initializes the first history on this same canvas.
    initialHistory.current='waiting';
    const scaleFrame=requestAnimationFrame(()=>{
      if(chart.current!==c||initialHistory.current!=='waiting')return;
      const scale=c.priceScale('right');
      scale.setAutoScale(scaleRef.current.auto);
      if(container.current)container.current.dataset.autoScale=String(scale.options().autoScale);
    });
    // O(1) crosshair lookup even with decades of history.

    c.timeScale().subscribeVisibleLogicalRangeChange(range=>{if(container.current&&range){container.current.dataset.viewFrom=String(range.from);container.current.dataset.viewTo=String(range.to);if(!layoutResizing.current&&syncRef.current.active&&syncRef.current.syncTime){const visible=c.timeScale().getVisibleRange();if(visible)window.dispatchEvent(new CustomEvent('terminal-sync',{detail:{id:pane.id,range:visible}}));}}});
    c.subscribeCrosshairMove(p=>{
      // Lightweight Charts synthetic positions skip mouse events; later layout
      // recalculations may report a clipped pixel. Keep a synced legend on the
      // requested financial candle until an actual pointer event takes over.
      if(p.sourceEvent)syncedCrosshair.current=undefined;
      const alert=priceAlertButton.current;
      if(alert&&p.point&&p.sourceEvent){
        const value=p.paneIndex===0?main.coordinateToPrice(p.point.y):null;
        const quoted=value!==null&&Number.isFinite(value)?Number(value.toFixed(pricePrecision.current)):0;
        cursorPrice.current=quoted>0?quoted:null;
        alert.hidden=cursorPrice.current===null;
        if(cursorPrice.current!==null){
          alert.style.setProperty('--chart-axis-width',`${c.priceScale('right').width()}px`);
          alert.style.top=`${Math.max(13,Math.min(c.paneSize(0).height-13,p.point.y))}px`;
        }
      }
      const time=!p.sourceEvent&&!syncRef.current.active&&syncRef.current.syncCrosshair&&syncedCrosshair.current!==undefined?syncedCrosshair.current:p.time;
      if(chart.current!==c)return;
      setCrosshairTime(typeof time==='number'?time:null);
      if(syncRef.current.active&&syncRef.current.syncCrosshair)window.dispatchEvent(new CustomEvent('terminal-sync',{detail:{id:pane.id,time:p.time||null}}));
    });
    return()=>{const visible=c.timeScale().getVisibleLogicalRange();if(visible&&initialHistory.current!=='waiting')view.current={from:visible.from,to:visible.to};cancelAnimationFrame(scaleFrame);for(const [id,nativePane] of indicatorRender.current.slots)paneHeights.current.set(id,nativePane.getStretchFactor());// Stop owned primitive timers/listeners before LWC disposes its canvases.
      detachIndicatorPrimitives(indicatorRender.current);main.detachPrimitive(drawingsPrimitive);
      if(container.current){delete (container.current as any).__chart;delete (container.current as any).__mainSeries;}
      c.remove();chart.current=null;primitive.current=null;mainSeries.current=null;volumeSeries.current=null;renderedVolume.current=null;indicatorRender.current={slots:new Map(),handles:[],primitives:[],owners:[]};};
  },[liveIdentity,pane.symbol,pane.chart_type,theme]);
  useEffect(()=>{
    const c=chart.current;
    if(!c||chartDisplayZone.current===displayZone)return;
    chartDisplayZone.current=displayZone;
    c.applyOptions({
      timeScale:{tickMarkFormatter:(time:Time,kind:TickMarkType)=>tickLabel(time,kind,displayZone)},
      localization:{timeFormatter:(time:Time)=>timeFormatter.format(date(time))}
    });
  },[chartEpoch,displayZone,timeFormatter]);
  useEffect(()=>{
    const c=chart.current,m=mainSeries.current;if(!c||!m)return;const a=pane.appearance;
    const isLight=theme==='light';
    const bg=a.background||(isLight?LIGHT_THEME.background:DARK_THEME.background);
    const grid=a.grid_color?(a.grid_color+Math.round(a.grid_opacity*255).toString(16).padStart(2,'0')):(isLight?LIGHT_THEME.grid:('#292a33'+Math.round(a.grid_opacity*255).toString(16).padStart(2,'0')));
    const borderColor=isLight?LIGHT_THEME.borderColor:DARK_THEME.borderColor;
    const textColor=isLight?LIGHT_THEME.textColor:DARK_THEME.textColor;
    const crosshairColor=isLight?LIGHT_THEME.crosshair:DARK_THEME.crosshair;
    const crosshairBg=isLight?LIGHT_THEME.crosshairLabel:DARK_THEME.crosshairLabel;
    const candleColors=getCandleColors(a,theme);
    c.applyOptions({layout:{background:{type:ColorType.Solid,color:bg},textColor},grid:{vertLines:{visible:a.grid_visible,color:grid},horzLines:{visible:a.grid_visible,color:grid}},rightPriceScale:{borderColor,scaleMargins:{top:a.margin_top,bottom:a.margin_bottom}},timeScale:{borderColor,visible:a.dates_visible,timeVisible:a.time_visible&&!/[dwMY]$/.test(pane.timeframe),barSpacing:a.bar_spacing},crosshair:{vertLine:{visible:a.crosshair,labelVisible:a.crosshair,color:crosshairColor,labelBackgroundColor:crosshairBg},horzLine:{visible:a.crosshair,labelVisible:a.crosshair,color:crosshairColor,labelBackgroundColor:crosshairBg}}});
    m.applyOptions({priceLineVisible:a.price_line,lastValueVisible:a.last_value,...styleColors(pane.chart_type,candleColors)});
    const mark=createTextWatermark(c.panes()[0],{visible:a.watermark,horzAlign:'center',vertAlign:'center',lines:[{text:pane.kind==='index'?pane.name:symbolLabel(pane.symbol),color:theme==='dark'?'#ffffff0d':'#0000000d',fontSize:48,fontStyle:'bold'}]});
    return()=>{if(chart.current===c)mark.detach();};
  },[pane.appearance,liveIdentity,pane.chart_type,pane.timeframe,pane.symbol,theme]);
  useEffect(()=>{
    const c=chart.current,m=mainSeries.current;if(!c||!m)return;
    if(dataFor.current!==liveIdentity)return;
    const restoredRange=rebuiltRange.current;
    rebuiltRange.current=null;
    const firstHistory=initialHistory.current==='waiting'&&rows.length>0;
    const priceScale=c.priceScale('right');
    const previousRange=restoredRange??c.timeScale().getVisibleLogicalRange();
    const previousPrice=initialHistory.current==='ready'&&!scaleRef.current.auto?priceScale.getVisibleRange():null;
    if(firstHistory)priceScale.setAutoScale(true);
    const nextView=firstHistory
      ? restoredRange??{from:Math.max(0,rows.length-150),to:rows.length+6}
      : data?.stream_received_at?streamView(previousRange,renderedRows.current,rows,pane.auto_follow):updatedView(previousRange,renderedLength.current,rows.length,pane.auto_follow);
    renderedLength.current=rows.length;pendingStudyView.current=replay!==null?{from:Math.max(0,rows.length-100),to:rows.length+6}:replayRestore.current??nextView;replayRestore.current=null;
    const tail=rows.at(-1),incremental=!firstHistory&&!!data?.stream_update_only&&replay===null&&!!tail&&onlyTailChanged(renderedRows.current,rows);
    // Clear obsolete hover before the chart re-hit-tests a shorter replay prefix.
    if(rows.length<renderedRows.current.length)c.clearCrosshairPosition();
    const candleColors=getCandleColors(pane.appearance,theme);
    if(pane.chart_type==='baseline'&&rows.length)m.applyOptions({baseValue:{type:'price',price:rows[0].close}});
    const recolorVolumeCandles=pane.chart_type==='volume-candles'&&rows===renderedRows.current;
    if(pane.chart_type==='renko')m.setData(renko?.points ?? []);
    else if(pane.chart_type==='kagi')m.setData(kagi?.points ?? []);
    else if(pane.chart_type==='range-bars')m.setData(rangeBars?.points ?? []);
    else if(pane.chart_type==='point-and-figure')m.setData(pointFigure?.points ?? []);
    else if(incremental&&!recolorVolumeCandles&&pane.chart_type!=='heikin-ashi'&&pane.chart_type!=='line-break')m.update(chartPoint(tail,pane.chart_type,candleColors));
    else m.setData(chartPoints(rows,pane.chart_type,candleColors));
    if(firstHistory)initialHistory.current='scaling';
    incrementalStudies.current=incremental;renderedRows.current=rows;
    if(container.current)container.current.dataset.streamUpdate=incremental?'incremental':'reset';
    if(pendingStudyView.current&&replay===null)c.timeScale().setVisibleLogicalRange(pendingStudyView.current);
    if(previousPrice)setPriceScaleRange(c.priceScale('right'),previousPrice.from,previousPrice.to);
    if(replay!==null)c.timeScale().setVisibleLogicalRange({from:Math.max(0,rows.length-100),to:rows.length+6});
    if(container.current){container.current.dataset.renderRevision=String(++renderRevision.current);container.current.dataset.lastClose=String(rows.at(-1)?.close??'');container.current.dataset.lastVolume=String(rows.at(-1)?.volume??'');container.current.dataset.renderedBars=String(rows.length);container.current.dataset.replay=String(replay!==null);container.current.dataset.lastRenderedTime=String(rows.at(-1)?.time||0);}
    if(primitive.current){const p=primitive.current;p.volumeSupported=pane.kind!=='index'&&pane.kind!=='forex';p.rows=rows;p.timezone=chartZone;p.interval=pane.timeframe;p.currency=data?.currency||pane.currency||"";p.precision=data?.precision??precision;p.update(pane.drawing_sets[drawingStorageKey(pane)]||[],drawing.selected,pane.drawings_hidden,p.preview);p.replayTime=replay!==null?rows.at(-1)?.time||null:null;const intraday=!/[dwMY]$/.test(pane.timeframe);p.sessionTimes=pane.appearance.session_separators&&intraday?rows.filter((r,i)=>i===0||(r.session||marketDay(r.time,chartZone))!==(rows[i-1].session||marketDay(rows[i-1].time,chartZone))).map(r=>r.time):[];p.requestUpdate();}
    if(data&&rows.length){const last=rows.at(-1)!,prev=rows.at(-2);onDataRef.current(instrumentKey,{candle:last,change:pane.timeframe==='1d'&&prev&&prev.close>0?(last.close/prev.close-1)*100:null,source:data.source,first:data.first_available,last:new Date(last.time*1000).toLocaleDateString('en-CA',{timeZone:calendarZone}),interval:pane.timeframe,fetched_at:data.fetched_at});}
    let second=0;
    const frame=requestAnimationFrame(()=>{
      if(initialHistory.current==='scaling'&&chart.current===c&&container.current){
        initialHistory.current='ready';
        const range=priceScale.getVisibleRange();
        priceScale.setAutoScale(scaleRef.current.auto);
        container.current.dataset.autoScale=String(priceScale.options().autoScale);
        if(range){
          container.current.dataset.priceRangeFrom=String(range.from);
          container.current.dataset.priceRangeTo=String(range.to);
        }
      }
      second=requestAnimationFrame(()=>{pendingStudyView.current=null;});
    });
    return()=>{cancelAnimationFrame(frame);cancelAnimationFrame(second);};
  },[rows,data,renko,kagi,pointFigure,rangeBars,liveIdentity,pane.symbol,pane.timeframe,pane.chart_type,theme,pane.appearance.session_separators,volumeCandleUp,volumeCandleDown]);
  // Replace only study series. Main candles, horizontal zoom and a manual
  // logarithmic/linear price range remain on the same chart instance.
  useEffect(()=>{
    const c=chart.current;if(!c)return;
    const previous=pendingStudyView.current??c.timeScale().getVisibleLogicalRange(),manualPrice=!scaleRef.current.auto?c.priceScale('right').getVisibleRange():null;
    for(const [id,nativePane] of indicatorRender.current.slots)paneHeights.current.set(id,nativePane.getStretchFactor());
    const layout=JSON.stringify([pane.indicators,pane.local_studies,pineScripts?.filter(script=>pane.local_studies?.some(item=>'script_id' in item&&item.script_id===script.id)).map(script=>script.revisions.at(-1)?.number),pane.indicators_hidden,pane.chart_type,theme]);
    if(incrementalStudies.current&&studyLayout.current===layout&&data?.stream_update_only&&replay===null&&indicatorRender.current.handles.length===computed.series.length&&computed.series.length&&renderedRows.current[0]?.time===rows[0]?.time){
      updateIndicatorPanes(indicatorRender.current,computed.series);if(pendingStudyView.current)c.timeScale().setVisibleLogicalRange(pendingStudyView.current);
      return;
    }
    studyLayout.current=layout;
    detachIndicatorPrimitives(indicatorRender.current);
    for(const series of [...indicatorRender.current.handles].reverse())c.removeSeries(series);
    const identity=`${instrumentKey}/${pane.timeframe}/${requested.start}/${requested.end}/${source}/${adjusted}`;
    const matchesHistory=dataFor.current===identity;
    const studies=matchesHistory?computed.series:[];
    indicatorRender.current=renderIndicatorPanes(c,studies,paneHeights.current,mainSeries.current??undefined);
    setStudyEpoch(v=>v+1);
    if(previous)c.timeScale().setVisibleLogicalRange(previous);if(manualPrice)setPriceScaleRange(c.priceScale('right'),manualPrice.from,manualPrice.to);
  },[computed,data,liveIdentity,pane.symbol,pane.timeframe,pane.chart_type,theme]);

  // Volume owns one series on the existing price pane and never rebuilds other studies.
  useEffect(()=>{
    const c=chart.current;
    if(!c)return;
    let histogram=volumeSeries.current;
    const range=c.timeScale().getVisibleLogicalRange();
    let topologyChanged=false;
    if(histogram&&!showVolume){
      c.removeSeries(histogram);
      histogram=null;
      renderedVolume.current=null;
      topologyChanged=true;
    }
    if(showVolume&&!histogram){
      histogram=c.addSeries(HistogramSeries,{
        priceScaleId:VOLUME_SCALE_ID,
        priceFormat:{type:'volume'},priceLineVisible:false,lastValueVisible:false,
      },0);
      histogram.priceScale().applyOptions({scaleMargins:VOLUME_OVERLAY_MARGINS,autoScale:true});
      histogram.setSeriesOrder(0);
      topologyChanged=true;
    }
    volumeSeries.current=histogram;
    if(histogram&&dataFor.current!==liveIdentity){
      if(renderedVolume.current)histogram.setData([]);
      renderedVolume.current=null;
    }else if(histogram){
      histogram.applyOptions({lastValueVisible:volumeConfig.presentation?.scale_label??false,
        priceFormat:volumeConfig.presentation?.precision==null?{type:'volume'}:{type:'price',precision:volumeConfig.presentation.precision,minMove:10**-volumeConfig.presentation.precision}});
      const rendered=renderedVolume.current;
      const sameStyle=rendered?.colors===volumeStyle&&rendered.zeroIsMissing===volumeZeroIsMissing;
      if(rendered?.rows!==rows||!sameStyle){
        const tail=rows.at(-1);
        if(tail&&sameStyle&&incrementalStudies.current&&rendered.rows[0]?.time===rows[0]?.time
          &&(rendered.rows.at(-1)?.time===tail.time||rendered.rows.at(-1)?.time===rows.at(-2)?.time)){
          histogram.update(volumePoint(tail,volumeZeroIsMissing,volumeStyle));
        }else{
          histogram.setData(rows.map(row=>volumePoint(row,volumeZeroIsMissing,volumeStyle)));
        }
        renderedVolume.current={rows,colors:volumeStyle,zeroIsMissing:volumeZeroIsMissing};
      }
    }
    if(topologyChanged){
      if(range)c.timeScale().setVisibleLogicalRange(range);
      setStudyEpoch(v=>v+1);
    }
  },[chartEpoch,computed,rows,liveIdentity,showVolume,volumeConfig.presentation,volumeStyle,volumeZeroIsMissing]);
  useLayoutEffect(()=>{
    const c=chart.current;if(!c)return;const range=c.timeScale().getVisibleLogicalRange(),price=c.priceScale('right').getVisibleRange(),wasHidden=previousHidden.current;previousHidden.current=hidden;layoutResizing.current=true;
    if(hidden){layoutSnapshot.current={range,price};return;}
    const snapshot=wasHidden&&layoutSnapshot.current?layoutSnapshot.current:{range,price};let second=0;
    const frame=requestAnimationFrame(()=>{second=requestAnimationFrame(()=>{if(chart.current===c){if(snapshot.range)c.timeScale().setVisibleLogicalRange(snapshot.range);if(snapshot.price&&!scaleRef.current.auto)setPriceScaleRange(c.priceScale('right'),snapshot.price.from,snapshot.price.to);}layoutResizing.current=false;});});
    return()=>{cancelAnimationFrame(frame);cancelAnimationFrame(second);};
  },[hidden,expanded]);
  const resetChart=()=>{const count=rows.length;chart.current?.timeScale().setVisibleLogicalRange({from:Math.max(0,count-150),to:count+6});};
  const replayView=useRef<{from:number;to:number}|null>(null);
  const exitReplay=()=>{setCrosshairTime(null);replayRestore.current=replayView.current;replayActive.current=false;setReplay(null);setPlaying(false);requestAnimationFrame(()=>{if(replayView.current)chart.current?.timeScale().setVisibleLogicalRange(replayView.current);else resetChart();});};
  const startReplay=()=>{if(!data?.candles.length){setRangeNotice('Load historical candles before starting replay.');return;}setCrosshairTime(null);replayRows.current=data.candles.map(r=>({...r}));replayActive.current=true;replayView.current=chart.current?.timeScale().getVisibleLogicalRange()||null;setReplay(Math.max(0,data.candles.length-100));setPlaying(false);};
  const screenshot=async()=>{try{const canvas=chart.current?.takeScreenshot(true,true);if(canvas)await window.terminal.exportScreenshot(canvas.toDataURL('image/png'),`${pane.name||pane.symbol}-${pane.timeframe}${replay!==null?'-replay':''}.png`);}catch(e){setRangeNotice((e as Error).message);}};
  const alertFromChart=()=>onAlert(data?.candles.at(-1)?.close);
  const actionsRef=useRef({drawing,startReplay,screenshot,alertFromChart});
  actionsRef.current={drawing,startReplay,screenshot,alertFromChart};
  useEffect(()=>{const handle=(e:Event)=>{const d=(e as CustomEvent).detail;if(d.id!==pane.id)return;const a=actionsRef.current;if(d.action==='settings')setAppearanceOpen(true);else if(d.action==='data')setDataOpen(open=>!open);else if(d.action==='replay')a.startReplay();else if(d.action==='screenshot')void a.screenshot();else if(d.action==='alert')a.alertFromChart();else if(d.action==='fit')chart.current?.timeScale().fitContent();else a.drawing.command(d.action);};window.addEventListener('terminal-command',handle);return()=>window.removeEventListener('terminal-command',handle);},[pane.id]);
  useEffect(()=>{const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){setAppearanceOpen(false);setEditIndicator(null);drawing.closeEditor();if(active)drawing.reset();return;}if(!active||e.defaultPrevented||isEditingText(e.target)||hasChartPopup())return;if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){e.preventDefault();drawing.command(e.shiftKey?'redo':'undo');}if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='y'){e.preventDefault();drawing.command('redo');}if(e.key==='Enter'){drawing.command('finish');}if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();drawing.command('delete');}if(e.key==='Escape')drawing.reset();};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[active,drawing]);
  useEffect(()=>{const receive=(e:Event)=>{const d=(e as CustomEvent).detail,c=chart.current,m=mainSeries.current;if(!c||!m||d.id===pane.id||active||!m.data().length||!c.timeScale().getVisibleRange())return;if(syncTime&&d.range){const items=rowsRef.current;if(items.length){const from=Math.max(Number(d.range.from),items[0].time),to=Math.min(Number(d.range.to),items.at(-1)!.time);if(from<to)c.timeScale().setVisibleRange({from:from as UTCTimestamp,to:to as UTCTimestamp});}}if(syncCrosshair&&'time' in d){syncedCrosshair.current=d.time===null?null:Number(d.time);if(container.current)container.current.dataset.receivedTime=String(d.time);const row=indexedRef.current.get(d.time);if(row){c.setCrosshairPosition(row.close,row.time as UTCTimestamp,m);setCrosshairTime(row.time);}else{c.clearCrosshairPosition();setCrosshairTime(null);}}};window.addEventListener('terminal-sync',receive);return()=>window.removeEventListener('terminal-sync',receive);},[active,pane.id,syncTime,syncCrosshair]);
  const goTo=()=>{const stamp=marketMidnight(goDate,calendarZone);if(!Number.isFinite(stamp))return;const index=rows.findIndex(r=>r.time>=stamp);if(index<0){setRangeNotice('That date is outside the fetched history. Choose ALL or a wider range.');return;}chart.current?.timeScale().setVisibleLogicalRange({from:Math.max(0,index-40),to:index+40});};
  const refreshHistory=async(automatic=false)=>{
    if((refreshPaused&&!automatic)||replayActive.current||source==='nse'||!data||refreshLease.current||hidden||!refreshVisible)return;
    const identity=liveIdentity,generation=++refreshGeneration.current;
    const params=new URLSearchParams({symbol:instrumentKey,interval:pane.timeframe,adjusted:String(adjusted),automatic:String(automatic)});
    if(pane.provider==='hyperliquid'&&pane.native_mapping)params.set('native_mapping',pane.native_mapping);
    if(requested.start)params.set('start',requested.start);if(requested.end)params.set('end',requested.end);
    const lease=acquireHistory('/api/history/refresh?'+params);refreshLease.current=lease;setRefreshing(true);
    try{
      const value=await lease.promise;
      if(generation!==refreshGeneration.current||latestIdentity.current!==identity||replayActive.current)return;
      setData(old=>applyChartSnapshot(old,value,lease.order));setRefreshError('');setFailure(null);setError('');
    }catch(e){if(generation===refreshGeneration.current&&!replayActive.current){const problem=chartFailure(e);setRefreshError(problem.message);setFailure(problem);}throw e;}
    finally{lease.release();if(refreshLease.current===lease){refreshLease.current=null;setRefreshing(false);}}
  };
  useEffect(()=>{if(replay!==null){refreshGeneration.current++;refreshLease.current?.release();refreshLease.current=null;setRefreshing(false);}return()=>{};},[replay]);
  useEffect(()=>{setRefreshing(false);return()=>{refreshGeneration.current++;refreshLease.current?.release();refreshLease.current=null;};},[liveIdentity,refreshVisible,refreshPaused]);
  useRefreshTask('chart:'+pane.id+':'+liveIdentity,!advancedInterval&&refreshVisible&&!loading&&!!data&&source!=='nse'&&!(stream.enabled&&pane.provider==='hyperliquid')&&pane.auto_refresh&&replay===null,Math.max(refreshSeconds,/[dwMY]$/.test(pane.timeframe)?300:60),()=>refreshHistory(true));
  const doRefresh=()=>{if(replayActive.current||loadBusy.current||Date.now()<retryUntil)return;if(data&&source!=='nse'){void refreshHistory().catch(()=>{});return;}force.current=source!=='nse';setRefresh(r=>r+1);};
  const selectRange=(value:string)=>{setRange(value);setRangeNotice('');if(value==='MAX'||value==='ALL'){setRequested({});return;}const end=new Date(),start=value==='YTD'?new Date(marketMidnight(marketDay(end.getTime()/1000,chartZone).slice(0,4)+'-01-01',chartZone)*1000):new Date(end.getTime()-rangeDays[value]*86400000);setRequested({start:start.toLocaleDateString('en-CA',{timeZone:chartZone}),end:end.toLocaleDateString('en-CA',{timeZone:chartZone})});};
  const applyCustom=()=>{if(!dates.start||!dates.end||dates.start>dates.end){setRangeNotice('Choose a start date on or before the end date.');return;}setRequested(dates);setRange('CUSTOM');setCustom(false);};
  const importNSE=async()=>{setLoading(true);setError('');try{const result=await window.terminal.selectFiles('history',pane.symbol);if(result){setSource('nse');setAdjusted(false);setRefresh(r=>r+1);}}catch(e){setError((e as Error).message);}finally{setLoading(false);}};
  const workspace=useStudyWorkspace(chart,container,viewport,indicatorRender,pane,computed.series,JSON.stringify([chartEpoch,studyEpoch,!!data,pane.symbol,pane.timeframe,pane.chart_type,theme,computed.series.map(s=>[s.id,s.name,s.pane])]),onChange);
  const displayed=crosshairTime===null?(!loading?rows.at(-1)??null:null):indexed.get(crosshairTime)??null;
  const legendCandle=dataFor.current===liveIdentity?displayed:null;
  const displayedVolume=volumeValue(legendCandle,volumeZeroIsMissing);
  const volumeColor=legendCandle&&(legendCandle.close>=legendCandle.open?volumeStyle.bullish:volumeStyle.bearish);
  const overlayVolume=volumeInstance(pane);
  const volumeStale=!!data?.stale||!!refreshError;
  const displayedIndex=displayed?candleIndexMap.get(displayed.time):undefined;
  const legendValues=useMemo(()=>studyLegendValues(computed.series,rows,displayedIndex),[computed.series,rows,displayedIndex]);
  const inspectionReferences=useMemo(()=>dock&&panel==='data'&&legendCandle&&referenceLabels.size
    ? new Map(pane.indicators.filter(i=>referenceLabels.has(i.id)).map(i=>[i.id,referenceFreshness(i,referenceContext,legendCandle.time)]))
    : referenceLabels,[dock,panel,legendCandle,referenceLabels,pane.indicators,referenceContext]);
  const lastCandle=rows.at(-1);
  const countdown=lastCandle&&data&&refreshVisible&&!hidden&&!loading&&!error&&!refreshError&&!refreshPaused&&
    replay===null&&!requested.start&&!requested.end&&pane.appearance.last_value&&dataFor.current===liveIdentity
    ? countdownBounds(data,lastCandle,streamEnabled ? streamFrame?.state : undefined) : undefined;
  const openTimeZone=useCallback(()=>setTimeZoneOpen(true),[]);
  const prevCandle=displayedIndex!==undefined&&displayedIndex>0?rows[displayedIndex-1]:null;
  const dividends=useMemo(()=>chartDividends(rows,data,replay!==null),[rows,data,replay!==null]);
  useEffect(()=>{
    const series=mainSeries.current,c=chart.current;
    if(!c||!series||!dividends.length)return;
    const plugin=createSeriesMarkers(series,dividends.map(event=>({time:event.time as UTCTimestamp,
      position:'belowBar',shape:'circle',color:'#7a9fe0',text:'D',id:'dividend-'+event.date})),{autoScale:false});
    return()=>{if(chart.current===c)plugin.detach();};
  },[dividends,chartEpoch]);
  const ohlcChange=useMemo(()=>{
    if(!displayed||!prevCandle||typeof prevCandle.close!=='number'||!Number.isFinite(prevCandle.close)||prevCandle.close<=0)return null;
    const diff=displayed.close-prevCandle.close;
    const pct=(diff/prevCandle.close)*100;
    const diffSign=diff>0?'+':diff<0?'-':'';
    const pctSign=pct>0?'+':pct<0?'-':'';
    return {
      diff,
      pct,
      positive:diff>0,
      negative:diff<0,
      zero:diff===0,
      text:`${diffSign}${formatActualPrice(Math.abs(diff))} (${pctSign}${Math.abs(pct).toFixed(2)}%)`
    };
  },[displayed,prevCandle,formatActualPrice]);
  const bottomToolbar = (singleChart || sharedFooter) && <footer className="bottom-chart-toolbar" data-pane={pane.id}>
    <div className="range-toolbar">
      {['1D','5D','1M','3M','6M','YTD','1Y','5Y','ALL'].map(value=><button key={value} aria-label={`Range ${value} pane ${pane.id}`}
        className={range===value||value==='ALL'&&range==='MAX'?'selected':''} disabled={replay!==null} onClick={()=>selectRange(value)}>{value}</button>)}
      <button aria-label={`Custom range pane ${pane.id}`} className={custom?'selected':''} disabled={replay!==null} onClick={()=>setCustom(!custom)}>Custom</button>
      <details className="go-date">
        <summary title="Go to a date in fetched candles">Go to</summary>
        <div><input aria-label={`Go to date pane ${pane.id}`} type="date" value={goDate} onChange={e=>setGoDate(e.target.value)}/>
          <button onClick={goTo}>Go</button></div>
      </details>
    </div>
    <span className="grow"/>
    {refreshVisible&&!hidden&&<ChartClock id={pane.id} zone={preferredZone} onOpen={openTimeZone}/>}
    <PriceScaleControls id={pane.id} scale={pane.scale} onChange={scale=>onChange({scale})} onReset={resetChart}/>
  </footer>;
  const studyActions={
    onLocalVisibility:(id:string)=>onChange({local_studies:pane.local_studies?.map(item=>item.id===id?{...item,visible:!item.visible}:item)}),
    onLocalRemove:(id:string)=>onChange({local_studies:pane.local_studies?.filter(item=>item.id!==id)}),
    onLocalSettings:openLocalStudy,
    volume:overlayVolume?{instance:overlayVolume,value:displayedVolume,color:volumeColor?.slice(0,7),stale:volumeStale,
      onChange:(instance:typeof overlayVolume|null)=>onChange(volumeInstancePatch(instance)),onSettings:()=>setEditVolume(true)}:undefined,
    onVisibility:(id:string)=>onChange({indicators:pane.indicators.map(i=>i.id===id?{...i,visible:!i.visible}:i)}),
    onSettings:setEditIndicator,
    onRemove:(id:string)=>onChange({indicators:pane.indicators.filter(i=>i.id!==id)}),
  };
  return <section className={`chart-pane ${active?'active':''}`} data-testid={`pane-${pane.id}`} data-drawing-active={active&&tool!=='cursor'} hidden={hidden} data-maximized={expanded} onPointerDown={onActive}>
    {dock&&panel&&createPortal(<InspectionDock tab={panel} onTab={onPanel} onClose={onClosePanel}>
      {panel==='tree'?<ObjectTree pane={pane} selected={drawing.selected} onDrawing={drawing.objectAction}
      {...studyActions}/>:<ChartDataWindow pane={pane} values={legendValues} volumeInfo={volumeInfo}
      references={inspectionReferences} current={{
        pane:pane.id,instrument:instrumentKey,interval:pane.timeframe,zone:displayZone,precision:data?.precision??precision,
        currency:data?.currency||pane.currency||'',candle:legendCandle,previous:prevCandle,source:data?.source||'',
        stale:!!data?.stale||!!refreshError,hovered:crosshairTime!==null,replay:replay!==null,
        dividend:legendCandle?dividends.filter(event=>event.time===legendCandle.time):[],
      }}/>}
    </InspectionDock>,dock)}
    <ChartToolbar singleChart={singleChart} pane={pane} expanded={expanded} onSearch={onSearch} onChange={onChange} onExpand={onExpand}/>
    <div className="chart-scroll" ref={viewport} tabIndex={0} aria-label={`Chart studies viewport ${pane.id}`}><div className="chart-surface" style={{height:workspace.height||'100%'}} onPointerLeave={()=>{
      cursorPrice.current=null;
      setCrosshairTime(null);
      if(syncCrosshair&&active)window.dispatchEvent(new CustomEvent('terminal-sync',{detail:{id:pane.id,time:null}}));
      if(priceAlertButton.current)priceAlertButton.current.hidden=true;
    }}>
    <div className="chart-legend"><div className="legend-title"><CandlestickChart className="legend-symbol" size={13}/><strong className="legend-symbol">{pane.kind==='index'?pane.name:symbolLabel(pane.symbol)}</strong><span><span className="legend-timeframe">{pane.timeframe} · </span>{marketIdentity(pane)} · {data?.currency||pane.currency||"Currency unconfirmed"}</span>{pane.recovered_interval&&<span className="demo-mini">Saved interval {pane.recovered_interval} unavailable · select an interval</span>}{advancedInterval&&data?.interval===pane.timeframe&&<span className="demo-mini" title={data.notice}>{data.interval_mode} · {data.source_interval} source · Historical only{displayed?.partial?' · Partial':''}</span>}{rangeBars&&<span className="demo-mini" title="Calculated from completed provider closes. Filled bars are complete. Dashed outlines show unfinished ranges. Each group shares one provider timestamp.">Range Bars · Close · {rangeSize} · Provider time{rangeBars.awaitingClose?' · Awaiting close':''}</span>}{pointFigure&&<span className="demo-mini" title="Completed provider closes add X or O boxes at their source timestamps. A logical column can span several candles.">Point &amp; Figure · Close · {boxSize} × {reversalBoxes} · Provider time{pointFigure.awaitingClose?' · Awaiting close':''}</span>}{kagi&&<span className="demo-mini" title="Calculated from completed candle closes on the provider time axis. Thick and thin lines track crossings of previous shoulders and waists.">Kagi · Close · {reversal} · Provider time{kagi.awaitingClose?' · Awaiting close':''}</span>}{renko&&<span className="demo-mini" title="Calculated from completed provider closes. Bricks share the source candle’s time. OHLC, studies and drawings use provider prices.">Renko · Close · {brickSize} · Provider time</span>}{(pane.chart_type==='heikin-ashi'||pane.chart_type==='line-break')&&<span className="demo-mini" title="Chart shape is calculated. Header, drawings and indicators use provider candles.">Calculated chart</span>}{replay!==null&&<span className="demo-mini">Replay</span>}{(data?.stale||refreshError)&&<span className="chart-stale" title={refreshError||data?.provider_error?.message||data?.notice}>Stale</span>}{pane.kind==='future'&&<span className="demo-mini" title={data?.contract||pane.contract}>{(data?.contract||pane.contract||'').startsWith('continuous')?'CONTINUOUS · NOT AN EXPIRY':'EXPIRING FUTURE'}</span>}</div><div className="ohlc">{displayed?<>{['open','high','low','close'].map((key,i)=><span key={key}>{['O','H','L','C'][i]} <b className={displayed.close>=displayed.open?'positive':'negative'}>{formatActualPrice(displayed[key as 'open'])}</b></span>)}{ohlcChange&&<span className={`ohlc-change-metric ${ohlcChange.positive?'positive':ohlcChange.negative?'negative':'neutral'}`} data-testid={`ohlc-change-${pane.id}`}>{ohlcChange.text}</span>}</>:<span>{loading?'Fetching history…':'No candles'}</span>}</div><div className="studies-legend">
      <StudyLegend id={pane.id} indicators={pane.indicators.filter(i=>visibleOnInterval(i,pane.timeframe))} values={legendValues}
        volumeInfo={volumeInfo} referenceLabels={referenceLabels} globallyHidden={!!pane.indicators_hidden}
        paneStudyIds={workspace.headers.map(header=>header.id)} localStudies={pane.local_studies?.filter(i=>visibleOnInterval(i,pane.timeframe))}
        {...studyActions} volume={visibleOnInterval(volumeConfig,pane.timeframe)?studyActions.volume:undefined}/>
      <div className="study-legend-meta">
        {pane.indicators.some(i=>i.visible&&isVolume(i.kind))&&!pane.indicators_hidden&&
          <small data-testid={`volume-source-units-${pane.id}`}>Volume input · {volumeInfo.volume_unit}</small>}
      </div>
    </div></div>
    <div className="chart-canvas" data-history-symbol={data?.canonical_id} data-history-interval={data?.interval} data-history-stale={!!data?.stale||!!refreshError} ref={container} data-chart-instance={chartIdentity.current} data-study-ms={studyTiming.current.toFixed(3)} data-study-count={computed.series.length} data-study-series={studySeriesSummary} data-crosshair-time={legendCandle?.time}/>
    {active&&tool==='cursor'&&pane.appearance.crosshair&&replay===null&&
      <button ref={priceAlertButton} hidden className="crosshair-alert" aria-label={`Create alert at cursor price pane ${pane.id}`}
        title="Create a local alert at the chart cursor price" onClick={()=>{
          if(cursorPrice.current!==null)onAlert(cursorPrice.current);
        }}><BellPlus size={14}/></button>}
    {countdown&&lastCandle&&<CandleCountdown id={pane.id} chart={chart} series={mainSeries}
      generation={chartEpoch} price={lastCandle.close} bounds={countdown}/>}
    <StudyPaneControls values={legendValues} volumeInfo={volumeInfo} referenceLabels={referenceLabels} layer={workspace.headerLayer} rows={workspace.headers} pane={pane} onChange={onChange} onSettings={id=>{
      const script=pane.local_studies?.find(item=>item.id===id);
      if(script)openLocalStudy(script);
      else setEditIndicator(pane.indicators.find(i=>i.id===id)??null);
    }}/></div></div>{rangeBars?.error&&<div className="chart-overlay" role="alert">{rangeBars.error}</div>}{pointFigure?.error&&<div className="chart-overlay" role="alert">{pointFigure.error}</div>}{kagi?.error&&<div className="chart-overlay" role="alert">{kagi.error}</div>}{renko?.error&&<div className="chart-overlay" role="alert">{renko.error}</div>}{renko?.awaitingClose&&<div className="chart-overlay chart-loading" role="status">Renko is waiting for a confirmed candle close.</div>}{renko&&!renko.awaitingClose&&!renko.error&&!renko.count&&rows.length>0&&<div className="chart-overlay chart-loading" role="status">Waiting for a completed close to cross a brick threshold.</div>}{loading&&<div className="chart-overlay chart-loading" role="status" data-testid={`chart-loading-${pane.id}`}><RefreshCw size={14} className="spin"/> {waiting?'Waiting for provider…':'Loading chart…'}</div>}{error&&<div className={`chart-overlay error ${data?'chart-cached-error':''}`} role="status" data-testid={legacyCrypto(pane)?`legacy-migration-${pane.id}`:`chart-error-${pane.id}`}><strong>{legacyCrypto(pane)?'Migration required':data?'Showing cached data':failure?failureTitle(failure):'Unsupported instrument'}</strong><p>{legacyCrypto(pane)?legacyMessage:error}</p><div className="connection-actions">{legacyCrypto(pane)?<><button onClick={()=>onMigration(true)}>Choose Hyperliquid Market</button><button onClick={()=>onMigration(false)}>Open Migration</button></>:<>{(!failure||failure.retryable)&&<button disabled={loading||retryClock<retryUntil} onClick={doRefresh}>Retry{retryClock<retryUntil?` (${Math.ceil((retryUntil-retryClock)/1000)}s)`:null}</button>}<button onClick={onSearch}>Change Symbol</button></>}{pane.kind==='equity'&&pane.exchange==='NSE'&&<button onClick={importNSE}><Upload size={13}/> Select official NSE files</button>}</div></div>}
    {!advancedInterval&&stream.enabled&&pane.provider==='hyperliquid'&&<div className="stream-status" data-testid={`stream-status-${pane.id}`} data-state={replay!==null?'replay':!streamEnabled?'paused':streamFrame?.state||stream.state}>{replay!==null?'Live updates paused during replay':!streamEnabled?'Live updates paused':(streamFrame?.candle_gap?streamFrame.error:streamLabel(streamFrame?.state||stream.state))}{streamEnabled&&replay===null&&streamFrame?.received_at?` · ${new Date(streamFrame.received_at*1000).toLocaleTimeString()}`:''}</div>}
    <div className="history-meta" style={{display:'none'}} aria-hidden="true" title={data?`${data.source} · ${data.first_available} to ${data.last_available} · ${data.returned} bars · ${data.notice}`:undefined}>{data?`${data.source} · ${data.first_available} → ${data.last_available} · ${data.returned.toLocaleString()} bars · ${data.stale?'Cached / stale · Showing cached data':data.cached?'memory cache':'retrieved'} · Updated at ${new Date(data.fetched_at*1000).toLocaleTimeString('en-IN',{timeZone:chartZone})} ${chartZone}${data.actions.length?' · '+data.actions.length+' corporate actions':''}`:'History stored in memory only'}{data&&!data.candles.length&&<b> · No candles in this range</b>}{data&&<span data-testid={`chart-update-status-${pane.id}`} className={refreshError?'chart-refresh-error':''}> · {replay!==null?'Refresh paused in replay':refreshPaused||!refreshVisible?'Refresh paused · last candle '+new Date((rows.at(-1)?.time||0)*1000).toLocaleString('en-IN',{timeZone:displayZone}):refreshError?'Stale · Showing cached data · '+refreshError:refreshing?`Checking ${data.source}…`:'Last candle '+new Date((rows.at(-1)?.time||0)*1000).toLocaleString('en-IN',{timeZone:displayZone})}</span>}{data&&(data.stale||refreshError)&&<button disabled={refreshing||retryClock<retryUntil} onClick={doRefresh}>Retry chart</button>}</div>
    {replay!==null&&data&&<ReplayControls timezone={calendarZone} rows={replayRows.current||[]} position={replay} playing={playing} speed={speed} onPosition={setReplay} onPlaying={setPlaying} onSpeed={setSpeed} onClose={exitReplay}/>}
    {singleChart ? bottomToolbar : sharedFooter && createPortal(bottomToolbar, sharedFooter)}
    <div className={`history-controls ${dataOpen?'open':''}`} hidden={!dataOpen}>
      <button type="button" aria-label={`Refresh pane ${pane.id}`} title="Refresh historical candles now"
        disabled={loading||refreshing||replay!==null||refreshPaused||!refreshVisible} onClick={doRefresh}>
        <RefreshCw size={12} className={loading||refreshing?'spin':''}/> Refresh
      </button>
      <label title="Automatically check visible historical candles">
        <input type="checkbox" aria-label={`Automatic refresh pane ${pane.id}`} checked={!advancedInterval && pane.auto_refresh} disabled={advancedInterval}
          onChange={event=>onChange({auto_refresh:event.target.checked})}/> Automatic refresh
      </label>
      <select aria-label={`History source pane ${pane.id}`} value={source} onChange={e=>{setSource(e.target.value as 'yahoo'|'nse'|'hyperliquid');setAdjusted(false);}}>{pane.provider==='hyperliquid'?<option value="hyperliquid">Hyperliquid historical REST</option>:<option value="yahoo">Yahoo Finance</option>}{pane.kind==='equity'&&pane.exchange==='NSE'&&<option value="nse">Official NSE files</option>}</select><label><input type="checkbox" aria-label={`Auto-follow latest pane ${pane.id}`} checked={pane.auto_follow} onChange={e=>onChange({auto_follow:e.target.checked})}/> Follow latest edge</label><label title="Adjust OHLC by Yahoo Adj Close / Close; dividends and splits may affect historical comparisons"><input aria-label={`Adjusted prices pane ${pane.id}`} type="checkbox" checked={adjusted} disabled={source!=='yahoo'} onChange={e=>setAdjusted(e.target.checked)}/> Adjusted</label>{pane.kind==='equity'&&pane.exchange==='NSE'&&<button aria-label={`Import NSE history pane ${pane.id}`} onClick={importNSE}><Upload size={12}/> NSE files</button>}{data&&<details><summary>Data details</summary><div className="chart-source-detail"><p data-testid={`chart-provenance-${pane.id}`}>Source · {data.source} · {data.returned.toLocaleString()} bars · Retrieved {new Date(data.fetched_at*1000).toLocaleString('en-IN',{timeZone:displayZone})}{data.stale||refreshError?' · Stale':''}</p>{advancedInterval&&<p>{pane.timeframe} · {data.source_interval} source · {data.first_available} to {data.last_available} · {data.candles.filter(row=>row.partial || row.complete===false).length} partial bars · Manual refresh</p>}<p>{pane.provider==='hyperliquid'?'Historical candles and live updates have separate timestamps. ':'Historical data can be delayed. '}{streamFrame?.error||stream.error?((streamFrame?.error||stream.error)+'. '):''}{data.contract&&data.contract+". "}{data.notice}{computed.warnings.length>0&&' '+computed.warnings.join(' ')}</p><p>{data.actions.filter(a=>a.split!==0).map(a=>`${a.date}: split ${a.split}`).join(' · ')||'No split events supplied.'}</p></div></details>}
      <button type="button" aria-label={`Close chart data pane ${pane.id}`} title="Close chart data" onClick={()=>setDataOpen(false)}><X size={14}/></button>
    </div>
    {data?.notice&&<div className="data-notice" style={{display:'none'}} aria-hidden="true" title={data.notice}>{data.lookback_days?`Yahoo intraday request period: ${data.lookback_days}d. `:''}{data.notice.includes('Requested dates extend')?'Selected dates exceed available history. ':''}{data.candles.some(r=>r.partial)?'Some session bars are partial. ':''}</div>}
    {computed.warnings.length>0&&<div className="indicator-warning" title={computed.warnings.join(' ')}>{computed.warnings[0]}</div>}
    {drawing.selected&&(pane.drawing_sets[drawingStorageKey(pane)]||[]).find(d=>d.id===drawing.selected)?.kind==='horizontal'&&<button className="alert-from-line" aria-label={`Create alert from horizontal line pane ${pane.id}`} onClick={()=>onAlert((pane.drawing_sets[drawingStorageKey(pane)]||[]).find(d=>d.id===drawing.selected)?.anchors[0].price)}>Alert from selected price line</button>}{drawing.selected&&!pane.drawings_locked&&<div className="selected-drawing-controls"><button aria-label={`Edit selected drawing pane ${pane.id}`} onClick={drawing.edit}>Edit drawing</button><button aria-label={`Delete selected drawing pane ${pane.id}`} onClick={()=>drawing.command('delete')}>Delete</button></div>}{drawing.editor}{drawing.library}{drawing.confirmation}{drawing.placement&&<div className="drawing-placement-notice">{drawing.placement}{drawing.variable&&<button onClick={drawing.finish}>{tool==='polyline'?'Finish polyline':'Finish drawing'}</button>}</div>}{drawing.notice&&<div className="range-notice">{drawing.notice}<button onClick={drawing.clearNotice}>Dismiss</button></div>}
    {timeZoneOpen&&<ChartTimeZone value={pane.display_timezone??null} instrumentZone={chartZone} daily={daily}
      onClose={()=>setTimeZoneOpen(false)} onApply={display_timezone=>{
        onChange({display_timezone});
        setTimeZoneOpen(false);
      }}/>}
    {appearanceOpen&&<ChartSettings pane={pane} theme={theme} onChange={onChange} onClose={()=>setAppearanceOpen(false)}/>}
    {pendingRecipe&&<RecipeSettingsDialog item={pendingRecipe}
      source={'script_id' in pendingRecipe?pineScripts?.find(script=>script.id===pendingRecipe.script_id)?.revisions.at(-1)?.source:undefined}
      outputs={pendingRecipe.visible&&!pane.indicators_hidden?calculated.series.filter(s=>s.id===pendingRecipe.id):
        'recipe' in pendingRecipe?recipeSeries([],[{...pendingRecipe,visible:true}]):pineSeries([],[{...pendingRecipe,visible:true}],pineScripts??[])}
      onEditor={()=>{if('script_id' in pendingRecipe){setRecipeId(null);onScriptEdit?.(pendingRecipe.script_id)}}}
      onClose={()=>setRecipeId(null)} onSave={updated=>{
        onChange({local_studies:pane.local_studies?.map(item=>item.id===updated.id?updated:item)});
        setRecipeId(null);
      }}/>}
    {editVolume&&<VolumeSettingsDialog value={volumeConfig} theme={theme}
      onClose={()=>setEditVolume(false)} onSave={volume_settings=>onChange({volume_settings})}/>}
    {editIndicator&&<IndicatorSettingsDialog value={editIndicator} onClose={()=>setEditIndicator(null)} onSave={i=>onChange({indicators:pane.indicators.map(old=>old.id===i.id?i:old)})}/>}
    {custom&&(singleChart||sharedFooter)&&<div className="custom-range"><input type="date" aria-label="Range start" value={dates.start} onChange={e=>setDates({...dates,start:e.target.value})}/><span>to</span><input type="date" aria-label="Range end" value={dates.end} onChange={e=>setDates({...dates,end:e.target.value})}/><button onClick={applyCustom}>Apply</button><button onClick={()=>setCustom(false)}><X size={13}/></button></div>}
    {rangeNotice&&<div className="range-notice">{rangeNotice}<button aria-label="Dismiss range notice" onClick={()=>setRangeNotice('')}><X size={12}/></button></div>}
  </section>;
},(a,b)=>Object.keys(a).every(k=>typeof a[k as keyof typeof a]==='function'||a[k as keyof typeof a]===b[k as keyof typeof b]));
