import {colors,sources,styles} from './pine';
import {binaryMath,crosses,moving,unaryMath,windows} from './pineFunctions';

function catalogue(legacy:boolean){
  const study=legacy?'':'ta.',math=legacy?'':'math.';
  const options=new Map<string,string>();
  const add=(names:Iterable<string>,signature='',prefix='')=>{
    for(const name of names)options.set(prefix+name,signature);
  };
  add([legacy?'study':'indicator'],'(title, overlay = false)');
  add(['plot'],'(series, title, color, linewidth, style = …)');
  add(['hline'],'(price, title, color)');
  add(['fill'],'(plot1, plot2, color)');
  add(['color.new'],'(color, transp)');
  add(['na'],'(x)');
  add(['nz'],'(source, replacement)');
  add(['input'],'(defval, title)');
  add(['input.int','input.float'],'(defval, title, minval, maxval, step)');
  add(['input.source','input.color','input.bool','input.string'],'(defval, title)');
  add([...moving,...windows,'change','roc','mom'].filter(name=>name!=='sum'),'(source, length)',study);
  add(['atr'],'(length)',study);
  add(['tr'],'(handle_na)',study);
  add(['cum'],'(source)',study);
  add(['barssince'],'(condition)',study);
  add(crosses,'(source1, source2)',study);
  add(['sum'],'(source, length)',math);
  add(unaryMath.keys(),'(number)',math);
  add(binaryMath.keys(),'(a, b)',math);
  add(colors.keys(),'','color.');
  add([...sources,...styles,'bar_index','time','math.pi','math.e','true','false']);
  return options;
}
const current=catalogue(false),v4=catalogue(true);

export function pineCompletion(source:string,caret:number,manual=false){
  const before=source.slice(0,caret),line=before.slice(before.lastIndexOf('\n')+1);
  const prefix=/[a-zA-Z_][\w.]*$/.exec(line)?.[0]??'';
  const stripped=line.replace(/"[^"]*"|'[^']*'/g,'');
  if((prefix.length<2&&!manual)||/\/\/|['"]/.test(stripped))return null;
  const options=new Map(/^\s*\/\/@version\s*=\s*4\b/.test(source)?v4:current);
  for(const match of before.matchAll(/^[ \t]*(?:(?:float|int|bool|string|color)[ \t]+)?(\w+)[ \t]*(\([^\n)]*\))?[ \t]*=(?![=])/gm))
    options.set(match[1],match[2]??'');
  const entries=[...options].filter(([name])=>name.toLowerCase().startsWith(prefix.toLowerCase())&&(manual||name!==prefix))
    .map(([name,signature])=>({name,signature}));
  if(!entries.length)return null;
  return {entries,start:caret-prefix.length,end:caret+(/^[\w.]*/.exec(source.slice(caret))?.[0].length??0)};
}
