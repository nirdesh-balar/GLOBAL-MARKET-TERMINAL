import {dialog,type BrowserWindow} from 'electron';
import {constants} from 'node:fs';
import {open} from 'node:fs/promises';
import {extname} from 'node:path';
import {maxSourceLength,validateSourceText} from '../src/studies/pineSource';

const flags=(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0);
const limit=4*maxSourceLength;
const filters=[{name:'UTF-8 Pine source',extensions:['pine','txt']}];

// The renderer never supplies or receives a path. Operate on the chosen regular
// file through one handle and cap reads even if it grows after selection.
export async function pineFile(window:BrowserWindow,action:unknown,data:unknown){
  if(action==='import'){
    const choice=await dialog.showOpenDialog(window,{title:'Import Pine source',properties:['openFile'],filters});
    if(choice.canceled)return null;
    const [path]=choice.filePaths;
    if(choice.filePaths.length!==1||!['.pine','.txt'].includes(extname(path).toLowerCase()))
      throw Error('Choose a single .pine or .txt file.');
    const file=await open(path,constants.O_RDONLY|flags);
    try{
      const info=await file.stat();
      if(!info.isFile()||info.size>limit)throw Error('Choose a small, regular UTF-8 Pine file.');
      const bytes=Buffer.alloc(limit+1);
      let count=0;
      while(count<bytes.length){
        const read=await file.read(bytes,count,bytes.length-count,null);
        if(!read.bytesRead)break;
        count+=read.bytesRead;
      }
      if(count!==info.size)throw Error('File changed while importing. Choose it again.');
      return validateSourceText(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,count)));
    }finally{await file.close();}
  }
  if(action!=='export')throw Error('Invalid Pine file operation.');
  const source=validateSourceText(data);
  const choice=await dialog.showSaveDialog(window,{title:'Export Pine source',defaultPath:'Indicator.pine',filters});
  if(choice.canceled||!choice.filePath)return null;
  if(!['.pine','.txt'].includes(extname(choice.filePath).toLowerCase()))throw Error('Use a .pine or .txt extension.');
  const file=await open(choice.filePath,constants.O_WRONLY|constants.O_CREAT|flags,0o600);
  try{
    const info=await file.stat();
    if(!info.isFile()||info.nlink!==1)throw Error('Choose a regular file.');
    await file.truncate();
    await file.writeFile(source,'utf8');
    return 'Exported Pine source.';
  }finally{await file.close();}
}
