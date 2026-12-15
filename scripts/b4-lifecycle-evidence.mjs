import {boundedNativeOperation} from './native-cleanup.mjs';

// Serialized by Playwright. Only the verified offline test window is observed.
// No screen coordinates, text, URLs, paths, identities or key values are exported.
export function observeB4Input({app,BrowserWindow,screen},pid) {
  if (app.isPackaged || process.pid!==pid || process.env.IMT_AUTOMATED_TEST!=='1' ||
      process.env.IMT_OFFLINE!=='1' || process.env.IMT_UI_FIXTURE!=='1' || process.env.IMT_B4_UI!=='1') return null;
  const windows=BrowserWindow.getAllWindows();
  if (windows.length!==1) return null;
  const w=windows[0], input=[], lifecycle=[], off=[];
  let dropped=0,errors=0,stopped=false;
  const now=()=>Math.round(performance.now()*1000);
  function add(rows,limit,row) {
    if (rows.length===limit) { rows.shift(); dropped++; }
    rows.push(row);
  }
  function listen(emitter,event,fn) {
    const cb=(...args)=>{try {if (!stopped) fn(...args);} catch {errors++;}};
    emitter.on(event,cb);
    off.push(()=>emitter.off(event,cb));
  }
  function finish() {
    stopped=true;
    for (const dispose of off.splice(0).reverse()) try {dispose();} catch {errors++;}
    return {origin:performance.timeOrigin,input,lifecycle,dropped,errors};
  }
  try {
    const state=kind=>add(lifecycle,24,{kind,us:now(),focus:w.isFocused(),visible:w.isVisible()});
    for (const k of ['focus','blur','resize','hide','show','close']) listen(w,k,()=>state(k));
    for (const k of ['dom-ready','did-finish-load','render-process-gone','unresponsive'])
      listen(w.webContents,k,()=>state(k));
    listen(app,'before-quit',()=>state('before-quit'));
    listen(w,'closed',finish);
    listen(w.webContents,'before-mouse-event',(_,m)=>{
      if (!['mouseMove','mouseLeave','mouseEnter','mouseDown','mouseUp'].includes(m.type)) return;
      const us=now(), b=w.getContentBounds(), p=screen.getCursorScreenPoint();
      const inside=p.x>=b.x && p.x<b.x+b.width && p.y>=b.y && p.y<b.y+b.height;
      const n=x=>Number.isFinite(x)?x:null;
      add(input,48,{us,kind:m.type,x:n(m.x),y:n(m.y),focus:w.isFocused(),inside});
    });
    state('armed');
    return {finish};
  } catch {finish();return null;}
}

// No new successful-path await. The native runner already publishes process,
// Playwright and marker settlement after the failure snapshot, even on timeout.
export function b4Lifecycle() {
  const marks=[];
  let launch=0, pending;
  function mark(kind) {
    if (!['begin','verified','window','ready','failure'].includes(kind)) return;
    if (marks.length===20) marks.shift();
    marks.push({launch,kind,us:Math.round(performance.now()*1000)});
  }
  return {
    mark,
    begin(){pending=undefined;launch++;mark('begin');},
    attach(app) {
      mark('verified');
      if (process.env.GMT_MAC_TEST_EXE) return;
      try {
        pending=app.evaluateHandle(observeB4Input,app.process().pid).catch(()=>null);
      } catch { /* A missing observer cannot interrupt startup. */ }
    },
    async failure() {
      mark('failure');
      const report={origin:performance.timeOrigin,unit:'us from each performance origin',marks:[...marks],main:null};
      try {
        report.main=await boundedNativeOperation('Read B4 input',async()=>{
          const h=await pending;
          if (!h) return null;
          try {return await h.evaluate(p=>p?.finish()??null);}
          finally {await h.dispose().catch(()=>{});}
        },450);
      } catch {report.partial=true;}
      if (Buffer.byteLength(JSON.stringify(report,null,4))>24576) return {oversize:true,marks:report.marks};
      return report;
    }
  };
}
