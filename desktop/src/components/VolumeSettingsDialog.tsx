import { useContext, useState } from 'react';
import {StudySettingsShell} from './StudySettingsShell';
import {StudyDefaults} from './StudyDefaults';
import {defaultVolumeSettings} from '../charts/volumeIndicator';
import type { VolumeSettings } from '../types';
import { getVolumeColors } from '../charts/appearance';

export function VolumeSettingsDialog({ value, theme, onSave, onClose }: {
  value: VolumeSettings;
  theme: 'dark' | 'light';
  onSave: (value: VolumeSettings) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const defaults = getVolumeColors(theme);
  const saved=useContext(StudyDefaults);
  return <StudySettingsShell title="Volume settings" label="Volume settings" closeLabel="Close Volume settings" initialTab="Style" parameters={false}
    inputs={<p>Volume from chart candles · Main chart overlay</p>}
    value={draft.presentation} onPresentation={presentation=>setDraft({...draft,presentation})}
    onReset={()=>setDraft({...value,presentation:undefined,up_color:null,down_color:null})}
    onDefault={()=>saved.saveVolume({...defaultVolumeSettings,up_color:draft.up_color,down_color:draft.down_color,presentation:draft.presentation})}
    onClose={onClose} onApply={()=>{onSave(draft);onClose()}} style={<>
        <label>Up bar color<input type="color" value={draft.up_color ?? defaults.bullish.slice(0, 7)}
          onChange={event=>setDraft({ ...draft, up_color: event.target.value })}/></label>
        <label>Down bar color<input type="color" value={draft.down_color ?? defaults.bearish.slice(0, 7)}
          onChange={event=>setDraft({ ...draft, down_color: event.target.value })}/></label>
        <button className="text-link" onClick={()=>setDraft({ ...draft, up_color: null, down_color: null })}>Use theme colors</button>
    </>}/>;
}
