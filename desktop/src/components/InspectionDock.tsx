import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';

const tabs = {tree: 'Object Tree', data: 'Data Window'};
export type InspectionTab = keyof typeof tabs;

export function InspectionDock({tab, onTab, onClose, children}: {
  tab: InspectionTab; onTab: (tab: InspectionTab) => void; onClose: () => void; children: ReactNode;
}) {
  const tabList = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (document.activeElement?.getAttribute('aria-controls') === 'inspection-dock') {
      tabList.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
    }
  }, []);
  return <aside id="inspection-dock" className="chart-data-window" aria-label="Object Tree & Data Window"
    onKeyDown={event => {
      if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
    }}>
    <header><h2>{tabs[tab]}</h2><button type="button" aria-label="Close inspection dock" onClick={onClose}><X size={16}/></button></header>
    <div className="inspection-tabs" ref={tabList} role="tablist" aria-label="Chart inspection" onKeyDown={event => {
      let next: InspectionTab;
      switch (event.key) {
        case 'ArrowRight': case 'ArrowLeft': next = tab === 'tree' ? 'data' : 'tree'; break;
        case 'Home': next = 'tree'; break;
        case 'End': next = 'data'; break;
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
      onTab(next);
      document.getElementById('inspection-tab-' + next)?.focus();
    }}>
      {(['tree','data'] as const).map(key => <button key={key} type="button" role="tab" id={'inspection-tab-' + key}
        aria-selected={tab === key} aria-controls="inspection-content" tabIndex={tab === key ? 0 : -1}
        onClick={() => onTab(key)}>{tabs[key]}</button>)}
    </div>
    <div id="inspection-content" className="inspection-content" role="tabpanel" aria-labelledby={'inspection-tab-' + tab} tabIndex={0}>
      {children}
    </div>
  </aside>;
}
