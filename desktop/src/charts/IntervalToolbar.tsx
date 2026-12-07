import {useId, useRef, useState, type KeyboardEvent} from 'react';
import {Check, ChevronDown, Star} from 'lucide-react';
import {intervalCapability, intervalUnits, limits, type IntervalUnit} from './advancedIntervals';
import type {Pane, Timeframe} from '../types';
import {frames, timeframeLabel} from './TimeframeSelector';
import './interval-toolbar.css';

const groups = [
  {name:'Minutes', suffix:'m'}, {name:'Hours', suffix:'h'}, {name:'Days', suffix:'d'},
  {name:'Weeks', suffix:'w'}, {name:'Months', suffix:'M'}, {name:'Years', suffix:'Y'},
];

export function IntervalToolbar({value, favorites = frames, pane, custom = [], unavailable = [], used, onCustom, onSelect, onFavorites}: {
  value: Timeframe; favorites?: Timeframe[]; pane: Pane; custom?: Timeframe[]; unavailable?: string[]; used: Timeframe[];
  onCustom: (custom: Timeframe[], favorites: Timeframe[]) => void;
  onSelect: (interval: Timeframe) => void; onFavorites: (intervals: Timeframe[]) => void;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  const [adding, setAdding] = useState(false);
  const [amount, setAmount] = useState('10');
  const [unit, setUnit] = useState<IntervalUnit>('m');
  const inventory = [...frames, ...custom];
  const pinnedCustom = custom.filter(frame => favorites.includes(frame));
  const pinnedDefault = frames.filter(frame => favorites.includes(frame));
  const quick = [...pinnedDefault.slice(0, Math.max(0, 10-pinnedCustom.length)), ...pinnedCustom].slice(0, 10);
  const candidate = (amount + unit) as Timeframe;
  const capability = intervalCapability(candidate, pane);
  const reason = inventory.includes(candidate) ? 'This interval already exists.' :
    custom.length >= 16 ? 'Remove a custom interval before adding another.' : capability.error;

  function close() {
    panel.current?.hidePopover();
    trigger.current?.focus();
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    const column = (event.target as HTMLElement).closest('button')?.dataset.column;
    if (!column) return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(`button[data-column="${column}"]:not(:disabled)`));
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (i + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
    event.preventDefault();
    event.stopPropagation();
    buttons[next].focus();
  }

  return <>
    <div className="timeframe-toolbar">
      {quick.map(frame =>
        <button key={frame} disabled={custom.includes(frame) && !!intervalCapability(frame,pane).error}
          title={custom.includes(frame) ? intervalCapability(frame,pane).error : undefined} aria-label={`Active timeframe ${frame}`} aria-pressed={value === frame}
          className={value === frame ? 'selected' : ''} onClick={() => onSelect(frame)}>{timeframeLabel(frame)}</button>
      )}
    </div>
    <button ref={trigger} className="interval-trigger" popoverTarget={id} aria-haspopup="dialog"
      aria-label="Active timeframe menu" aria-expanded={open} title={`Choose interval · ${timeframeLabel(value)}`}
      onKeyDown={event => {
        if (event.key === 'ArrowDown') { event.preventDefault(); panel.current?.showPopover(); }
      }}>
      {!quick.includes(value) && timeframeLabel(value)}<ChevronDown size={14}/>
    </button>
    <div id={id} ref={panel} popover="auto" className="interval-popover" role={open ? 'dialog' : undefined}
      aria-label="Chart intervals" onKeyDown={navigate}
      onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node) && event.relatedTarget !== trigger.current)
          panel.current?.hidePopover();
      }}
      onToggle={event => {
        const visible = event.newState === 'open';
        setOpen(visible);
        if (!visible) setAdding(false);
        if (visible) panel.current?.querySelector<HTMLButtonElement>('[data-column="interval"][aria-pressed="true"]')?.focus();
      }}>
      <button type="button" aria-expanded={adding} onClick={() => setAdding(v => !v)}>Add custom interval</button>
      {unavailable.length>0 && <small role="status">Unavailable saved intervals · {unavailable.join(', ')}</small>}
      {adding && <form className="custom-interval-form" onSubmit={event => {
        event.preventDefault();
        if (!reason) {onCustom([...custom, candidate], favorites); setAdding(false);}
      }}>
        <label>Count<input aria-label="Interval count" type="number" min="1" max={limits[unit]}
          value={amount} onChange={event => setAmount(event.target.value)}/></label>
        <label>Unit<select aria-label="Interval unit" value={unit} onChange={event => setUnit(event.target.value as IntervalUnit)}>
          {Object.entries(intervalUnits).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <small role="status">{reason || (candidate + ' from ' + capability.source + ' · Historical only. Session coverage is verified when loaded.')}</small>
        <button type="submit" disabled={!!reason}>Add interval</button>
      </form>}
      {groups.map(({name, suffix}) => <section key={name} aria-label={name}>
        <h3>{name}</h3>
        {inventory.filter(frame => frame.endsWith(suffix)).sort((a,b) => parseInt(a)-parseInt(b)).map(frame => {
          const label = timeframeLabel(frame), favorite = favorites.includes(frame);
          const unsupported = custom.includes(frame) ? intervalCapability(frame, pane).error : undefined;
          return <div title={unsupported} className="interval-row" key={frame}>
            <button data-column="interval" aria-label={`Select ${frame} interval`} aria-pressed={frame === value} disabled={!!unsupported}
              onClick={() => { if (frame !== value) onSelect(frame); close(); }}>
              {label}{frame === value && <Check size={14}/>}
            </button>
            <button data-column="favorite" aria-label={`Favorite interval ${frame}`} aria-pressed={favorite}
              title={favorite ? `Remove ${label} from favorites` : `Add ${label} to favorites`}
              onClick={() => onFavorites(inventory.filter(item => item === frame ? !favorite : favorites.includes(item)))}>
              <Star size={15} fill={favorite ? 'currentColor' : 'none'}/>
            </button>
            {custom.includes(frame) && <button aria-label={'Delete custom interval '+frame}
              disabled={used.includes(frame)} title={used.includes(frame) ? 'Select a different interval on each chart using this interval first.' : 'Delete custom interval'}
              onClick={() => onCustom(custom.filter(v => v !== frame), favorites.filter(v => v !== frame))}>×</button>}
          </div>;
        })}
      </section>)}
    </div>
  </>;
}
