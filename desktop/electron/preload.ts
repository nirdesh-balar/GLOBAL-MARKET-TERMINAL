import { contextBridge, ipcRenderer } from 'electron';
// Only return a boolean for a main-initiated drain. No IPC or nonce crosses the bridge.
let flushWorkspace:(()=>Promise<boolean>)|undefined;
ipcRenderer.on('drain-workspace',async(_event,id)=>{
  let ok=false;
  try{ok=!!flushWorkspace && await flushWorkspace()===true;}
  catch{ok=false;}
  finally{ipcRenderer.send('workspace-drained',id,ok);}
});
contextBridge.exposeInMainWorld('terminal',{
  platform:process.platform,
  updateControl:(action:'status'|'check'|'preferences'|'restart',value?:boolean)=>ipcRenderer.invoke('application-updates',action,value),
  onUpdateState:(callback:(state:unknown)=>void)=>{const listener=(_event:unknown,state:unknown)=>callback(state);ipcRenderer.on('application-update-state',listener);return()=>ipcRenderer.removeListener('application-update-state',listener);},
  onMarketStream:(callback:(value:unknown)=>void)=>{const listener=(_event:unknown,value:unknown)=>callback(value);ipcRenderer.on('market-stream',listener);return()=>ipcRenderer.removeListener('market-stream',listener);},
  onLifecycle:(callback:(state:'suspend'|'resume')=>void)=>{const listener=(_event:unknown,state:unknown)=>{if(state==='suspend'||state==='resume')callback(state);};ipcRenderer.on('app-lifecycle',listener);return()=>ipcRenderer.removeListener('app-lifecycle',listener);},
  notificationControl:(action:string,value?:unknown)=>ipcRenderer.invoke('alert-notifications',action,value),
  onAlertNavigation:(callback:(id:string)=>void)=>{const listener=(_event:Electron.IpcRendererEvent,id:string)=>{if(typeof id==='string'&&/^[a-f0-9]{32}$/.test(id))callback(id);};ipcRenderer.on('alert-navigation',listener);return()=>ipcRenderer.removeListener('alert-navigation',listener);},
  request:async(path:string,method='GET',body?:unknown,requestId?:string,structured=false)=>{const result=await ipcRenderer.invoke('api',path,method,body,requestId);if(result?.__terminal_error&&!structured){const {message,...details}=result.__terminal_error;throw Object.assign(new Error(message),details);}return result;},
  selectDrawingImage:()=>ipcRenderer.invoke('select-drawing-image'),
  performanceDiagnostics:()=>ipcRenderer.invoke('performance-diagnostics'),
  windowControl:(action:unknown)=>ipcRenderer.invoke('window-control',action),
  onWorkspaceFlush:(callback:()=>Promise<boolean>)=>{
    flushWorkspace=callback;
    return ()=>{if(flushWorkspace===callback)flushWorkspace=undefined;};
  },
  onWindowState:(callback:(state:{fullscreen:boolean;transitioning:boolean})=>void)=>{const handler=(_event:unknown,state:{fullscreen:boolean;transitioning:boolean})=>{if(state&&typeof state.fullscreen==='boolean'&&typeof state.transitioning==='boolean')callback(state);};ipcRenderer.on('window-state',handler);return()=>ipcRenderer.removeListener('window-state',handler);},
  watchlistFile:(action:'import'|'export'|'export-excel',id?:string,extra?:unknown)=>ipcRenderer.invoke('watchlist-file',action,id,extra),
  pineFile:(action:'import'|'export',data?:string)=>ipcRenderer.invoke('pine-file',action,data),
  drawingFile:(action:'import'|'export',data?:string)=>ipcRenderer.invoke('drawing-file',action,data),
  cancel:(requestId:string)=>ipcRenderer.send('cancel',requestId),
  selectFiles:(kind:string,symbol?:string)=>ipcRenderer.invoke('select-files',kind,symbol),
  exportScreenerCSV:(data:unknown)=>ipcRenderer.invoke('screener-csv',data),
  exportScreenshot:(data:string,name:string)=>ipcRenderer.invoke('save-chart-image',data,name),
  openExternal:(url:string)=>ipcRenderer.invoke('external',url),
});
