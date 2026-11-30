import {ChartTypeMenu} from './ChartTypeMenu';
import { ChevronDown, Maximize2, Minimize2 } from 'lucide-react';
import type { Pane } from '../types';
import { TimeframeSelector } from './TimeframeSelector';
import { symbolLabel } from '../services/api';

interface ChartToolbarProps {
  pane: Pane;
  singleChart: boolean;
  expanded: boolean;
  onSearch: () => void;
  onChange: (value: Partial<Pane>) => void;
  onExpand: () => void;
}

export function ChartToolbar({
  pane, singleChart, expanded,
  onSearch, onChange, onExpand,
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
      <button data-testid={`pane-maximize-${pane.id}`} aria-label={`${expanded ? 'Restore' : 'Maximize'} chart ${pane.id}`}
        title={expanded ? 'Restore all chart panes' : 'Maximize chart pane'} aria-pressed={expanded} onClick={onExpand}>
        {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
      </button>
    </header>
  );
}
