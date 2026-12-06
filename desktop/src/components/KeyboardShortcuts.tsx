import {useEffect, useRef} from 'react';
import {X} from 'lucide-react';

type Binding = [string, string, string?];
const groups: {name: string; bindings: Binding[]}[] = [
  {name:'Navigation and search', bindings:[['Find an instrument','⌘ K','Ctrl K']]},
  {name:'Chart controls', bindings:[['Browse intervals or styles from the chooser','↑ / ↓'],['Choose the focused option','Enter']]},
  {name:'Indicators', bindings:[['Open indicators for the active chart','I']]},
  {name:'Drawings and editing', bindings:[['Undo drawing','⌘ Z','Ctrl Z'],['Redo drawing','⇧ ⌘ Z','Ctrl Y'],['Finish drawing','Enter'],['Delete selected drawing','Backspace / Delete']]},
  {name:'Watchlist', bindings:[['Navigate focused rows','↑ / ↓'],['First or last row','Home / End'],['Move an editable row','⇧ ⌘ ↑ / ↓','Ctrl Shift ↑ / ↓'],['Open row actions','Shift F10']]},
  {name:'Replay', bindings:[['Move the focused replay slider','← / →'],['Activate the focused play or step button','Space / Enter']]},
  {name:'Layout and fullscreen', bindings:[['Maximize or restore the active pane','F'],['Toggle native fullscreen','⌃ ⌘ F','F11'],['Leave focus, pane maximize or fullscreen','Esc']]},
];

export function KeyboardShortcuts({onClose}:{onClose:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  function dismiss() {
    dialog.current?.close();
    onClose();
  }
  return <dialog ref={dialog} role="dialog" aria-labelledby="chart-shortcuts-title" className="chart-shortcuts"
    onCancel={event=>{event.preventDefault();dismiss();}}
    onClick={event=>{if(event.target===dialog.current) {
      const bounds=dialog.current.getBoundingClientRect();
      if(event.clientX<bounds.left || event.clientX>bounds.right || event.clientY<bounds.top || event.clientY>bounds.bottom) dismiss();
    }}} onKeyDown={event=>{
      event.stopPropagation();
      if(event.key==='Escape'){event.preventDefault();dismiss();}
    }}>
    <header><h2 id="chart-shortcuts-title">Keyboard Shortcuts</h2>
      <button autoFocus aria-label="Close keyboard shortcuts" onClick={dismiss}><X size={17}/></button></header>
    <div className="shortcut-list"><table><thead><tr><th scope="col">Action</th><th scope="col">macOS</th><th scope="col">Windows</th></tr></thead>
      {groups.map(group=><tbody key={group.name}><tr><th colSpan={3} scope="rowgroup">{group.name}</th></tr>
        {group.bindings.map(([action,mac,win])=><tr key={action}><th scope="row">{action}</th><td><kbd>{mac}</kbd></td><td><kbd>{win??mac}</kbd></td></tr>)}</tbody>)}
    </table></div>
  </dialog>;
}
