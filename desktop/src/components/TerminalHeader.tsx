import {ChartTypeMenu} from '../charts/ChartTypeMenu';
import { Activity, Search, Settings2, LayoutGrid, ChevronDown, Check, Sun, Moon, Undo2, Redo2,
  Play, Expand, Shrink, Camera, SlidersHorizontal,
  Scan, ScanLine, Ellipsis, Database, BellPlus, Keyboard } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { OS_NAME, PRIMARY_KEY, FULLSCREEN_HINT, UNDO_HINT, REDO_HINT } from '../platform';
import type { Pane, Workspace } from '../types';
import { useFlags } from '../flags/useFlags';
import { FlagIcon } from './FlagIcon';
import { ColorFlagPicker } from './ColorFlagPicker';
import { IntervalToolbar } from '../charts/IntervalToolbar';
import { KeyboardShortcuts } from './KeyboardShortcuts';

const compactWidth = window.matchMedia('(max-width: 1120px)');
function subscribeWidth(listener: () => void) {
  compactWidth.addEventListener('change', listener);
  return () => compactWidth.removeEventListener('change', listener);
}
const isCompact = () => compactWidth.matches;

export function command(id: string, action: string, value?: unknown) {
  window.dispatchEvent(new CustomEvent('terminal-command', { detail: { id, action, value } }));
}

interface HeaderProps {
  workspace: Workspace;
  pane: Pane;
  layoutMenu: boolean;
  onSearch: () => void;
  onDiagnostics: () => void;
  onChange: (value: Partial<Pane>) => void;
  onCustomIntervals: (custom: NonNullable<Workspace['custom_intervals']>, favorites: NonNullable<Workspace['favorite_intervals']>) => void;
  onFavoriteIntervals: (values: NonNullable<Workspace['favorite_intervals']>) => void;
  onIndicators: () => void;
  onLayoutMenu: () => void;
  onLayout: (n: Workspace['layout']) => void;
  onTheme: () => void;
  onSettings: () => void;
  onSave: () => void;
  saveStatus: string;
  onData: () => void;
  onChartSettings: () => void;
  onSync: (key: 'sync_time' | 'sync_crosshair') => void;
  focused: boolean;
  nativeState: { fullscreen: boolean; transitioning: boolean };
  onNativeFullscreen: () => void;
  onFocus: () => void;
}

export function TerminalHeader({
  workspace, pane, layoutMenu, onSearch, onDiagnostics, onChange, onCustomIntervals, onFavoriteIntervals, onIndicators, onLayoutMenu,
  onLayout, onTheme, onSettings, onChartSettings, onSync, focused,
  nativeState, onNativeFullscreen, onFocus, onSave, saveStatus, onData,
}: HeaderProps) {
  const { flags, assignFlag, removeFlag } = useFlags();
  const [headerPicker, setHeaderPicker] = useState<{ x: number; y: number } | null>(null);
  const layout = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLDetailsElement>(null);
  const layoutButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!layoutMenu) return;
    const dismiss = (event: PointerEvent) => {
      if (!layout.current?.contains(event.target as Node)) onLayoutMenu();
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [layoutMenu, onLayoutMenu]);
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (more.current?.open && !more.current.contains(event.target as Node)) more.current.open = false;
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);
  const compact = useSyncExternalStore(subscribeWidth, isCompact);
  const [shortcuts, setShortcuts] = useState(false);
  function closeOverflow() {
    if (!more.current) return;
    more.current.open = false;
    more.current.querySelector('summary')?.focus();
  }
  const exportChart = <button aria-label="Export active chart" title="Export chart PNG" onClick={() => {
    if (compact) closeOverflow();
    command(pane.id, 'screenshot');
  }}><Camera size={17} />{compact && 'Export chart PNG'}</button>;
  const cid = pane.canonical_id || pane.instrument_id || pane.symbol;
  const flagColor = flags[cid]?.color;

  return (
    <header className="terminal-header">
      <div className="terminal-brand" title="GLOBAL MARKET TERMINAL" data-testid="product-brand" aria-label="GLOBAL MARKET TERMINAL">
        <Activity size={17} /><strong>GMT</strong>
      </div>
      <button className="header-symbol" aria-label="Search stocks and indices" title={`Find an instrument · ${PRIMARY_KEY}K`} onClick={onSearch}>
        <Search size={15} /><strong>{pane.kind === 'index' ? pane.name : pane.symbol.replace(/-EQ$/, '')}</strong><ChevronDown size={12} />
      </button>
      <button
        data-testid="header-symbol-flag" aria-label={flagColor ? `${flagColor.toUpperCase()} flag for ${pane.symbol}` : `Add color flag for ${pane.symbol}`}
        className={`symbol-flag-btn ${flagColor ? 'flagged' : 'unflagged'}`} title={flagColor ? 'Change color flag' : 'Add color flag'}
        onClick={e => {
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          setHeaderPicker({ x: rect.left, y: rect.bottom + 4 });
        }}
      ><FlagIcon color={flagColor} filled={Boolean(flagColor)} size={15} /></button>
      {headerPicker && <ColorFlagPicker symbolName={pane.symbol} currentColor={flagColor} position={headerPicker}
        onSelectColor={col => void assignFlag(pane, col)} onRemoveFlag={() => void removeFlag(cid)} onClose={() => setHeaderPicker(null)} />}
      <div className="toolbar-divider" />
      <IntervalToolbar key={pane.id} value={pane.timeframe} favorites={workspace.favorite_intervals}
        pane={pane} unavailable={workspace.unavailable_interval_preferences} custom={workspace.custom_intervals} used={workspace.panes.map(p => p.timeframe)} onCustom={onCustomIntervals}
        onSelect={timeframe => onChange({timeframe})} onFavorites={onFavoriteIntervals} />
      <ChartTypeMenu label="Active chart type" scope={pane.id} value={pane.chart_type} onChange={chart_type=>onChange({chart_type})}/>
      <button className="header-indicators" aria-label="Indicators" title="Indicators · I" onClick={onIndicators}>
        <SlidersHorizontal size={15} /><span>Indicators</span>
      </button>
      <div className="toolbar-divider" />
      <button className="header-alert" aria-label="Create price alert" title="Create analytical price alert" onClick={() => command(pane.id, 'alert')}>
        <BellPlus size={15}/><span>Alert</span>
      </button>
      <button aria-label="Historical replay" title="Historical candle replay" onClick={() => command(pane.id, 'replay')}>
        <Play size={15} /><span className="replay-word">Replay</span>
      </button>
      <button aria-label="Undo drawing" title={`Undo drawing · ${UNDO_HINT}`} onClick={() => command(pane.id, 'undo')}><Undo2 size={16} /></button>
      <button aria-label="Redo drawing" title={`Redo drawing · ${REDO_HINT}`} onClick={() => command(pane.id, 'redo')}><Redo2 size={16} /></button>
      <div className="grow" />
      <div className="layout-control" ref={layout} onKeyDown={event => {
        if (event.key !== 'Escape' || !layoutMenu) return;
        event.stopPropagation();
        onLayoutMenu();
        layoutButton.current?.focus();
      }}>
        <button ref={layoutButton} aria-label="Chart layout" aria-expanded={layoutMenu} title="Chart layout" onClick={onLayoutMenu}>
          <LayoutGrid size={16} /><span>{workspace.layout}</span>
        </button>
        {layoutMenu && <div className="layout-menu">
          {([1, 2, 4, 6, 8] as const).map(n => <button key={n} aria-label={`Layout ${n}`} aria-pressed={workspace.layout===n} onClick={() => { onLayout(n); layoutButton.current?.focus(); }}>
            <span className="layout-preview" style={{ gridTemplateColumns: `repeat(${n === 1 ? 1 : n <= 4 ? 2 : n === 6 ? 3 : 4},1fr)` }}>
              {Array.from({ length: n }, (_, i) => <i key={i} />)}
            </span>{n === 1 ? 'Single chart' : `${n} charts`}{workspace.layout === n && <Check size={14} />}
          </button>)}
          <label className="sync-option"><input type="checkbox" aria-label="Synchronize time ranges" checked={workspace.sync_time}
            onChange={() => onSync('sync_time')} /> Sync visible dates</label>
          <label className="sync-option"><input type="checkbox" aria-label="Synchronize crosshair" checked={workspace.sync_crosshair}
            onChange={() => onSync('sync_crosshair')} /> Sync crosshair time</label>
        </div>}
      </div>
      <button aria-label="Chart settings" title="Chart appearance" onClick={onChartSettings}><Settings2 size={16} /></button>
      <button aria-label="Toggle theme" title="Dark / light appearance" onClick={onTheme}>{workspace.theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}</button>
      {!compact && exportChart}
      <details className="tool-more" ref={more} onKeyDown={event => {
        if (event.key === 'Escape' && event.currentTarget.open) {
          event.preventDefault(); event.stopPropagation(); closeOverflow();
          return;
        }
        if (!['ArrowDown','ArrowUp','Home','End'].includes(event.key)) return;
        if (!event.currentTarget.open && (event.key === 'Home' || event.key === 'End')) return;
        event.preventDefault(); event.stopPropagation();
        event.currentTarget.open = true;
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 :
          event.key === 'ArrowUp' ? (index <= 0 ? items.length - 1 : index - 1) : (index + 1) % items.length;
        items[next]?.focus();
      }}>
        <summary aria-label="More chart options" title="More chart options"><Ellipsis size={17} /></summary>
        <div className="tool-more-panel">
          <button aria-description={saveStatus} onClick={() => {
            closeOverflow();
            onSave();
          }}>Save workspace</button>
          <button aria-label="Settings" onClick={() => {
            closeOverflow();
            onSettings();
          }}><Settings2 size={14} /> Application settings</button>
          <button aria-pressed={focused} onClick={() => {
            closeOverflow();
            onFocus();
          }}><Scan size={14} /> {focused ? 'Exit focus mode' : 'Enter focus mode'}</button>
          <button onClick={() => {
            closeOverflow();
            command(pane.id, 'fit');
          }}><ScanLine size={14} /> Fit chart to data</button>
          {compact && exportChart}
          <button onClick={() => { closeOverflow(); setShortcuts(true); }}><Keyboard size={15}/> Keyboard Shortcuts</button>
          <button onClick={() => { closeOverflow(); onData(); }}><Database size={14} /> Chart data and source</button>
          <button data-testid="provider-status" onClick={() => { closeOverflow(); onDiagnostics(); }}><Database size={14} /> Market data diagnostics</button>
        </div>
      </details>
      {shortcuts && <KeyboardShortcuts onClose={() => {
        setShortcuts(false);
        more.current?.querySelector('summary')?.focus();
      }}/>}
      <button data-testid="macos-fullscreen" aria-label={nativeState.fullscreen ? `Exit ${OS_NAME} Fullscreen` : `Enter ${OS_NAME} Fullscreen`}
        aria-pressed={nativeState.fullscreen} title={`Native ${OS_NAME} fullscreen · ${FULLSCREEN_HINT}`}
        disabled={nativeState.transitioning} onClick={onNativeFullscreen}>{nativeState.fullscreen ? <Shrink size={16} /> : <Expand size={16} />}</button>
    </header>
  );
}
