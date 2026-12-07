import { Bell, ChartNoAxesCombined, Layers3, LayoutGrid, List, ScanSearch } from 'lucide-react';
import type { Ref } from 'react';

interface WorkspaceRailProps {
  watchlistOpen: boolean;
  orderFlowOpen: boolean;
  orderFlowButton: Ref<HTMLButtonElement>;
  onWatchlist: () => void;
  onScanner: () => void;
  onAlerts: () => void;
  onGrid: () => void;
  onData: () => void;
  onInspect: () => void;
  inspectionOpen: boolean;
  inspectionButton: Ref<HTMLButtonElement>;
  onOrderFlow: () => void;
}

export function WorkspaceRail({ watchlistOpen, orderFlowOpen, orderFlowButton, onWatchlist, onScanner, onAlerts, onGrid, onData, onInspect, inspectionButton, inspectionOpen, onOrderFlow }: WorkspaceRailProps) {
  return (
    <nav className="analysis-rail" aria-label="Chart analysis">
      <button type="button" title="Show or hide watchlist" aria-label="Toggle sidebar" aria-expanded={watchlistOpen} onClick={onWatchlist}>
        <List size={19} />
      </button>
      <button type="button" title="Market scanner" aria-label="Screener workspace" onClick={onScanner}>
        <ScanSearch size={18} />
      </button>
      <button type="button" title="Local analytical alerts" aria-label="Alerts workspace" onClick={onAlerts}>
        <Bell size={18} />
      </button>
      <button type="button" title="Chart Grid" aria-label="Chart Grid workspace" onClick={onGrid}>
        <LayoutGrid size={18} />
      </button>
      <button className="inspection-toggle" ref={inspectionButton} type="button" title="Object Tree &amp; Data Window" aria-label="Object Tree &amp; Data Window"
        aria-expanded={inspectionOpen} aria-controls="inspection-dock" onClick={onInspect}
        onKeyDown={e=>{if(inspectionOpen&&e.key==='Escape'){e.stopPropagation();onInspect();}}}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
          <rect x="3" y="3" width="7" height="7" rx="1.5"/>
          <rect x="14" y="14" width="7" height="7" rx="1.5"/>
          <path d="M10 6.5h7.5V14M6.5 10v7.5H14"/>
        </svg>
      </button>
      <button ref={orderFlowButton} type="button" title="Public Order Flow" aria-label="Order Flow" aria-expanded={orderFlowOpen} onClick={onOrderFlow}>
        <Layers3 size={18} />
      </button>
      <div className="analysis-rail-spacer" />
      <button type="button" title="Chart data" aria-label="Inspect active chart data" onClick={onData}>
        <ChartNoAxesCombined size={18} />
      </button>
    </nav>
  );
}
