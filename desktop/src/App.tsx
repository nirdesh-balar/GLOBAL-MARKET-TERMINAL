import {DrawingPresetLibrary} from './drawings/DrawingPresets';
import {StudyDefaults} from './components/StudyDefaults';
import type {InspectionTab} from './components/InspectionDock';
import {frames} from './charts/TimeframeSelector';
import {hasChartPopup, isEditingText} from './charts/keyboardTarget';
import {useChartRestoreTiming} from './services/chartRestoreTiming';
import {volumeInstancePatch} from './charts/volumeIndicator';
import {PineEditor,type EditorTarget} from './studies/PineEditor';
import {programFor,type PineScript} from './studies/pineScripts';
import {compilePine} from './studies/pine';
import './reference-analysis.css';
import {legacyCrypto,type MigrationRequest} from './providers/legacy';
import {useLiveWatchlist} from './streams/watchlist';
import {ProviderStatus} from './providers/ProviderStatus';
import {useRefreshLifecycle,useRefreshPreferences,useWatchlistQuotes} from './refresh/hooks';
import type {WatchlistMutation,ImportCommit,WatchlistResult} from './watchlists/types';
import {AlertDialog} from './alerts/AlertDialog';
import {AlertsPage} from './alerts/AlertsPage';
import type {AlertSeed,AlertRow,AlertEvent} from './alerts/types';
import {ScreenerPage} from './screener/ScreenerPage';
import {GridWorkspace} from './chartGrid/GridWorkspace';
import {DEFAULT_GRID, gridCards, type GridCard, type GridInstrument, type GridPreferences} from './chartGrid/model';
import type {ScreenResult} from './screener/types';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Activity, Settings2, X } from 'lucide-react';
import { TerminalHeader,command } from './components/TerminalHeader';
import { DrawingToolbar,type DrawingTool } from './components/DrawingToolbar';
import { ChartPane } from './charts/ChartPane';
import { Search } from './components/Search';
import { Settings } from './components/Settings';
import { WorkspaceRail } from './components/WorkspaceRail';
import {indexList,useMembershipSchedule,type IndexAction,type IndexResult} from './watchlists/NiftyMembership';
import { WatchlistSidebar } from './components/WatchlistSidebar';
import { OrderFlowPanel } from './orderFlow/OrderFlowPanel';
import { IndicatorManager } from './components/IndicatorManager';
import { useFlags } from './flags/useFlags';
import { FLAG_COLORS, type FlagColor } from './flags/constants';
import './flags/flags.css';
import { api, price } from './services/api';
import type { Health, Workspace, Instrument, Pane, ChartQuote, SymbolEntry, IndicatorConfig } from './types';

function localStudyPatch(pane:Pane, local_studies:NonNullable<Pane['local_studies']>){
  const retained=new Set(local_studies.map(study=>study.id));
  const removed=new Set((pane.local_studies??[]).filter(study=>!retained.has(study.id)).map(study=>study.id));
  return {local_studies,study_layout:removed.size?Object.fromEntries(Object.entries(pane.study_layout??{}).filter(([id])=>!removed.has(id))):pane.study_layout};
}
type SearchIntent = { kind: 'chart'; paneId: string } | { kind: 'watchlist'; listId: string; name: string };

export default function App(){
  const alertReturnFocus=useRef<HTMLElement|null>(null);
  const [alertsOpen,setAlertsOpen]=useState(false),[visitedAlerts,setVisitedAlerts]=useState(false),[alertSeed,setAlertSeed]=useState<AlertSeed|null>(null),[editingAlert,setEditingAlert]=useState<AlertRow|undefined>(undefined),[alertRevision,setAlertRevision]=useState(0),[navigation,setNavigation]=useState<string|null>(null);
  const [screen,setScreen]=useState(false),[visitedScreen,setVisitedScreen]=useState(false);
  const [gridOpen,setGridOpen]=useState(false),[gridEpoch,setGridEpoch]=useState(0),[gridNotice,setGridNotice]=useState('');
  const orderFlowButton=useRef<HTMLButtonElement>(null);
  const chartsOpen=!screen&&!alertsOpen&&!gridOpen;
  const [workspaceMenuOpen,setWorkspaceMenuOpen]=useState(false);
  const workspaceMenuRef=useRef<HTMLDivElement>(null),workspaceButtonRef=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(!workspaceMenuOpen)return;
    const activeItem=workspaceMenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"][aria-current="page"]');
    const firstItem=workspaceMenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]');
    (activeItem||firstItem)?.focus();
    const handlePointerDown=(e:PointerEvent)=>{
      if(workspaceMenuRef.current&&!workspaceMenuRef.current.contains(e.target as Node)){
        setWorkspaceMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown',handlePointerDown);
    return()=>document.removeEventListener('pointerdown',handlePointerDown);
  },[workspaceMenuOpen]);
  const navigateToCharts=()=>{setScreen(false);setAlertsOpen(false);setGridOpen(false);setWorkspaceMenuOpen(false);workspaceButtonRef.current?.focus();};
  const navigateToScreener=()=>{setScreen(true);setAlertsOpen(false);setGridOpen(false);setVisitedScreen(true);setWorkspaceMenuOpen(false);workspaceButtonRef.current?.focus();};
  const navigateToAlerts=()=>{setAlertsOpen(true);setScreen(false);setGridOpen(false);setVisitedAlerts(true);setWorkspaceMenuOpen(false);workspaceButtonRef.current?.focus();};
  const navigateToGrid=()=>{setGridOpen(true);setScreen(false);setAlertsOpen(false);setWorkspaceMenuOpen(false);workspaceButtonRef.current?.focus();};
  const handleWorkspaceMenuKeyDown=(e:React.KeyboardEvent<HTMLDivElement>)=>{
    const items=workspaceMenuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
    if(!items||items.length===0)return;
    const itemArray=Array.from(items);
    const currentIndex=itemArray.indexOf(document.activeElement as HTMLButtonElement);
    if(e.key==='ArrowDown'){
      e.preventDefault();
      const nextIndex=currentIndex===-1?0:(currentIndex+1)%itemArray.length;
      itemArray[nextIndex]?.focus();
    }else if(e.key==='ArrowUp'){
      e.preventDefault();
      const prevIndex=currentIndex===-1?itemArray.length-1:(currentIndex-1+itemArray.length)%itemArray.length;
      itemArray[prevIndex]?.focus();
    }else if(e.key==='Home'){
      e.preventDefault();
      itemArray[0]?.focus();
    }else if(e.key==='End'){
      e.preventDefault();
      itemArray[itemArray.length-1]?.focus();
    }else if(e.key==='Escape'){
      e.preventDefault();
      e.stopPropagation();
      setWorkspaceMenuOpen(false);
      workspaceButtonRef.current?.focus();
    }else if(e.key==='Tab'){
      setWorkspaceMenuOpen(false);
    }
  };
  const handleWorkspaceButtonKeyDown=(e:React.KeyboardEvent<HTMLButtonElement>)=>{
    if(e.key==='ArrowDown'||e.key==='Enter'||e.key===' '){
      e.preventDefault();
      setWorkspaceMenuOpen(true);
    }
  };
  const [volumes,setVolumes]=useState<Record<string,{key:string;available:boolean}>>({});const onVolume=useCallback((id:string,key:string,available:boolean)=>setVolumes(old=>old[id]?.key===key&&old[id].available===available?old:{...old,[id]:{key,available}}),[]);
  const [migrationRequest,setMigrationRequest]=useState<MigrationRequest>();
  const migration=(row:SymbolEntry,choose=false,candidate?:string)=>setMigrationRequest({nonce:Date.now(),symbol:row.symbol,identity:row.canonical_id||row.instrument_id||undefined,choose,candidate});
  const [tool,setTool]=useState<DrawingTool>('cursor');const [toolOptions,setToolOptions]=useState({magnet:false,locked:false,hidden:false});
  const [indices,setIndices]=useState<Instrument[]>([]);const [indicatorPane,setIndicatorPane]=useState<string|null>(null);
  const [workspace,setWorkspace]=useState<Workspace|null>(null);const [health,setHealth]=useState<Health|null>(null);const [error,setError]=useState('');const [active,setActive]=useState('0');const [expanded,setExpanded]=useState<string|null>(null);
  const [sharedFooter,setSharedFooter]=useState<HTMLDivElement|null>(null);
  const chartRestore = useChartRestoreTiming(workspace?.layout ?? 0, chartsOpen && !expanded);
  const [inspectionOpen,setInspectionOpen]=useState(false);
  const [inspectionTab,setInspectionTab]=useState<InspectionTab>('tree');
  const inspectionButton=useRef<HTMLButtonElement>(null);
  const [dockHost,setDockHost]=useState<HTMLDivElement|null>(null);
  const [orderFlowOpen,setOrderFlowOpen]=useState(false);
  const [editor,setEditor]=useState<EditorTarget|null>(null);
  const [search,setSearch]=useState<SearchIntent|null>(null);
  const openChartSearch=useCallback((paneId:string)=>setSearch({kind:'chart',paneId}),[]);
  const closeSearch=useCallback((intent?:SearchIntent)=>setSearch(current=>!intent||current===intent?null:current),[]);
  const [settings,setSettings]=useState(false);const [layoutMenu,setLayoutMenu]=useState(false);const [quotes,setQuotes]=useState<Record<string,ChartQuote>>({});
  const [saveReceipt,setSaveReceipt]=useState<{snapshot:Workspace|null;status:string}>({snapshot:null,status:'Preferences ready'});
  // A newly rendered workspace can precede its autosave effect. Only its own receipt applies.
  const saved=saveReceipt.snapshot===workspace?saveReceipt.status:'Saving…';
  const [focus,setFocus]=useState(false),[nativeState,setNativeState]=useState({fullscreen:false,transitioning:false});
  const refreshPreferences=useRefreshPreferences();const refreshPaused=useRefreshLifecycle();
  const flags=useFlags();
  const isColoredWatchlist=Boolean(workspace?.active_watchlist.startsWith('color:'));
  const activeColor=isColoredWatchlist?(workspace!.active_watchlist.slice(6) as FlagColor):null;
  const selectedWatchlist=isColoredWatchlist&&activeColor?{id:workspace!.active_watchlist,name:flags.aliases[activeColor]||FLAG_COLORS[activeColor]?.defaultLabel||`${activeColor} List`,items:flags.getSymbolsForColor(activeColor)}:workspace?.watchlists.find(w=>w.id===workspace.active_watchlist);
  const activePane=workspace?.panes.find(p=>p.id===active)||workspace?.panes[0];
  const activeTimeframe=activePane && frames.includes(activePane.timeframe) ? activePane.timeframe : '1d';
  const activeSymbol=activePane?.canonical_id||activePane?.instrument_id||activePane?.symbol;
  const [watchViewport,setWatchViewport]=useState<{list:string;ids:string[]}>();
  const watchRows=selectedWatchlist?.items??[];
  const scoped=watchRows.length>32;
  const viewport=scoped && watchViewport?.list===selectedWatchlist?.id ? watchViewport?.ids : undefined;
  const quoteEnabled=!!selectedWatchlist&&!!workspace?.sidebar.visible&&chartsOpen&&!focus&&!refreshPaused&&
    (!scoped||!!viewport?.length);
  const historicalQuotes=useWatchlistQuotes(selectedWatchlist?.id||'',watchRows.map(r=>r.canonical_id||r.instrument_id||r.symbol).join('|'),
    quoteEnabled,refreshPreferences.value,activeTimeframe,activeSymbol,viewport);
  const inView=new Set(viewport);
  const streamRows=scoped?watchRows.filter(r=>inView.has(r.canonical_id||r.instrument_id||r.symbol)):watchRows;
  const liveSnapshot=useLiveWatchlist(selectedWatchlist?.id||'',streamRows,quoteEnabled,historicalQuotes.snapshot,activeTimeframe);
  const watchlistQuotes={...historicalQuotes,snapshot:liveSnapshot};
  useEffect(()=>{const off=window.terminal.onWindowState(setNativeState);void window.terminal.windowControl('status').then(setNativeState).catch(e=>setError(e.message));return off;},[]);
  const nativeFullscreen=()=>void window.terminal.windowControl(nativeState.fullscreen?'exit':'enter').then(setNativeState).catch(e=>setError(e.message));
  const exitNativeFullscreen=useCallback(()=>void window.terminal.windowControl('exit').then(setNativeState).catch(e=>setError(e.message)),[]);
  const activeRef=useRef(active);activeRef.current=active;
  useEffect(()=>{const unsubscribe=window.terminal.onAlertNavigation(setNavigation);void window.terminal.notificationControl('navigation').then(id=>{if(typeof id==='string')setNavigation(id);}).catch(()=>{});return unsubscribe;},[]);
  useEffect(()=>{if(!navigation||!workspace)return;let live=true;void api<AlertEvent[]>('/api/alerts/history').then(events=>{const event=events.find(e=>e.id===navigation);if(live&&event){const id=activeRef.current;setWorkspace(w=>w?{...w,panes:w.panes.map(p=>p.id===id?{...p,...entry(event.payload.instrument),timeframe:event.payload.interval}:p)}:w);setExpanded(null);setScreen(false);setAlertsOpen(false);setGridOpen(false);}if(live)setNavigation(null);}).catch(e=>{if(live){setError(e.message);setNavigation(null);}});return()=>{live=false;};},[navigation,!!workspace]);
  const operations=useRef<Promise<unknown>>(Promise.resolve()),watchlistState=useRef<Pick<Workspace,'watchlists'|'watchlist_revision'>|null>(null);
  function enqueue<T>(work:()=>Promise<T>):Promise<T>{const task=operations.current.catch(()=>{}).then(work);operations.current=task;return task;}
  const changeWatchlists=(path:string,op:WatchlistMutation|ImportCommit)=>{
    if(savePending.current)flushWorkspace();
    return enqueue(async()=>{
      const result=await api<WatchlistResult>(path,'POST',{...op,revision:watchlistState.current?.watchlist_revision||0}).catch(async error=>{
        if ('action' in op && op.action==='reorder') {
          const latest=await api<Workspace>('/workspace');
          const lists={watchlists:latest.watchlists,watchlist_revision:latest.watchlist_revision};
          watchlistState.current=lists;
          setWorkspace(w=>{
            if (!w) return w;
            const sameList=w.active_watchlist===op.id && latest.active_watchlist===op.id;
            return {...w,...lists,sidebar:sameList ? {...w.sidebar,sort:latest.sidebar.sort} : w.sidebar};
          });
        }
        throw error;
      });
      watchlistState.current={watchlists:result.watchlists,watchlist_revision:result.watchlist_revision};
      setWorkspace(w=>{
        if(!w)return w;
        const groups={...w.sidebar.groups};
        const hidden_symbols={...w.hidden_symbols};
        if('action' in op && op.action==='duplicate'){
          const id=result.active_watchlist;
          if(result.groups[id])groups[id]=result.groups[id];
          if(result.hidden_symbols[id])hidden_symbols[id]=result.hidden_symbols[id];
        }
        if('action' in op && op.action==='delete' && op.id){
          delete groups[op.id];
          delete hidden_symbols[op.id];
        }
        const selectResult=!('action' in op)||op.action==='create'||op.action==='duplicate'||
          (op.action==='delete'&&w.active_watchlist===op.id);
        return {...w,watchlists:result.watchlists,watchlist_revision:result.watchlist_revision,
          active_watchlist:selectResult?result.active_watchlist:w.active_watchlist,
          sidebar:{...w.sidebar,groups,sort:'action' in op && op.action==='reorder' && op.manual_order && w.active_watchlist===op.id ? 'manual' : w.sidebar.sort},hidden_symbols};
      });
      return result;
    });
  };
  const mutateWatchlist=(op:WatchlistMutation)=>changeWatchlists('/api/watchlists/mutate',op);
  const importWatchlist=(op:ImportCommit)=>changeWatchlists('/api/watchlists/import/commit',op);
  const [scheduleVersion,reschedule]=useState(0);
  const membership=async(op:IndexAction)=>{
    // Download outside the workspace save queue. Only the atomic application of
    // a validated publication is serialized with local edits.
    const manual=op.action==='sync';
    let outcome:string|undefined;
    if(op.action==='background'&&!navigator.onLine){
      op={action:'preview'};
      outcome='offline';
    }
    if(health?.nifty_delivery&&(op.action==='background'||manual)){
      outcome=navigator.onLine ? (await api<{outcome:string}>('/api/watchlists/nifty','POST',{
        action:'check',revision:0,manual
      })).outcome : 'offline';
    }
    // Even an unavailable feed must not block a locally scheduled effective date.
    if(manual)op={action:'background'};
    if(op.action!=='preview'&&savePending.current)flushWorkspace();
    return enqueue(async()=>{
      const revision=watchlistState.current?.watchlist_revision??0;
      const result=await api<IndexResult>('/api/watchlists/nifty','POST',{...op,revision});
      result.delivery.outcome=outcome;
      if(manual||op.action==='auto'||op.action==='restore')reschedule(v=>v+1);
      if(op.action==='preview'||result.watchlist_revision===revision)return result;
      const lists={watchlists:result.watchlists,watchlist_revision:result.watchlist_revision};
      watchlistState.current=lists;
      setWorkspace(w=>{
        if(!w||w.watchlist_revision>result.watchlist_revision)return w;
        const replace=result.replaced||op.action==='migrate'||op.action==='rollback';
        const active=replace||(!w.active_watchlist.startsWith('color:')&&!lists.watchlists.some(v=>v.id===w.active_watchlist))
          ? result.active_watchlist : w.active_watchlist;
        return {...w,...lists,active_watchlist:active,
          watchlist:replace?result.watchlist:w.watchlist,
          sidebar:replace?{...w.sidebar,groups:result.groups}:w.sidebar,
          hidden_symbols:replace?result.hidden_symbols:w.hidden_symbols};
      });
      return result;
    });
  };
  const indexWarning=useMembershipSchedule(!!workspace&&(!!health?.nifty_delivery||workspace.watchlists.some(x=>indexList(x.id))),
    membership,scheduleVersion,!!health?.nifty_delivery,health?.nifty_private_revision);
  const savePending=useRef<Workspace|null>(null),saveRunning=useRef(false),saveTimeout=useRef<ReturnType<typeof setTimeout>|null>(null);
  // Each immutable workspace object identifies one edit generation. Only a committed
  // generation whose write completed (or which came from the backend) can own a read.
  const committed=useRef<Workspace|null>(null), durable=useRef<Workspace|null>(null);
  type Refresh = {revision:number};
  const wanted=useRef<Refresh|undefined>(undefined), applied=useRef<Refresh|undefined>(undefined), reading=useRef<Refresh|undefined>(undefined);
  const received=useRef(new WeakMap<Workspace,Refresh>());
  const healthSequence=useRef(0), latestHealth=useRef(0);
  useLayoutEffect(()=>{
    committed.current=workspace;
    if(!workspace)return;
    const owner=received.current.get(workspace);
    if(!owner)return;
    const initial=!applied.current;
    applied.current=owner;
    durable.current=workspace;
    watchlistState.current={watchlists:workspace.watchlists,watchlist_revision:workspace.watchlist_revision};
    setSaveReceipt({snapshot:workspace,status:initial?'Preferences ready':'Saved locally'});
  },[workspace]);

  const reconcile=useCallback(async()=>{
    const owner=wanted.current, base=committed.current;
    if(!owner||owner===applied.current||owner===reading.current||!base||
        base!==durable.current||savePending.current||saveRunning.current)return;
    reading.current=owner;
    try{
      const next=await api<Workspace>('/workspace');
      if(owner!==wanted.current||base!==committed.current||savePending.current||saveRunning.current)return;
      received.current.set(next,owner);
      // Include edits queued by React but not yet committed when the response arrived.
      setWorkspace(current=>current===base?next:current);
    }catch(error){
      if(owner===wanted.current)setError((error as Error).message);
    }finally{
      if(reading.current===owner)reading.current=undefined;
    }
  },[]);
  const refreshHealth=useCallback(async()=>{
    const sequence=++healthSequence.current;
    try{
      const h=await api<Health>('/health');
      const indices=await api<Instrument[]>('/api/indices');
      if(sequence<latestHealth.current)return;
      latestHealth.current=sequence;
      setHealth(h);
      setIndices(indices);
      if(wanted.current?.revision!==h.catalogue.updated)wanted.current={revision:h.catalogue.updated};
      await reconcile();
    }catch(error){if(sequence>=latestHealth.current)setError((error as Error).message);}
  },[reconcile]);
  useEffect(()=>{
    let alive=true;
    let poll:ReturnType<typeof setInterval>;
    Promise.all([api<Health>('/health'),api<Workspace>('/workspace'),api<Instrument[]>('/api/indices')]).then(([h,w,i])=>{
      if(!alive)return;
      const owner={revision:h.catalogue.updated};
      wanted.current=owner;
      received.current.set(w,owner);
      setHealth(h);
      setIndices(i);
      setWorkspace(w);
    }).catch(error=>{if(alive)setError(error.message);}).finally(()=>{
      if(alive)poll=setInterval(refreshHealth,3000);
    });
    return()=>{alive=false;clearInterval(poll);wanted.current=undefined;latestHealth.current=++healthSequence.current;};
  },[refreshHealth]);
  const flushWorkspace=()=>{
    if(saveRunning.current||!savePending.current)return;
    saveRunning.current=true;
    void enqueue(async()=>{
      try{
        while(savePending.current){
          const next=savePending.current;
          savePending.current=null;
          try{
            const lists=watchlistState.current||next;
            const activeWatchlist=next.active_watchlist.startsWith('color:')||
              lists.watchlists.some(list=>list.id===next.active_watchlist)?next.active_watchlist:lists.watchlists[0]?.id||'';
            const grid=next.chart_grid||DEFAULT_GRID;
            const chart_grid={...grid,cards:grid.cards.map(({instrument,...card})=>card)};
            const result=await api<{saved:boolean;watchlist_revision:number}>('/workspace','PUT',{...next,...lists,active_watchlist:activeWatchlist,chart_grid});
            if(result?.saved!==true||!Number.isSafeInteger(result.watchlist_revision)||
               result.watchlist_revision<lists.watchlist_revision)throw new Error('Workspace save was not acknowledged.');
            if(watchlistState.current)watchlistState.current.watchlist_revision=result.watchlist_revision;
            durable.current=next;
            if(!savePending.current)setSaveReceipt({snapshot:next,status:'Saved locally'});
          }catch(error){
            if(!savePending.current)setSaveReceipt({snapshot:next,status:'Save failed'});
            setError((error as Error).message);
          }
        }
      }finally{saveRunning.current=false;}
    });
  };
  const requestWorkspaceSave=(next:Workspace,delay:number)=>{
    savePending.current=next;
    setSaveReceipt({snapshot:next,status:'Saving…'});
    if(saveTimeout.current)clearTimeout(saveTimeout.current);
    saveTimeout.current=null;
    if(delay===0)flushWorkspace();
    else saveTimeout.current=setTimeout(flushWorkspace,delay);
  };
  useLayoutEffect(()=>{
    if(!workspace)return;
    if(received.current.has(workspace))return;
    requestWorkspaceSave(workspace,250);
    return()=>{if(saveTimeout.current)clearTimeout(saveTimeout.current);};
  },[workspace]);
  useLayoutEffect(()=>window.terminal.onWorkspaceFlush(async()=>{
    // The shared operation queue serializes watchlist mutations and saves. Join
    // the running write and any newer committed edit without retrying failures.
    for(;;){
      if(saveTimeout.current!==null)clearTimeout(saveTimeout.current);
      saveTimeout.current=null;
      flushWorkspace();
      const tail=operations.current;
      await tail.catch(()=>{});
      if(tail===operations.current&&!savePending.current&&!saveRunning.current)
        return durable.current===committed.current;
    }
  }),[]);
  useEffect(()=>{const handle=(e:KeyboardEvent)=>{if(!chartsOpen||alertSeed)return;const input=isEditingText(e.target);const modal=!!document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"]');if(e.key==='Escape'){if(workspaceMenuOpen){setWorkspaceMenuOpen(false);workspaceButtonRef.current?.focus();return;}if(modal){closeSearch();setSettings(false);setIndicatorPane(null);return;}if(layoutMenu){setLayoutMenu(false);return;}if(tool!=='cursor'){setTool('cursor');return;}if(focus){setFocus(false);return;}if(expanded){setExpanded(null);return;}if(nativeState.fullscreen)exitNativeFullscreen();return;}if(input||hasChartPopup())return;if((e.metaKey||e.ctrlKey)&&e.key==='k'){e.preventDefault();openChartSearch(active);}if(!e.metaKey&&!e.ctrlKey&&!e.altKey){if(e.key==='f'){setExpanded(v=>v===active?null:active);}if(e.key==='i'){setIndicatorPane(active);}}};window.addEventListener('keydown',handle);return()=>window.removeEventListener('keydown',handle);},[active,chartsOpen,alertSeed,expanded,focus,nativeState.fullscreen,layoutMenu,tool,closeSearch,openChartSearch,exitNativeFullscreen]);
  const updatePane=(id:string,value:Partial<Pane>)=>setWorkspace(w=>w?{...w,panes:w.panes.map(p=>p.id===id?{...p,...(value.timeframe ? {recovered_interval:null} : {}),...value,...(value.local_studies?localStudyPatch(p,value.local_studies):{})}:p)}:w);
  const entry=(row:Instrument|SymbolEntry):SymbolEntry=>({symbol:row.symbol,token:row.token,instrument_id:(row as Instrument).id||(row as SymbolEntry).instrument_id,kind:row.kind,name:row.name,exchange:row.exchange,canonical_id:row.canonical_id,provider:row.provider,category:row.category,country:row.country,currency:row.currency,timezone:row.timezone,calendar:row.calendar,precision:row.precision,contract:row.contract,market_type:row.market_type,native_id:row.native_id,base_asset:row.base_asset,quote_asset:row.quote_asset,identity_version:row.identity_version,legacy_unresolved:row.legacy_unresolved,native_mapping:row.native_mapping,size_decimals:row.size_decimals,trading_availability:row.trading_availability,verified_at:row.verified_at});
  const addSearchResult = async (listId: string, row: Instrument|SymbolEntry) => {
    const id = row.canonical_id || ('id' in row ? row.id : row.instrument_id) || row.token;
    if (listId.startsWith('color:')) {
      await flags.assignFlag(row, listId.slice(6) as FlagColor);
      return;
    }
    const list = watchlistState.current?.watchlists.find(item => item.id === listId);
    if (!list) throw new Error('Watchlist no longer exists');
    if (!list.items.some(item => (item.canonical_id || item.instrument_id || item.symbol) === id)) {
      await mutateWatchlist({ action:'add', id:listId, instrument:id });
    }
    setWorkspace(current=>{
      const hidden = current?.hidden_symbols?.[listId];
      if (!current || !hidden?.includes(id)) return current;
      return {...current, hidden_symbols:{...current.hidden_symbols, [listId]:hidden.filter(item=>item!==id)}};
    });
  };
  const selectSearchResult = (intent: SearchIntent, row: Instrument) => {
    if (intent.kind === 'watchlist') {
      void addSearchResult(intent.listId,row).then(()=>closeSearch(intent)).catch(cause=>setError((cause as Error).message));
      return;
    }
    const pane = workspace?.panes.find(p=>p.id===intent.paneId);
    if (pane && legacyCrypto(pane) && row.provider==='hyperliquid') migration(pane,true,row.canonical_id||undefined);
    else updatePane(intent.paneId,entry(row));
    closeSearch(intent);
  };
  const watch=(row:Instrument)=>{const targetId=workspace?.active_watchlist.startsWith('color:')?'favourites':workspace?.active_watchlist;const list=watchlistState.current?.watchlists.find(l=>l.id===targetId);if(!list||indexList(list.id)){setError('Create or select a custom watchlist to edit its symbols.');return;}const id=row.canonical_id||row.id;void mutateWatchlist({action:list.items.some(r=>r.canonical_id===id)?'remove':'add',id:list.id,instrument:id}).catch(e=>setError(e.message));};
  const open=(row:SymbolEntry,id:string)=>{const old=workspace?.panes.find(p=>p.id===id);if(old&&legacyCrypto(old)&&row.provider==='hyperliquid'){migration(old,true,row.canonical_id||undefined);return;}setActive(id);setExpanded(null);setWorkspace(w=>w?{...w,layout:([1,2,4,6,8] as const).find(n=>n>=Math.max(w.layout,Number(id)+1))||8,panes:w.panes.map(p=>p.id===id?{...p,...entry(row)}:p)}:w);};
  const changeGrid=useCallback((change:(current:GridPreferences)=>GridPreferences)=>{
    setWorkspace(current=>current?{...current,chart_grid:change(current.chart_grid||DEFAULT_GRID)}:current);
  },[]);
  const openGridRows=(rows:readonly GridInstrument[],source:string)=>{
    const {cards,unavailable,duplicates,excess}=gridCards(rows,workspace?.chart_grid?.timeframe||DEFAULT_GRID.timeframe);
    const issues=[
      unavailable&&unavailable+' unresolved',
      duplicates&&duplicates+' duplicate',
      excess&&excess+' over the 128-symbol limit',
    ].filter(Boolean);
    setGridNotice(issues.length?'Skipped '+issues.join(', ')+'.':'');
    changeGrid(current=>({...current,cards,source_label:source.slice(0,96)}));
    setGridEpoch(epoch=>epoch+1);
    navigateToGrid();
  };
  const openGridCardInChart=(card:GridCard)=>{
    if(!card.instrument)return;
    open(entry(card.instrument),active);updatePane(active,{timeframe:card.timeframe});navigateToCharts();
  };
  const closeAlert=()=>{setAlertSeed(null);requestAnimationFrame(()=>{
    if(alertReturnFocus.current?.isConnected)alertReturnFocus.current.focus();
    else document.querySelector<HTMLElement>(`[data-testid="pane-${active}"] .chart-scroll`)?.focus();
  });};
  const createAlert=(seed:AlertSeed)=>{
    if (seed.interval && !frames.includes(seed.interval)) {setError('Choose a standard interval to create an analytical alert.');return;}
    alertReturnFocus.current=document.activeElement instanceof HTMLElement?document.activeElement:null;setEditingAlert(undefined);setAlertSeed(seed);};
  const openAlertChart=(row:SymbolEntry,timeframe:Pane['timeframe'])=>{open(entry(row),active);updatePane(active,{timeframe});setAlertsOpen(false);setScreen(false);};
  const applyIndicators=(values:IndicatorConfig[],targets:string[])=>setWorkspace(w=>w?{...w,panes:w.panes.map(p=>targets.includes(p.id)?{...p,indicators:values.map(i=>({...i,id:crypto.randomUUID()}))}:p)}:w);
  const onData=useCallback((symbol:string,candle:ChartQuote)=>setQuotes(old=>({...old,[symbol]:candle})),[]);
  if(!workspace||!health)return <div className="boot"><div className="brand-mark"><Activity size={28}/></div><h1>GLOBAL MARKET TERMINAL</h1><p>{error||'Starting your local workspace…'}</p>{error&&<button className="secondary-button" onClick={()=>location.reload()}>Retry startup</button>}</div>;
  const selected=workspace.panes.find(p=>p.id===active)||workspace.panes[0];const singleChart=workspace.layout===1;const visible=workspace.panes.slice(0,workspace.layout);const columns=expanded||workspace.layout===1?1:workspace.layout===2||workspace.layout===4?2:workspace.layout===6?3:4;
  const editorVisible=chartsOpen&&!focus&&editor!==null;
  const sidebar=workspace.sidebar.visible;
  const showWatchlist=sidebar&&!editorVisible;
  const openScript=(target:EditorTarget)=>{setIndicatorPane(null);setInspectionOpen(false);setOrderFlowOpen(false);setEditor(target);};
  const saveScript=(script:PineScript)=>setWorkspace(current=>{
    if(!current)return current;
    const scripts=current.pine_scripts??[];
    const previous=scripts.find(item=>item.id===script.id)?.revisions.at(-1)?.source;
    const latest=script.revisions.at(-1)!.source;
    const sameInputs=previous&&JSON.stringify(programFor(previous)?.inputs)===JSON.stringify(programFor(latest)?.inputs);
    return {...current,pine_scripts:scripts.some(item=>item.id===script.id)?scripts.map(item=>item.id===script.id?script:item):[...scripts,script],
      panes:current.panes.map(pane=>pane.local_studies?.some(item=>'script_id' in item&&item.script_id===script.id&&(item.name!==script.name||item.inputs))?
        {...pane,local_studies:pane.local_studies.map(item=>'script_id' in item&&item.script_id===script.id?{
          ...item,name:script.name,...(item.inputs&&(!sameInputs||!programFor(latest,item.inputs))?{inputs:undefined}:{})
        }:item)}:pane)};
  });
  const applyScript=(paneId:string,scriptId:string)=>{
    const script=workspace.pine_scripts?.find(item=>item.id===scriptId);
    const pane=workspace.panes.find(item=>item.id===paneId);
    if(!script||!pane)return;
    try{compilePine(script.revisions.at(-1)!.source);}
    catch(error){setError((error as Error).message);return;}
    const instances=pane.local_studies??[];
    if(instances.some(item=>'script_id' in item&&item.script_id===scriptId)){setIndicatorPane(null);return;}
    if(instances.length>=3){setError('Up to three local studies per chart.');return;}
    updatePane(paneId,{local_studies:[...instances,{id:crypto.randomUUID(),name:script.name,script_id:scriptId,visible:true}]});
    setIndicatorPane(null);
  };
  const removeScript=(scriptId:string)=>{
    if(editor?.scriptId===scriptId)setEditor(null);
    setWorkspace(current=>current?{...current,pine_scripts:current.pine_scripts?.filter(item=>item.id!==scriptId),
      panes:current.panes.map(pane=>pane.local_studies?.some(item=>'script_id' in item&&item.script_id===scriptId)?
        {...pane,...localStudyPatch(pane,pane.local_studies.filter(item=>!('script_id' in item)||item.script_id!==scriptId))}:pane)}:current);
  };
  const inspectionVisible=chartsOpen&&inspectionOpen&&!focus;
  const closeInspection=()=>{setInspectionOpen(false);inspectionButton.current?.focus();};
  const flowOpen=chartsOpen&&!focus&&orderFlowOpen;
  const flowVisible=flowOpen&&!inspectionVisible;
  const closeOrderFlow=()=>{setOrderFlowOpen(false);orderFlowButton.current?.focus();};
  const toggleWatchlist=()=>setWorkspace({...workspace,sidebar:{...workspace.sidebar,visible:!sidebar}});
  return <DrawingPresetLibrary.Provider value={{presets:workspace.drawing_presets??[],save:drawing_presets=>setWorkspace(w=>w?{...w,drawing_presets}:w)}}><StudyDefaults.Provider value={{indicators:workspace.indicator_defaults??{},volume:workspace.volume_defaults,
    saveIndicator:({id,kind,...fields})=>setWorkspace(w=>w?{...w,indicator_defaults:{...w.indicator_defaults,[kind]:fields}}:w),
    saveVolume:volume_defaults=>setWorkspace(w=>w?{...w,volume_defaults}:w)}}><div className={`app-shell terminal-shell theme-${workspace.theme} ${focus?'focus-mode':''}`} data-charts={chartsOpen} data-workspace-save-state={saved} data-native-fullscreen={nativeState.fullscreen}><div className="titlebar"><span className="titlebar-name">GLOBAL MARKET TERMINAL</span><span className="titlebar-right">{!chartsOpen&&<button className="workspace-switch" aria-label="Application settings" title="Application settings" onClick={()=>setSettings(true)}><Settings2 size={14}/></button>}{!chartsOpen&&<div className="desktop-workspace-nav"><button className="workspace-switch" aria-label="Screener workspace" aria-pressed={screen} onClick={screen?navigateToCharts:navigateToScreener}>{screen?'Charts':'Screener'}</button><button className="workspace-switch" aria-label="Alerts workspace" aria-pressed={alertsOpen} onClick={alertsOpen?navigateToCharts:navigateToAlerts}>{alertsOpen?'Charts':'Alerts'}</button><button className="workspace-switch" aria-label="Chart Grid workspace" aria-pressed={gridOpen} onClick={navigateToGrid}>Chart Grid</button></div>}<div className="responsive-workspace-nav" ref={workspaceMenuRef}><button ref={workspaceButtonRef} className={`workspace-switch workspace-menu-btn ${workspaceMenuOpen?'open':''}`} aria-label="Workspaces menu" aria-haspopup="true" aria-expanded={workspaceMenuOpen} onClick={()=>setWorkspaceMenuOpen(v=>!v)} onKeyDown={handleWorkspaceButtonKeyDown}><span>Workspaces</span><span className="workspace-menu-chevron" aria-hidden="true">▾</span></button>{workspaceMenuOpen&&<div className="workspace-dropdown-menu" role="menu" aria-label="Workspaces" onKeyDown={handleWorkspaceMenuKeyDown}><button role="menuitem" className={`workspace-dropdown-item ${chartsOpen?'active':''}`} aria-label="Charts workspace" aria-current={chartsOpen?'page':undefined} onClick={navigateToCharts}><span className="workspace-item-check" aria-hidden="true">{chartsOpen?'✓':''}</span><span>Charts</span></button><button role="menuitem" className={`workspace-dropdown-item ${gridOpen?'active':''}`} aria-label="Chart Grid workspace" aria-current={gridOpen?'page':undefined} onClick={navigateToGrid}><span className="workspace-item-check" aria-hidden="true">{gridOpen?'✓':''}</span><span>Chart Grid</span></button><button role="menuitem" className={`workspace-dropdown-item ${screen?'active':''}`} aria-label="Screener workspace" aria-current={screen?'page':undefined} onClick={navigateToScreener}><span className="workspace-item-check" aria-hidden="true">{screen?'✓':''}</span><span>Screener</span></button><button role="menuitem" className={`workspace-dropdown-item ${alertsOpen?'active':''}`} aria-label="Alerts workspace" aria-current={alertsOpen?'page':undefined} onClick={navigateToAlerts}><span className="workspace-item-check" aria-hidden="true">{alertsOpen?'✓':''}</span><span>Alerts</span></button></div>}</div></span></div>
    <div className="chart-workspace" data-inactive={!chartsOpen} style={{display:'contents'}}><TerminalHeader focused={focus} nativeState={nativeState} onNativeFullscreen={nativeFullscreen} onFocus={()=>setFocus(v=>!v)} workspace={workspace} pane={selected} layoutMenu={layoutMenu} onSearch={()=>openChartSearch(active)} onDiagnostics={()=>setMigrationRequest({nonce:Date.now()})} onChange={value=>updatePane(active,value)} onCustomIntervals={(custom_intervals,favorite_intervals)=>setWorkspace(w=>w?{...w,custom_intervals,favorite_intervals}:w)} onFavoriteIntervals={favorite_intervals=>setWorkspace(w=>w?{...w,favorite_intervals}:w)} onIndicators={()=>setIndicatorPane(active)} onLayoutMenu={()=>setLayoutMenu(!layoutMenu)} onLayout={n=>{setWorkspace({...workspace,layout:n});setExpanded(null);setActive('0');setLayoutMenu(false);}} onTheme={()=>setWorkspace({...workspace,theme:workspace.theme==='dark'?'light':'dark'})} onSettings={()=>setSettings(true)} onSave={()=>requestWorkspaceSave(workspace,0)} saveStatus={saved} onData={()=>command(active,'data')} onChartSettings={()=>command(active,'settings')} onSync={(key)=>setWorkspace({...workspace,[key]:!workspace[key]})}/>
    <div className={`workspace-shell${flowVisible?' order-flow-open':inspectionVisible?' data-window-open':''}`}><DrawingToolbar volumeAvailable={volumes[active]?.key===(selected.canonical_id||selected.instrument_id||selected.symbol)+'/'+selected.timeframe&&!!volumes[active]?.available} tool={tool} onTool={setTool} magnet={toolOptions.magnet} locked={selected.drawings_locked} hidden={selected.drawings_hidden} indicatorsHidden={!!selected.indicators_hidden} preferences={workspace.drawing_tools||{favourites:[],recent:[],last_used:{}}} onPreferences={drawing_tools=>setWorkspace({...workspace,drawing_tools})} onAction={action=>{if(action==='magnet')setToolOptions(o=>({...o,magnet:!o.magnet}));else if(action==='lock')updatePane(active,{drawings_locked:!selected.drawings_locked});else if(action==='hide-indicators')updatePane(active,{indicators_hidden:!selected.indicators_hidden});else if(action==='hide-all'){const hide=!(selected.drawings_hidden&&selected.indicators_hidden);updatePane(active,{drawings_hidden:hide,indicators_hidden:hide});}else if(action==='hide')updatePane(active,{drawings_hidden:!selected.drawings_hidden});else command(active,action);}}/>
    <main className="main-workspace">{health.catalogue_error&&<div className="directory-notice" onClick={()=>setSettings(true)}>{health.catalogue_error}</div>}<div className="chart-grid" ref={chartRestore.container} data-count={visible.length} style={{gridTemplateColumns:`repeat(${columns},minmax(0,1fr))`,gridTemplateRows:`repeat(${!expanded&&visible.length>columns?2:1},minmax(0,1fr))`}}>{visible.map(p=><ChartPane dock={p.id===selected.id?dockHost:null} panel={inspectionVisible?inspectionTab:null} onPanel={setInspectionTab} onClosePanel={closeInspection} singleChart={singleChart} sharedFooter={!singleChart&&p.id===(expanded??selected.id)?sharedFooter:null} refreshPaused={refreshPaused} refreshSeconds={refreshPreferences.value?.chart_interval||300} refreshVisible={chartsOpen} hidden={!!expanded&&expanded!==p.id} onAlert={price=>createAlert({instrument:entry(p),interval:p.timeframe,price})} key={p.id} pane={p} pineScripts={workspace.pine_scripts} onScriptEdit={scriptId=>openScript({paneId:p.id,scriptId})} theme={workspace.theme} active={chartsOpen&&!alertSeed&&(!expanded||expanded===p.id)&&p.id===active} expanded={expanded===p.id} onActive={()=>setActive(p.id)} onChange={value=>updatePane(p.id,value)} onSearch={()=>openChartSearch(p.id)} onMigration={choose=>migration(p,choose)} onExpand={()=>{setActive(p.id);setExpanded(expanded===p.id?null:p.id);}} onData={onData} onVolume={onVolume} tool={tool} onTool={setTool} magnet={toolOptions.magnet} syncTime={workspace.sync_time} syncCrosshair={workspace.sync_crosshair}/>)}</div>
      {!singleChart&&<div className="shared-chart-toolbar" data-testid="shared-chart-toolbar"
        role="region" aria-label="Shared chart controls" ref={setSharedFooter}/>}
    </main>
    {editorVisible&&editor&&<PineEditor key={JSON.stringify(editor)} target={editor} scripts={workspace.pine_scripts??[]} legacy={workspace.local_studies??[]}
      onClose={()=>setEditor(null)} onSave={saveScript} onApply={scriptId=>applyScript(editor.paneId,scriptId)}/>}
    {showWatchlist&&<WatchlistSidebar onViewport={setWatchViewport} onClose={toggleWatchlist} onGrid={openGridRows} activeTimeframe={activeTimeframe} onMigration={row=>migration(row,true)} snapshots={watchlistQuotes.snapshot} quoteError={watchlistQuotes.error||refreshPreferences.error} onQuoteRefresh={watchlistQuotes.refresh} refreshPreferences={refreshPreferences.value} onRefreshPreferences={refreshPreferences.change} refreshPaused={refreshPaused} onMutate={mutateWatchlist} membership={membership} indexWarning={indexWarning} onImport={importWatchlist} onAlert={row=>createAlert({instrument:entry(row),interval:selected.timeframe,price:quotes[row.canonical_id||row.instrument_id||row.symbol]?.candle.close})} workspace={workspace} indices={indices} active={active} onChange={next=>setWorkspace(prev=>prev?(typeof next==='function'?(next as any)(prev):{...prev,...next,watchlists:prev.watchlists}):prev)} onOpen={open} onSearch={()=>{if(selectedWatchlist)setSearch({kind:'watchlist',listId:selectedWatchlist.id,name:selectedWatchlist.name});}}/>}
    {inspectionVisible&&<div className="inspection-dock" ref={setDockHost}/>}
    {flowOpen&&<OrderFlowPanel covered={inspectionVisible} key={JSON.stringify([selected.canonical_id||selected.instrument_id,selected.native_mapping])} instrument={selected} onClose={closeOrderFlow}/>}
    {chartsOpen&&<WorkspaceRail inspectionOpen={inspectionVisible} inspectionButton={inspectionButton} onInspect={()=>setInspectionOpen(open=>!open)}
      watchlistOpen={showWatchlist&&!flowVisible&&!inspectionVisible} orderFlowOpen={flowVisible} orderFlowButton={orderFlowButton}
      onWatchlist={()=>{
        if(!inspectionVisible&&!orderFlowOpen){toggleWatchlist();return;}
        setInspectionOpen(false);setOrderFlowOpen(false);if(!sidebar)toggleWatchlist();
      }}
      onAlerts={navigateToAlerts} onGrid={navigateToGrid} onScanner={navigateToScreener} onData={()=>command(active,'data')}
      onOrderFlow={()=>{setInspectionOpen(false);setOrderFlowOpen(!flowVisible);}}/>}
    </div></div>{visitedScreen&&<ScreenerPage onGrid={openGridRows} onAlert={row=>createAlert({instrument:entry(row),interval:row.timeframe,price:row.close??undefined})} active={screen} watchlists={workspace.watchlists} onBack={()=>setScreen(false)} onChart={row=>{open(entry(row),active);updatePane(active,{timeframe:row.timeframe});setScreen(false);}} onAdd={async(row,id)=>{await mutateWatchlist({action:'add',id,instrument:row.canonical_id||row.instrument_id||row.symbol});}}/>}{visitedAlerts&&<AlertsPage active={alertsOpen} current={{instrument:entry(selected),interval:selected.timeframe}} onBack={()=>setAlertsOpen(false)} onCreate={()=>createAlert({instrument:entry(selected),interval:selected.timeframe})} onEdit={row=>{const instrument=workspace.watchlists.flatMap(w=>w.items).find(r=>r.canonical_id===row.definition.instrument)||workspace.panes.find(r=>r.canonical_id===row.definition.instrument);if(instrument){setEditingAlert(row);setAlertSeed({instrument:entry(instrument),interval:row.definition.interval});}else{void api<Instrument[]>('/api/instruments/search?q='+encodeURIComponent(decodeURIComponent(row.definition.instrument.split(':')[1]||row.definition.instrument))).then(rows=>{const r=rows.find(r=>r.canonical_id===row.definition.instrument);if(r){setEditingAlert(row);setAlertSeed({instrument:entry(r),interval:row.definition.interval});}else setError('Alert identity no longer resolves. Disable/delete it or select a replacement.');}).catch(e=>setError(e.message));}}} onOpen={openAlertChart} revision={alertRevision}/>}{gridOpen&&<GridWorkspace key={gridEpoch} preferences={workspace.chart_grid||DEFAULT_GRID}
      sources={isColoredWatchlist&&selectedWatchlist?[selectedWatchlist,...workspace.watchlists]:workspace.watchlists}
      notice={gridNotice} theme={workspace.theme} fullscreen={nativeState.fullscreen} transitioning={nativeState.transitioning}
      onBack={navigateToCharts} onFullscreen={nativeFullscreen} onExitFullscreen={exitNativeFullscreen}
      onTheme={()=>setWorkspace(current=>current?{...current,theme:current.theme==='dark'?'light':'dark'}:current)}
      onOpen={openGridCardInChart} onSource={source=>openGridRows(source.items,source.name)} onWatch={watch} onChange={changeGrid}/>}
    {alertSeed&&<AlertDialog seed={alertSeed} editing={editingAlert} onClose={closeAlert} onSaved={()=>setAlertRevision(n=>n+1)}/>}
    <ProviderStatus request={migrationRequest} onApplied={async()=>{if(wanted.current){wanted.current={...wanted.current};await reconcile();}}}/>
    {error&&<div className="toast" role="alert">{error}<button aria-label="Dismiss error" onClick={()=>setError('')}><X size={15}/></button></div>}
    {search&&<Search key={search.kind} watchlistName={search.kind==='watchlist'?search.name:undefined} onClose={()=>closeSearch(search)}
      onSelect={row=>selectSearchResult(search,row)}
      watchlist={(workspace.watchlists.find(list=>list.id===(search.kind==='watchlist'?search.listId:workspace.active_watchlist.startsWith('color:')?'favourites':workspace.active_watchlist))?.items||[]).map(row=>row.canonical_id||row.instrument_id||row.token)}
      onWatch={search.kind==='watchlist'?row=>selectSearchResult(search,row):watch}/>} {indicatorPane!==null&&<IndicatorManager library={workspace.study_library??{favorites:[],recent:[]}} scripts={workspace.pine_scripts??[]} legacy={workspace.local_studies??[]}
      onOpenScript={scriptId=>openScript({paneId:indicatorPane,scriptId})}
      onOpenLegacy={legacyId=>openScript({paneId:indicatorPane,legacyId})}
      onNewScript={()=>openScript({paneId:indicatorPane})}
      onScriptApply={scriptId=>applyScript(indicatorPane,scriptId)} onScriptRemove={removeScript}
      onLibrary={study_library=>setWorkspace(current=>current?{...current,study_library}:current)}
      onStudyApply={(name,recipe)=>{
        const pane=workspace.panes.find(item=>item.id===indicatorPane);
        if(!pane)return;
        if((pane.local_studies?.length??0)>=3){setError('Up to three local studies per chart.');return;}
        updatePane(pane.id,{local_studies:[...(pane.local_studies??[]),{id:crypto.randomUUID(),name,recipe,visible:true}]});
        setIndicatorPane(null);
      }}
      onStudyAlert={(name,rule)=>{
        const pane=workspace.panes.find(item=>item.id===indicatorPane);
        if(!pane)return;
        if(pane.timeframe==='1Y'){setError('Select a shorter completed candle interval for this alert.');return;}
        setIndicatorPane(null);
        createAlert({instrument:entry(pane),interval:pane.timeframe,studyName:name,
          studyRule:{recipe:rule.recipe,output:rule.output,direction:rule.direction,level:rule.level}});
      }} volumeAvailable={!!volumes[indicatorPane]?.available} onDrawing={kind=>{setActive(indicatorPane);setTool(kind);setIndicatorPane(null);}} pane={workspace.panes.find(p=>p.id===indicatorPane)!} theme={workspace.theme} onVolumeChange={instance=>updatePane(indicatorPane,volumeInstancePatch(instance))} presets={workspace.presets} onChange={indicators=>updatePane(indicatorPane,{indicators})} onPresets={presets=>setWorkspace({...workspace,presets})} onApplyPreset={applyIndicators} onClose={()=>setIndicatorPane(null)}/>} {settings&&<Settings restore={chartRestore.latest} health={health} onClose={()=>setSettings(false)} onRefresh={refreshHealth}/>}</div></StudyDefaults.Provider></DrawingPresetLibrary.Provider>;
}
