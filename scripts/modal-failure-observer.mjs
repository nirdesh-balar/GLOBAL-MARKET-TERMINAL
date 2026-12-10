// Runs in the owned renderer. Do not read input values, dialog text or window titles.
export function installModalObserver() {
  const selector = '.modal-backdrop,[role="dialog"]';
  const records = [], identities = new WeakMap();
  const start = performance.now();
  let next = 0;
  function identity(node) {
    if (!node) return null;
    if (!identities.has(node)) identities.set(node,++next);
    return identities.get(node);
  }
  function category(dialog) {
    if (!dialog) return 'unknown';
    if (dialog.matches('.indicator-manager')) return 'indicators';
    if (dialog.matches('.search-modal')) return 'search';
    return 'other-dialog';
  }
  function target(node) {
    if (!node) return 'unknown';
    const label = node.closest('button')?.getAttribute('aria-label');
    if (label === 'Close indicators') return 'close-indicators';
    if (label === 'Indicators' || node.closest('[title="Indicators"]')) return 'indicators-trigger';
    if (node.closest('[role="dialog"]')) return 'dialog';
    if (node.closest('.modal-backdrop')) return 'backdrop';
    if (node.closest('.pane-toolbar')) return 'header';
    return 'other';
  }
  function active() {
    return Number(document.querySelector('.chart-pane.active')?.getAttribute('data-testid')?.match(/^pane-([0-7])$/)?.[1] ?? -1);
  }
  function add(kind, data) {
    if (records.length === 32) records.shift();
    records.push({kind,ms:Math.round(performance.now()-start),pane:active(),...data});
  }
  function modal(kind,node) {
    const backdrop = node.closest('.modal-backdrop');
    const dialog = node.matches('[role="dialog"]') ? node : node.querySelector('[role="dialog"]');
    add(kind,{target:node.matches('.modal-backdrop')?'backdrop':'dialog',category:category(dialog),id:identity(node),backdrop:identity(backdrop)});
  }
  new MutationObserver(changes=>{
    for (const change of changes) {
      for (const [kind,nodes] of [['unmount',change.removedNodes],['mount',change.addedNodes]]) {
        for (const node of nodes) {
          if (node.nodeType !== 1) continue;
          if (node.matches(selector)) modal(kind,node);
          for (const child of node.querySelectorAll(selector)) modal(kind,child);
        }
      }
    }
  }).observe(document.documentElement,{childList:true,subtree:true});
  for (const kind of ['pointerdown','pointerup','click','focusin','keydown']) {
    document.addEventListener(kind,event=>{
      const to = target(event.target);
      if (!['close-indicators','indicators-trigger','header','dialog','backdrop'].includes(to)) return;
      if (kind==='keydown' && !['Escape','Enter','Tab'].includes(event.key)) return;
      add(kind,{target:to});
    },{capture:true,passive:true});
  }
  window.__gmtReadModalFailure = () => {
    const header = document.querySelector('[data-testid="pane-0"] .pane-toolbar');
    const rect = header?.getBoundingClientRect();
    const hit = rect && document.elementFromPoint(Math.floor(rect.left+header.clientLeft+1),Math.floor(rect.top+header.clientTop+12));
    const backdrop = hit?.closest('.modal-backdrop');
    const owner = backdrop?.querySelector('[role="dialog"]');
    return {history:records.slice(),snapshot:{pane:active(),focus:target(document.activeElement),
      hit:target(hit),backdrop:identity(backdrop),category:category(owner),
      dialogs:[...document.querySelectorAll(selector)].slice(0,8).map(node=>({
        target:node.matches('.modal-backdrop')?'backdrop':'dialog',id:identity(node),
        category:category(node.matches('[role="dialog"]')?node:node.querySelector('[role="dialog"]')),
        visible:node.getClientRects().length>0 && getComputedStyle(node).visibility==='visible',
        backdrop:identity(node.closest('.modal-backdrop')),
      }))}};
  };
}
