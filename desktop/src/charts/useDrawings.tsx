import {GhostEditor} from '../drawings/GhostEditor';
import {volumeTools,priceSources} from '../drawings/analytics';
import {FibonacciEditor} from '../drawings/FibonacciEditor';
import {DrawingLibrary} from '../drawings/DrawingLibrary';
import {useEffect,useLayoutEffect,useRef,useState,type RefObject} from 'react';
import type {IChartApi} from 'lightweight-charts';
import type {Candle,Drawing,DrawingAnchor,DrawingParameters,Pane} from '../types';
import type {DrawingTool} from '../drawings/registry';
import {definition,parametersFor,toolRegistry} from '../drawings/registry';
import {validateDrawing,validateImageData} from '../drawings/codec';
import {drawingStorageKey} from '../drawings/storage';
import {translateDrawing,resizeDrawing} from '../drawings/interactions';
import {logicalForTime} from '../drawings/geometry';
import {DrawingsPrimitive} from './Drawings';
export type DrawingAction = 'select' | 'settings' | 'visibility' | 'lock' | 'delete';
export function useDrawings({container,chart,primitive,pane,rows,interactionScope,active,tool,magnet,onChange,onActive,onTool}:{container:RefObject<HTMLDivElement|null>;chart:RefObject<IChartApi|null>;primitive:RefObject<DrawingsPrimitive|null>;pane:Pane;rows:Candle[];interactionScope:string;active:boolean;tool:DrawingTool;magnet:boolean;onChange:(v:Partial<Pane>)=>void;onActive:()=>void;onTool?:(tool:DrawingTool)=>void}){
 const key=drawingStorageKey(pane),drawings=pane.drawing_sets[key]||[];
 const [library,setLibrary]=useState(false),[selected,setSelected]=useState<string|null>(null),[editing,setEditing]=useState(false),[notice,setNotice]=useState(''),[confirmDelete,setConfirmDelete]=useState(false),[placedCount,setPlacedCount]=useState(0);
 const history=useRef<{undo:Drawing[][];redo:Drawing[][]}>({undo:[],redo:[]});
 const latest=useRef({pane,rows,tool,magnet,onChange,onActive,onTool,key,drawings,selected});latest.current={pane,rows,tool,magnet,onChange,onActive,onTool,key,drawings,selected};
 // A native file chooser may outlive its pane, scope or drawing editor.
 const activeScope=useRef(0);
 useLayoutEffect(()=>()=>{activeScope.current++;},[key,active,interactionScope]);
 const pending=useRef<{drawing:Drawing;placed:DrawingAnchor[];lastPixel?:{x:number;y:number}}|null>(null),drag=useRef<{drawing:Drawing;anchor:number|null;origin:DrawingAnchor;y:number}|null>(null);
 const commit=(values:Drawing[],record=true)=>{
  const v=latest.current;
  try{for(const d of values)validateDrawing(d);}catch(e){setNotice((e as Error).message);return false;}
  if(Object.entries(v.pane.drawing_sets).filter(([k])=>k!==v.key).reduce((n,[,items])=>n+items.length,0)+values.length>250){setNotice('This chart supports 250 drawings across all symbols and timeframes. Delete older drawings to make room.');return false;}
  if(values.length>100||!v.pane.drawing_sets[v.key]&&Object.keys(v.pane.drawing_sets).length>=100){setNotice('Limit reached: 100 drawings per symbol/timeframe and 100 sets per chart.');return false;}
  if(record){history.current.undo.push(structuredClone(v.drawings));history.current.undo=history.current.undo.slice(-100);history.current.redo=[];}
  v.onChange({drawing_sets:{...v.pane.drawing_sets,[v.key]:values}});return true;
 };
 const objectAction=(id:string,action:DrawingAction)=>{
  const v=latest.current;
  const item=v.drawings.find(d=>d.id===id);
  if(!item||v.key!==key)return;
  if(action==='select'){setSelected(id);return;}
  if(v.pane.drawings_locked){setNotice('Unlock drawings before changing this chart’s drawings.');return;}
  if(action==='settings'){setSelected(id);setEditing(true);return;}
  if(action==='delete'){
   if(item.locked){setNotice('Unlock this drawing before deleting it.');return;}
   if(commit(v.drawings.filter(d=>d.id!==id))&&v.selected===id){setSelected(null);setEditing(false);}
   return;
  }
  const patch=action==='lock'?{locked:!item.locked}:{visible:item.visible===false};
  commit(v.drawings.map(d=>d.id===id?{...d,...patch}:d));
 };
 const command=(action:string)=>{const v=latest.current;
  if(v.pane.drawings_locked&&['undo','redo','delete-all','delete'].includes(action)){setNotice('Unlock drawings before changing this chart’s drawings.');return;}
  if(action==='manage'){setEditing(false);setLibrary(true);return;}
  if(action==='finish'){finish();return;}
  if(action==='undo'){const old=history.current.undo.pop();if(old){history.current.redo.push(structuredClone(v.drawings));commit(old,false);setSelected(null);}}
  if(action==='redo'){const next=history.current.redo.pop();if(next){history.current.undo.push(structuredClone(v.drawings));commit(next,false);setSelected(null);}}
  if(action==='delete-all'&&!v.pane.drawings_locked&&v.drawings.some(d=>!d.locked))setConfirmDelete(true);
  if(action==='delete'&&v.selected)objectAction(v.selected,'delete');
 };
 const finish=()=>{const state=pending.current,v=latest.current;if(!state||!definition(state.drawing.kind).variable||definition(state.drawing.kind).gesture==='freehand')return;if(state.placed.length<2){setNotice('At least two vertices are required.');return;}pending.current=null;setPlacedCount(0);latest.current.tool='cursor';if(commit([...v.drawings,{...state.drawing,anchors:state.placed}])){setSelected(state.drawing.id);primitive.current?.update(v.drawings,state.drawing.id,false);}latest.current.onTool?.('cursor');};
 const reset=()=>{pending.current=null;drag.current=null;setPlacedCount(0);setConfirmDelete(false);primitive.current?.update(latest.current.drawings,latest.current.selected,latest.current.pane.drawings_hidden);};
 useEffect(()=>{history.current={undo:[],redo:[]};reset();setSelected(null);setEditing(false);setLibrary(false);setNotice('');},[key]);
 useEffect(()=>{primitive.current?.update(drawings,selected,pane.drawings_hidden);},[drawings,selected,pane.drawings_hidden,primitive]);
 useEffect(()=>{
  const el=container.current;if(!el)return;
  const coords=(e:MouseEvent)=>{const r=el.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top};};
  const anchor=(event:PointerEvent):DrawingAnchor|null=>{const c=chart.current,p=primitive.current,v=latest.current;if(!c||!p?.series)return null;const {x,y}=coords(event),size=c.paneSize(0);if(x<0||y<0||x>size.width||y>size.height)return null;
   let time=c.timeScale().coordinateToTime(x);const futureTool=v.tool==='position_forecast'||v.tool==='bars_pattern'||drag.current?.drawing.kind==='position_forecast'||drag.current?.drawing.kind==='bars_pattern';if(time===null&&futureTool&&v.rows.length>1){const n=c.timeScale().coordinateToLogical(x);if(n!==null&&Number(n)>v.rows.length-1)time=Math.round(v.rows.at(-1)!.time+(Number(n)-(v.rows.length-1))*(v.rows.at(-1)!.time-v.rows.at(-2)!.time)) as import('lightweight-charts').UTCTimestamp;}let price=p.series.coordinateToPrice(y);if(typeof time!=='number'||price===null||!Number.isFinite(price))return null;
   if(v.magnet){const row=v.rows.find(r=>r.time===time);if(row)price=[row.open,row.high,row.low,row.close].reduce((a,b)=>Math.abs(a-price!)<Math.abs(b-price!)?a:b) as typeof price;}
   return {time:Number(time),price:Number(price)};
  };
  const consume=(e:PointerEvent)=>{e.preventDefault();e.stopImmediatePropagation();};
  const fresh=(a:DrawingAnchor):Drawing=>{const v=latest.current,t=toolRegistry.get(v.tool)!;return {id:crypto.randomUUID(),kind:v.tool as Drawing['kind'],version:2,anchors:Array.from({length:t.anchors},()=>({...a})),color:'#86aaf9',width:2,dash:'solid',opacity:1,fill_opacity:.08,visible:true,locked:false,params:{...parametersFor(v.tool as Drawing['kind']),...(['note','price_note'].includes(v.tool)?{text:v.tool==='note'?'Note':''}:{})}};};
  const complete=async(d:Drawing)=>{const v=latest.current;if(d.kind==='image'){const scope=activeScope.current;try{const image=await window.terminal.selectDrawingImage();if(scope!==activeScope.current)return;if(!image){latest.current.tool='cursor';latest.current.onTool?.('cursor');return;}validateImageData(image);if(latest.current.key!==v.key||latest.current.pane.drawings_locked){latest.current.tool='cursor';latest.current.onTool?.('cursor');return;}d={...d,params:{image_data:image}};}catch(e){setNotice((e as Error).message);latest.current.tool='cursor';latest.current.onTool?.('cursor');return;}}if(commit([...latest.current.drawings,d])){setSelected(d.id);if(['text','note','price_note','gann_square_fixed','gann_square','gann_fan','callout','comment','pin','price_label','signpost','flag_mark','table','long_position','short_position','ghost_feed'].includes(d.kind))setEditing(true);}latest.current.tool='cursor';latest.current.onTool?.('cursor');};
  const down=(e:PointerEvent)=>{if(e.button!==0)return;const v=latest.current,p=primitive.current;if(!p||v.pane.drawings_hidden)return;const a=anchor(e);if(!a)return;v.onActive();
   if(v.tool!=='cursor'){consume(e);if(v.pane.drawings_locked){setNotice('Unlock drawings before adding or editing.');return;}const spec=toolRegistry.get(v.tool);if(!spec?.enabled)return;if(volumeTools.has(v.tool)&&(v.pane.kind==='index'||v.pane.kind==='forex'||!v.rows.some(r=>r.volume!==null&&Number.isFinite(r.volume)&&r.volume>0))){setNotice('Volume tool unavailable: this instrument has no supported positive volume.');return;}
    if(spec.gesture==='freehand'){pending.current={drawing:fresh(a),placed:[a],lastPixel:coords(e)};setPlacedCount(1);el.setPointerCapture(e.pointerId);p.update(v.drawings,v.selected,false,pending.current.drawing);return;}
    const state=pending.current||{drawing:fresh(a),placed:[]};if(spec.variable&&state.placed.length>=(spec.maxAnchors??32)){setNotice(`Maximum ${spec.maxAnchors??32} vertices; press Enter to finish.`);return;}if(spec.variable&&state.placed.at(-1)?.time===a.time&&state.placed.at(-1)?.price===a.price)return;state.placed.push(a);state.drawing={...state.drawing,anchors:[...state.placed,...Array.from({length:Math.max(0,spec.anchors-state.placed.length)},()=>({...a}))]};
    if(!spec.variable&&state.placed.length===spec.anchors){const finishedDrawing=state.drawing;pending.current=null;setPlacedCount(0);p.update(v.drawings,v.selected,v.pane.drawings_hidden);latest.current.tool='cursor';void complete(finishedDrawing);}
    else{pending.current=state;setPlacedCount(state.placed.length);p.update(v.drawings,v.selected,false,state.drawing);}return;
   }
   const hit=p.hit(coords(e));if(!hit){setSelected(null);return;}setSelected(hit.id);consume(e);const drawing=v.drawings.find(d=>d.id===hit.id)!;if(v.pane.drawings_locked||drawing.locked){setNotice('This drawing is locked. Unlock it in Drawing settings to move it.');return;}
   drag.current={drawing:structuredClone(drawing),anchor:hit.anchor,origin:a,y:coords(e).y};el.setPointerCapture(e.pointerId);
  };
  const move=(e:PointerEvent)=>{const v=latest.current,p=primitive.current;if(!p)return;const a=anchor(e);if(!a)return;
   if(pending.current&&definition(pending.current.drawing.kind).gesture==='freehand'){consume(e);const state=pending.current,last=state.placed.at(-1)!,pixel=coords(e);if(state.placed.length<512&&state.lastPixel&&Math.hypot(pixel.x-state.lastPixel.x,pixel.y-state.lastPixel.y)>=2&&(a.time!==last.time||a.price!==last.price)){state.placed.push(a);state.lastPixel=pixel;state.drawing={...state.drawing,anchors:state.placed};setPlacedCount(state.placed.length);p.update(v.drawings,v.selected,false,state.drawing);}return;}
   if(pending.current){const state=pending.current,count=definition(state.drawing.kind).variable?state.placed.length+1:definition(state.drawing.kind).anchors;p.update(v.drawings,v.selected,v.pane.drawings_hidden,{...state.drawing,anchors:[...state.placed,...Array.from({length:Math.max(0,count-state.placed.length)},()=>({...a}))]});return;}
   const d=drag.current;if(!d){if(v.tool!=='cursor'&&!v.pane.drawings_locked&&!v.pane.drawings_hidden)p.update(v.drawings,v.selected,false,fresh(a));return;}
   consume(e);const delta=Math.round(logicalForTime(v.rows,a.time)-logicalForTime(v.rows,d.origin.time));
   const markerResize=['arrow_marker','arrow_up','arrow_down'].includes(d.drawing.kind)&&d.anchor===1;const center=p.point(d.drawing.anchors[0]);
   const moved=markerResize&&center?{...d.drawing,params:{...d.drawing.params,marker_size:Math.max(8,Math.min(80,Math.hypot(coords(e).x-center.x,coords(e).y-center.y)))}}:d.anchor===null?translateDrawing(d.drawing,v.rows,delta,coords(e).y-d.y,old=>p.point(old),y=>p.series?.coordinateToPrice(y)??null):resizeDrawing(d.drawing,d.anchor,a);
   p.update(v.drawings.filter(row=>row.id!==moved.id),moved.id,false,moved);
  };
  const up=(e:PointerEvent)=>{const v=latest.current,p=primitive.current;if(pending.current&&definition(pending.current.drawing.kind).gesture==='freehand'){consume(e);const state=pending.current;pending.current=null;setPlacedCount(0);if(el.hasPointerCapture(e.pointerId))el.releasePointerCapture(e.pointerId);p?.update(v.drawings,v.selected,false);if(state.placed.length>=2){latest.current.tool='cursor';void complete({...state.drawing,anchors:state.placed});}return;}if(!drag.current||!p)return;consume(e);const moved=p.preview;if(moved&&!v.pane.drawings_locked)commit(v.drawings.map(d=>d.id===moved.id&&!d.locked?{...d,anchors:moved.anchors,params:moved.params}:d));drag.current=null;if(el.hasPointerCapture(e.pointerId))el.releasePointerCapture(e.pointerId);};
  const cancel=()=>reset();
  const leave=()=>{if(!pending.current&&!drag.current){const v=latest.current;primitive.current?.update(v.drawings,v.selected,v.pane.drawings_hidden);}};
  const double=(e:MouseEvent)=>{const hit=primitive.current?.hit(coords(e));if(latest.current.tool!=='cursor'&&definition(latest.current.tool).variable){e.preventDefault();e.stopImmediatePropagation();return;}if(hit&&!latest.current.pane.drawings_locked){e.preventDefault();e.stopImmediatePropagation();setSelected(hit.id);setEditing(true);}};
  el.addEventListener('pointerdown',down,true);el.addEventListener('pointermove',move,true);el.addEventListener('pointerup',up,true);el.addEventListener('pointercancel',cancel,true);el.addEventListener('pointerleave',leave);el.addEventListener('dblclick',double,true);
  return()=>{el.removeEventListener('pointerdown',down,true);el.removeEventListener('pointermove',move,true);el.removeEventListener('pointerup',up,true);el.removeEventListener('pointercancel',cancel,true);el.removeEventListener('pointerleave',leave);el.removeEventListener('dblclick',double,true);};
 },[container,chart,primitive]);
 // A forming-candle revision is not a new drawing interaction context.
 // Preserve captured pointers/partial anchors until the tool, history scope or
 // replay position changes; latest.current still supplies current prices/bars.
 useEffect(()=>{reset();},[tool,interactionScope]);
 useEffect(()=>{if(!pane.drawings_locked&&!pane.drawings_hidden)return;reset();setEditing(false);},[pane.drawings_locked,pane.drawings_hidden]);
 const chosen=drawings.find(d=>d.id===selected),spec=chosen?definition(chosen.kind):null;
 useEffect(()=>{if(selected&&!chosen){setSelected(null);setEditing(false);}},[selected,chosen]);
 const update=(value:Partial<Drawing>)=>{if(chosen&&!latest.current.pane.drawings_locked)commit(drawings.map(d=>d.id===chosen.id?{...d,...value}:d));};
 const parameter=(name:string,value:number|string|boolean)=>{if(chosen)update({params:{...chosen.params,[name]:value} as DrawingParameters});};
 const editor=editing&&chosen&&spec&&!pane.drawings_locked?<div className="drawing-editor" role="dialog" aria-label="Drawing settings"><strong>{spec.name} settings</strong><label><input aria-label="Drawing visible" type="checkbox" checked={chosen.visible!==false} onChange={e=>update({visible:e.target.checked})}/>Visible</label><label><input aria-label="Drawing locked" type="checkbox" checked={!!chosen.locked} onChange={e=>update({locked:e.target.checked})}/>Lock this drawing</label>
 <label>Color<input aria-label="Drawing color" disabled={chosen.locked} type="color" value={chosen.color} onChange={e=>update({color:e.target.value})}/></label><label>Width<select aria-label="Drawing width" disabled={chosen.locked} value={chosen.width} onChange={e=>update({width:Number(e.target.value) as Drawing['width']})}>{[1,2,3,4].map(n=><option key={n}>{n}</option>)}</select></label><label>Line style<select aria-label="Drawing line style" disabled={chosen.locked} value={chosen.dash||'solid'} onChange={e=>update({dash:e.target.value as Drawing['dash']})}>{['solid','dash','dot'].map(n=><option key={n}>{n}</option>)}</select></label>
 {(['opacity','fill_opacity'] as const).map(k=><label key={k}>{k==='opacity'?'Opacity':'Fill opacity'}<input aria-label={k==='opacity'?'Drawing opacity':'Drawing fill opacity'} disabled={chosen.locked} type="number" min={0} max={1} step={.05} value={chosen[k]??(k==='opacity'?1:.08)} onChange={e=>{const n=Number(e.target.value);if(e.target.value&&Number.isFinite(n)&&n>=0&&n<=1)update({[k]:n});}}/></label>)}
 {spec.parameters.filter(param=>param.type!=='levels'&&param.type!=='image'&&!['ghost_bars','price_source','bull_color','bear_color'].includes(param.key)).map(param=>param.type==='boolean'?<label key={param.key}>{param.label}<input type="checkbox" aria-label={param.label} disabled={chosen.locked} checked={Boolean(chosen.params?.[param.key as keyof DrawingParameters]??param.default)} onChange={e=>parameter(param.key,e.target.checked)}/></label>:param.type==='text'?<label key={param.key}>{param.label}<textarea aria-label={param.label} maxLength={2000} disabled={chosen.locked} value={String(chosen.params?.[param.key as keyof DrawingParameters]??param.default)} onChange={e=>parameter(param.key,e.target.value)}/></label>:<label key={param.key}>{param.label}<input aria-label={param.label} type="number" disabled={chosen.locked} min={param.min} max={param.max} step="any" value={Number(chosen.params?.[param.key as keyof DrawingParameters]??param.default)} onChange={e=>{const n=Number(e.target.value);if(e.target.value&&Number.isFinite(n)&&(param.min===undefined||n>=param.min)&&(param.max===undefined||n<=param.max))parameter(param.key,n);}}/></label>)}
 {spec.parameters.filter(p=>['bull_color','bear_color'].includes(p.key)).map(param=><label key={param.key}>{param.label}<input type="color" aria-label={param.label} disabled={chosen.locked} value={String(chosen.params?.[param.key as keyof DrawingParameters]??param.default)} onChange={e=>parameter(param.key,e.target.value)}/></label>)}
 {chosen.kind==='anchored_vwap'&&<label>Price source<select aria-label="VWAP price source" disabled={chosen.locked} value={chosen.params?.price_source??'HLC3'} onChange={e=>parameter('price_source',e.target.value)}>{priceSources.map(s=><option key={s}>{s}</option>)}</select></label>}
 {chosen.kind==='ghost_feed'&&<GhostEditor key={chosen.id} value={chosen.params?.ghost_bars??'0,0,2,-1,1'} locked={!!chosen.locked} onApply={text=>parameter('ghost_bars',text)}/>}
 {spec.parameters.some(p=>p.type==='levels')&&<FibonacciEditor drawing={chosen} onChange={params=>update({params})}/>}
 {chosen.kind==='image'&&<button disabled={chosen.locked} onClick={()=>{const target=chosen.id,scope=activeScope.current;void window.terminal.selectDrawingImage().then(data=>{if(!data||activeScope.current!==scope||latest.current.selected!==target||latest.current.pane.drawings_locked)return;validateImageData(data);commit(latest.current.drawings.map(d=>d.id===target&&!d.locked?{...d,params:{image_data:data}}:d));}).catch(e=>setNotice((e as Error).message));}}>Choose local image</button>}
 {chosen.anchors.map((a,n)=><label key={n}>Anchor {n+1} price<input aria-label={`Drawing anchor ${n+1} price`} disabled={chosen.locked||chosen.kind==='regression_channel'} type="number" value={a.price} min={chosen.version===2?undefined:.000001} step="any" onChange={e=>{const price=Number(e.target.value);if(e.target.value&&(chosen.version===2||price>0)&&Number.isFinite(price))update({anchors:chosen.anchors.map((v,i)=>i===n?{...v,price}:v)});}}/></label>)}
 {chosen.anchors.map((a,n)=><label key={'time-'+n}>Anchor {n+1} UTC time<input aria-label={`Drawing anchor ${n+1} UTC time`} disabled={chosen.locked} type="datetime-local" value={new Date(a.time*1000).toISOString().slice(0,16)} onChange={e=>{const time=Date.parse(e.target.value+'Z')/1000;if(Number.isInteger(time)&&time>=0&&time<=4102444800)update({anchors:chosen.anchors.map((v,i)=>i===n?{...v,time}:v)});}}/></label>)}
 <small>{spec.description} Anchors store time/price; text offsets are relative pixels. Each chart and timeframe stays independent.</small><button disabled={chosen.locked} onClick={()=>command('delete')}>Delete selected</button><button onClick={()=>setEditing(false)}>Done</button></div>:null;
 const confirmation=confirmDelete?<div className="drawing-delete-confirmation" role="alertdialog" aria-label="Delete all drawings"><strong>Delete unlocked drawings?</strong><p>Remove {drawings.filter(d=>!d.locked).length} drawings from this chart’s current symbol/timeframe. Locked drawings stay. Undo can restore this change.</p><button onClick={()=>{if(!latest.current.pane.drawings_locked)commit(latest.current.drawings.filter(d=>d.locked));setSelected(null);setEditing(false);setConfirmDelete(false);}}>Confirm delete drawings</button><button onClick={()=>setConfirmDelete(false)}>Cancel</button></div>:null;
 return {command,objectAction,library:library?<DrawingLibrary drawings={drawings} locked={pane.drawings_locked} onApply={commit} onClose={()=>setLibrary(false)}/>:null,finish,closeEditor:()=>{setEditing(false);setConfirmDelete(false);setLibrary(false);},selected,variable:tool!=='cursor'&&!!definition(tool).variable&&definition(tool).gesture!=='freehand',select:setSelected,edit:()=>setEditing(true),editor,confirmation,placement:placedCount&&tool!=='cursor'?definition(tool).gesture==='freehand'?`${definition(tool).name}: ${placedCount} samples · Release pointer to finish · Escape to cancel`:`${definition(tool).name}: ${placedCount}${definition(tool).variable?' vertices · Enter to finish':'/'+definition(tool).anchors+' anchors'} · Escape to cancel`:'',notice,clearNotice:()=>setNotice(''),reset};
}
