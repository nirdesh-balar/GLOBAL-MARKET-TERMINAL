import type {IpcMain, IpcMainEvent, WebContents} from 'electron';
import {randomUUID} from 'node:crypto';

// The existing three seconds cover both the renderer debounce and writes already
// handed to Electron. Acknowledgement must come from this window and this quit.
export async function drainQuitSaves(ipc:IpcMain, contents:WebContents|undefined, pending:Set<Promise<unknown>>) {
  const id=randomUUID();
  let timer:ReturnType<typeof setTimeout>;
  let receive:(event:IpcMainEvent, nonce:unknown, ok:unknown)=>void;
  const renderer=new Promise<boolean>(resolve=>{
    receive=(event,nonce,ok)=>{
      if(nonce===id && event.sender===contents && contents && !contents.isDestroyed() &&
         event.senderFrame===contents.mainFrame) resolve(ok===true);
    };
    if(!contents || contents.isDestroyed() || contents.isCrashed())return resolve(false);
    ipc.on('workspace-drained',receive);
    contents.send('drain-workspace',id);
  });
  const settle=async()=> (await Promise.allSettled([...pending])).every(r=>r.status==='fulfilled');
  const writes=Promise.all([renderer.catch(()=>false),settle()]).then(async results=>{
    const final=await settle();
    return final && results.every(Boolean) ? 'confirmed' : 'unconfirmed';
  });
  const deadline=new Promise<'timeout'>(resolve=>{timer=setTimeout(()=>resolve('timeout'),3000);});
  try{return await Promise.race([writes,deadline]);}
  finally{clearTimeout(timer!);ipc.removeListener('workspace-drained',receive!);}
}
