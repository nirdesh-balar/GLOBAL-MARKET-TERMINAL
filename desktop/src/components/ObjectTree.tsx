import { Eye, EyeOff, Lock, Settings2, Trash2, Unlock, X } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import type { Pane } from '../types';
import { StudyLegend, StudyLegendActions, studyLegendName } from '../charts/StudyLegend';
import { drawingStorageKey } from '../drawings/storage';
import { definition } from '../drawings/registry';
import type { DrawingAction } from '../charts/useDrawings';
import { overlayKinds } from './indicatorLibrary';
import { VolumeControls } from './VolumeControls';
import { symbolLabel } from '../services/api';

type Actions = Pick<ComponentProps<typeof StudyLegend>, 'onVisibility' | 'onSettings' | 'onRemove' |
  'onLocalVisibility' | 'onLocalSettings' | 'onLocalRemove' | 'volume'>;

function Group({name,children}:{name:string;children:ReactNode[]}) {
  if (!children.length) return null;
  return <details open><summary>{name} <small>{children.length}</small></summary>{children}</details>;
}

function Row({id,name,children}:{id:string;name:ReactNode;children:ReactNode}) {
  return <div className="object-row" data-object-id={id}><span>{name}</span><div className="object-actions">{children}</div></div>;
}

export function ObjectTree({pane,selected,onDrawing,onClose,...actions}:Actions & {
  pane:Pane; selected:string|null; onDrawing:(id:string,action:DrawingAction)=>void; onClose:()=>void;
}) {
  const studies=pane.local_studies??[];
  const drawings=pane.drawing_sets[drawingStorageKey(pane)]??[];
  return <aside className="chart-data-window object-tree" aria-label="Object Tree"
    onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();onClose();}}}>
    <header><h2>Object Tree</h2><button aria-label="Close Object Tree" onClick={onClose}><X size={16}/></button></header>
    <div className="data-window-body">
      <strong>Chart {Number(pane.id)+1} · {pane.kind==='index'?pane.name:symbolLabel(pane.symbol)} · {pane.timeframe}</strong>
      {pane.indicators_hidden&&<p>Study plots hidden globally</p>}
      {pane.drawings_hidden&&<p>Drawings hidden globally</p>}
      {pane.drawings_locked&&<p>Drawings locked globally</p>}
      {[true,false].map(overlay=><Group key={String(overlay)} name={overlay?'Overlay indicators':'Separate-pane indicators'}>
        {pane.indicators.filter(s=>overlayKinds.has(s.kind)===overlay).map(s=>
          <Row key={s.id} id={s.id} name={studyLegendName(s)}><StudyLegendActions label={studyLegendName(s)} visible={s.visible}
            onVisibility={()=>actions.onVisibility(s.id)} onSettings={()=>actions.onSettings(s)} onRemove={()=>actions.onRemove(s.id)}/></Row>)}
      </Group>)}
      {actions.volume&&<Group name="Volume">{[<Row key="volume" id="volume" name="Volume"><VolumeControls volume={actions.volume.instance}
        onChange={actions.volume.onChange} onSettings={actions.volume.onSettings}/></Row>]}</Group>}
      {[false,true].map(pine=><Group key={String(pine)} name={pine?'Pine studies':'Local recipes'}>
        {studies.filter(s=>('script_id' in s)===pine).map(s=>
          <Row key={s.id} id={s.id} name={s.name}><StudyLegendActions label={s.name} visible={s.visible}
            onVisibility={()=>actions.onLocalVisibility(s.id)} onSettings={()=>actions.onLocalSettings(s)} onRemove={()=>actions.onLocalRemove(s.id)}/></Row>)}
      </Group>)}
      <Group name="Drawings">{drawings.map(d=>{
        const name=definition(d.kind).name, visible=d.visible!==false;
        return <Row key={d.id} id={d.id} name={<button aria-label={'Select '+name} aria-pressed={selected===d.id}
          onClick={()=>onDrawing(d.id,'select')}>{name}</button>}>
          <button title={(visible?'Hide ':'Show ')+name} disabled={pane.drawings_locked} onClick={()=>onDrawing(d.id,'visibility')}>{visible?<Eye/>:<EyeOff/>}</button>
          <button title={(d.locked?'Unlock ':'Lock ')+name} disabled={pane.drawings_locked} onClick={()=>onDrawing(d.id,'lock')}>{d.locked?<Lock/>:<Unlock/>}</button>
          <button title={'Edit '+name} disabled={pane.drawings_locked} onClick={()=>onDrawing(d.id,'settings')}><Settings2/></button>
          <button title={'Delete '+name} disabled={pane.drawings_locked||d.locked} onClick={()=>onDrawing(d.id,'delete')}><Trash2/></button>
        </Row>;
      })}</Group>
    </div>
  </aside>;
}
