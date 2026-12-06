import {useId, useRef, useState, type KeyboardEvent} from 'react';
import {Check, ChevronDown, Star} from 'lucide-react';
import type {Timeframe} from '../types';
import {frames, timeframeLabel} from './TimeframeSelector';
import './interval-toolbar.css';

const groups = [
  {name:'Minutes', suffix:'m'}, {name:'Hours', suffix:'h'}, {name:'Days', suffix:'d'},
  {name:'Weeks', suffix:'w'}, {name:'Months', suffix:'M'}, {name:'Years', suffix:'Y'},
];

export function IntervalToolbar({value, favorites = frames, onSelect, onFavorites}: {
  value: Timeframe; favorites?: Timeframe[];
  onSelect: (interval: Timeframe) => void; onFavorites: (intervals: Timeframe[]) => void;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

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
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(`button[data-column="${column}"]`));
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (i + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
    event.preventDefault();
    event.stopPropagation();
    buttons[next].focus();
  }

  return <>
    <div className="timeframe-toolbar">
      {frames.filter(frame => favorites.includes(frame)).map(frame =>
        <button key={frame} aria-label={`Active timeframe ${frame}`} aria-pressed={value === frame}
          className={value === frame ? 'selected' : ''} onClick={() => onSelect(frame)}>{timeframeLabel(frame)}</button>
      )}
    </div>
    <button ref={trigger} className="interval-trigger" popoverTarget={id} aria-haspopup="dialog"
      aria-label="Active timeframe menu" aria-expanded={open} title={`Choose interval · ${timeframeLabel(value)}`}
      onKeyDown={event => {
        if (event.key === 'ArrowDown') { event.preventDefault(); panel.current?.showPopover(); }
      }}>
      {!favorites.includes(value) && timeframeLabel(value)}<ChevronDown size={14}/>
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
        if (visible) panel.current?.querySelector<HTMLButtonElement>('[data-column="interval"][aria-pressed="true"]')?.focus();
      }}>
      {groups.map(({name, suffix}) => <section key={name} aria-label={name}>
        <h3>{name}</h3>
        {frames.filter(frame => frame.endsWith(suffix)).map(frame => {
          const label = timeframeLabel(frame), favorite = favorites.includes(frame);
          return <div className="interval-row" key={frame}>
            <button data-column="interval" aria-label={`Select ${frame} interval`} aria-pressed={frame === value}
              onClick={() => { if (frame !== value) onSelect(frame); close(); }}>
              {label}{frame === value && <Check size={14}/>}
            </button>
            <button data-column="favorite" aria-label={`Favorite interval ${frame}`} aria-pressed={favorite}
              title={favorite ? `Remove ${label} from favorites` : `Add ${label} to favorites`}
              onClick={() => onFavorites(frames.filter(item => item === frame ? !favorite : favorites.includes(item)))}>
              <Star size={15} fill={favorite ? 'currentColor' : 'none'}/>
            </button>
          </div>;
        })}
      </section>)}
    </div>
  </>;
}
