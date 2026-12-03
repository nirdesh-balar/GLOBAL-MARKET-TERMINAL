import type {BrowserWindow} from 'electron';
export function windowControls(getWindow:()=>BrowserWindow|undefined){
 let pending:boolean|null=null;
 let confirmedFullscreen=false;
 const fullscreen=()=>process.platform==='darwin'?confirmedFullscreen:!!getWindow()?.isFullScreen();
 const state=()=>({fullscreen:fullscreen(),transitioning:pending!==null});
 function observe(w:BrowserWindow){
  confirmedFullscreen=w.isFullScreen();
  const complete=(target:boolean)=>{
   if(w!==getWindow()||w.isDestroyed())return;
   confirmedFullscreen=target;
   w.webContents.send('window-state',state());
  };
  w.on('enter-full-screen',()=>complete(true));
  w.on('leave-full-screen',()=>complete(false));
 }
 async function control(action:unknown){
  const w=getWindow();if(!w||w.isDestroyed())throw Error('Window is unavailable');
  if(action==='status')return state();if(!['toggle','enter','exit'].includes(String(action)))throw Error('Window operation not allowed');
  const settled=fullscreen();
  // AppKit can change the queried flag before Electron confirms the Space.
  // A request during that interval must not reverse a native-button transition.
  if(pending!==null||w.isFullScreen()!==settled)return state();
  const target=action==='toggle'?!settled:action==='enter';
  if(target===settled)return state();
  pending=target;w.webContents.send('window-state',state());
  try{await new Promise<void>((resolve,reject)=>{
   const remove=()=>{if(target)w.removeListener('enter-full-screen',done);else w.removeListener('leave-full-screen',done);};
   const done=()=>{clearTimeout(timeout);remove();resolve();};
   const timeout=setTimeout(()=>{
    remove();
    if(w.isFullScreen()===target){confirmedFullscreen=target;resolve();}
    else reject(Error('Native fullscreen transition timed out; use the window menu to retry'));
   },10000);
   if(target)w.once('enter-full-screen',done);else w.once('leave-full-screen',done);w.setFullScreen(target);
  });}finally{pending=null;if(!w.isDestroyed())w.webContents.send('window-state',state());}
  return state();
 }
 return {control,observe};
}
