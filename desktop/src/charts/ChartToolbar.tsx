import {ChartTypeMenu} from './ChartTypeMenu';
import { ChevronDown, SlidersHorizontal, Maximize2, Minimize2 } from 'lucide-react';
import type { Pane } from '../types';
import { TimeframeSelector } from './TimeframeSelector';
import { symbolLabel } from '../services/api';

interface ChartToolbarProps {
  pane: Pane;
  singleChart: boolean;
  expanded: boolean;
  onSearch: () => void;
  onChange: (value: Partial<Pane>) => void;
  onIndicators: () => void;
  onExpand: () => void;
  onAlert: () => void;
}

export function ChartToolbar({
  pane, singleChart, expanded,
  onSearch, onChange, onIndicators, onExpand, onAlert,
}: ChartToolbarProps) {
  if (singleChart) return null;
  return (
    <header className="pane-toolbar">
      <button className="pane-symbol" title="Change this chart’s instrument" onClick={onSearch}>
        <span>{pane.kind === 'index' ? pane.name : symbolLabel(pane.symbol)}</span><ChevronDown size={13} />
      </button>
      <div className="divider" />
      <TimeframeSelector paneId={pane.id} value={pane.timeframe} onChange={timeframe => onChange({ timeframe })} />
      <ChartTypeMenu label={`Chart type pane ${pane.id}`} scope={pane.id} value={pane.chart_type}
        onChange={chart_type=>onChange({chart_type})}/>
      <div className="grow" />
      <button aria-label={`Create alert pane ${pane.id}`} onClick={onAlert}>Alert</button>
      <button aria-label={`Indicators pane ${pane.id}`} onClick={onIndicators}>
        <SlidersHorizontal size={15} /><span className="indicator-word">Indicators</span>
      </button>
      <button data-testid={`pane-maximize-${pane.id}`} aria-label={`${expanded ? 'Restore' : 'Maximize'} chart ${pane.id}`}
        title={expanded ? 'Restore all chart panes' : 'Maximize chart pane'} aria-pressed={expanded} onClick={onExpand}>
        {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
      </button>
    </header>
  );
}
