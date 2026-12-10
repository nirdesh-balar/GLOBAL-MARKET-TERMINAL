const known=(value,choices)=>choices.includes(value)?value:'unknown';
const flag=value=>typeof value==='boolean'?value:null;
const integer=(value,max)=>Number.isFinite(value)&&value>=0?Math.min(max,Math.round(value)):null;
const target=value=>known(value,['close-indicators','indicators-trigger','header','dialog','backdrop','other']);
const category=value=>known(value,['indicators','search','other-dialog']);
const ident=value=>integer(value,65535);
function row(event) {
  return {target:target(event?.target),category:category(event?.category),id:ident(event?.id),backdrop:ident(event?.backdrop)};
}
export function modalSummary(value,headerAttempt) {
  const snap=value?.snapshot;
  return {phase:headerAttempt?'select-pane-0':'other',intended:headerAttempt?'header':'unknown',
    observed:!!snap,pane:integer(snap?.pane,7),focus:target(snap?.focus),hit:target(snap?.hit),
    owner:category(snap?.category),backdrop:ident(snap?.backdrop),
    dialogs:Array.isArray(snap?.dialogs)?snap.dialogs.slice(0,8).map(x=>({...row(x),visible:flag(x?.visible)})):[],
    history:Array.isArray(value?.history)?value.history.slice(-32).map(e=>({...row(e),
      kind:known(e?.kind,['mount','unmount','pointerdown','pointerup','click','focusin','keydown']),
      ms:integer(e?.ms,3600000),pane:integer(e?.pane,7)})):[]};
}
export function fullscreenSummary(raw,renderer,owner,phase) {
  const matched=Number.isInteger(owner?.pid)&&owner.pid>0&&owner.pid===raw?.pid&&Number.isInteger(owner.window)&&owner.window>0&&owner.window===raw.window;
  const r=matched?raw:null;
  let outcome='unknown';
  if (r?.enterCalls===1 && r.entries===1 && !r.native?.failures) {
    if (r.exitCalls===0 && r.leaves===0 && r.full===true) outcome='entered';
    if (r.exitCalls===1 && r.leaves===1 && r.full===false) outcome='entered-and-exited';
  }
  else if (phase==='enter' && renderer?.clicked===true && renderer.sawPending===true && r?.enterCalls===1 && r.exitCalls===0 && r.entries===0 && r.leaves===0 && r.full===false &&
    r.native?.beginnings===1 && r.native.failures===1 && r.native.failureMs>=0 && r.native.failureMs<=r.elapsed) outcome='appkit-entry-cancelled';
  return {phase:known(phase,['setup','enter','after-entry']),deadlineMs:15000,outcome,
    sameWindow:matched,window:ident(r?.window),callsEnter:ident(r?.enterCalls),callsExit:ident(r?.exitCalls),
    entries:ident(r?.entries),leaves:ident(r?.leaves),fullscreen:flag(r?.full),visible:flag(r?.visible),focused:flag(r?.focused),
    requestVisible:flag(r?.requestVisible),requestFocused:flag(r?.requestFocused),nativeBeginnings:ident(r?.native?.beginnings),
    nativeFailures:ident(r?.native?.failures),failureMs:r?.native?.failures===1?integer(r.native.failureMs,3600000):null,
    clicked:flag(renderer?.clicked),sawPending:flag(renderer?.sawPending),pending:flag(renderer?.pending),
    rendererInvocation:'unknown',ipcReceipt:'unknown'};
}
