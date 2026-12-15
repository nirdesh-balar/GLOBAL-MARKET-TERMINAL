import {useEffect,useMemo,useRef,useState} from 'react';
import {pineCompletion} from './pineCompletion';
import {FileDown,FileUp,X} from 'lucide-react';
import {compilePine,maxSourceLength,PineDiagnostic} from './pine';
import {legacySource,starterSource,type PineScript} from './pineScripts';
import type {LocalStudy} from './recipes';

const syntax=/\/\/[^\n]*|"[^"\n]*"|'[^'\n]*'|#[\da-fA-F]{6,8}\b|\b(?:overlay|true|false|float|int|bool|string|na|and|or|not|open|high|low|close|volume|hl2|hlc3|hlcc4|ohlc4|bar_index|time)\b|\b(?:color|plot|hline)\.\w+\b|=>|\[|\]|\b\d+(?:\.\d+)?\b|\b[a-zA-Z_]\w*(?:\.\w+)*(?=\s*\()/g;

function highlight(source:string){
  const parts:React.ReactNode[]=[];
  let from=0;
  for(const match of source.matchAll(syntax)){
    const at=match.index,text=match[0];
    const type=text.startsWith('//')?'comment':/^["']/.test(text)?'string':/^[#\d]/.test(text)?'number':/^(?:color|plot|hline)\./.test(text)?'constant':/^[\[\]=]/.test(text)?'operator':'keyword';
    parts.push(source.slice(from,at),<span className={'pine-'+type} key={at}>{text}</span>);
    from=at+text.length;
  }
  return [...parts,source.slice(from),'\n'];
}

export type EditorTarget={paneId:string;scriptId?:string;legacyId?:string};
export function PineEditor({target,scripts,legacy,onClose,onSave,onApply}:{
  target:EditorTarget;scripts:PineScript[];legacy:LocalStudy[];onClose:()=>void;
  onSave:(script:PineScript)=>void;onApply:(id:string)=>void;
}){
  const initial=scripts.find(script=>script.id===target.scriptId);
  const initialLegacy=legacy.find(script=>script.id===target.legacyId);
  const [id,setId]=useState(initial?.id??'');
  const [legacyId,setLegacyId]=useState(initialLegacy?.id??'');
  const [revision,setRevision]=useState(initial?.revisions.at(-1)?.number??initialLegacy?.revisions.at(-1)?.number??0);
  const [name,setName]=useState(initial?.name??initialLegacy?.name??'My EMA');
  const [source,setSource]=useState(initial?.revisions.at(-1)?.source??(initialLegacy?legacySource(initialLegacy):starterSource));
  const [notice,setNotice]=useState('');
  const [diagnostic,setDiagnostic]=useState<PineDiagnostic|null>(null);
  const [confirm,setConfirm]=useState<(()=>void)|null>(null);
  const [copy,setCopy]=useState<string|null>(null);
  const [completions,setCompletions]=useState<ReturnType<typeof pineCompletion>>(null);
  const [choice,setChoice]=useState(0);
  const [transferring,setTransferring]=useState(false);
  const gutter=useRef<HTMLDivElement>(null);
  const syntaxLayer=useRef<HTMLPreElement>(null);
  const textarea=useRef<HTMLTextAreaElement>(null);
  useEffect(()=>{textarea.current?.focus();},[]);
  const script=scripts.find(item=>item.id===id);
  const legacyScript=legacy.find(item=>item.id===legacyId);
  const baseline=script?.revisions.find(item=>item.number===revision);
  const earlier=legacyScript?.revisions.find(item=>item.number===revision);
  const dirty=script?source!==baseline?.source||name!==script.name:source!==(legacyScript&&earlier?legacySource(legacyScript,earlier):starterSource)||name!==(legacyScript?.name??'My EMA');
  const currentSaved=script?.revisions.at(-1)?.source===source;
  const lines=useMemo(()=>source.split('\n'),[source]);
  const highlighted=useMemo(()=>highlight(source),[source]);
  const request=(action:()=>void)=>{if(dirty)setConfirm(()=>action);else action();};
  function suggest(el:HTMLTextAreaElement,manual=false){
    setChoice(0);
    setCompletions(el.selectionStart===el.selectionEnd?pineCompletion(el.value,el.selectionStart,manual):null);
  }
  function complete(index:number){
    const el=textarea.current;
    if(!el||!completions)return;
    const {start,end,entries}=completions;
    const {name,signature}=entries[index];
    const brackets=signature&&source[end]!=='(';
    if(source.length-(end-start)+name.length+(brackets?2:0)>maxSourceLength)return;
    el.focus();el.setSelectionRange(start,end);
    document.execCommand('insertText',false,name+(brackets?'()':''));
    const caret=start+name.length+(brackets?1:0);
    el.setSelectionRange(caret,caret);
    setCompletions(null);
  }
  async function transfer(action:'import'|'export'){
    setTransferring(true);setNotice('');setDiagnostic(null);
    try{
      const text=await window.terminal.pineFile(action,action==='export'?source:undefined);
      if(!text)return;
      if(action==='export'){setNotice(text);return;}
      const program=compilePine(text);
      request(()=>{
        load();setName(program.title);setSource(text);
        setNotice('Imported as a new draft. Save to keep it in this workspace.');
      });
    }catch(error){
      const message=(error as Error).message.replace(/^Error invoking remote method 'pine-file': Error: /,'');
      setNotice((action==='import'?'Import failed. ':'Export failed. ')+message);
    }finally{setTransferring(false);}
  }
  function load(next?:PineScript){
    setCopy(null);setCompletions(null);
    const latest=next?.revisions.at(-1);
    setId(next?.id??'');setLegacyId('');setRevision(latest?.number??0);
    setName(next?.name??'My EMA');setSource(latest?.source??starterSource);
    setNotice('');setDiagnostic(null);
  }
  function verify(){
    try{
      const result=compilePine(source);
      setNotice(`Verified · Pine v${result.version} · ${result.plots.length} plots/levels · ${result.fills.length} fills`);
      setDiagnostic(null);
      return result;
    }catch(error){
      const detail=error instanceof PineDiagnostic?error:new PineDiagnostic(1,1,'The script could not be compiled.');
      setDiagnostic(detail);setNotice('');
    }
  }
  function save(asNew=false, chosenName=name){
    const result=verify();
    if(!result)return;
    const filename=chosenName.trim()||result.title;
    const existing=asNew?undefined:script;
    if(!existing&&scripts.length>=20){setNotice('This workspace already has 20 source scripts.');return;}
    const last=existing?.revisions.at(-1);
    const next=last?.source===source?last:{number:(last?.number??0)+1,source,version:result.version,title:result.title,overlay:result.overlay,plot_count:result.plots.length};
    const updated:PineScript={id:existing?.id??crypto.randomUUID(),name:filename,language:'pine-subset',category:'indicator',
      revisions:next===last?existing!.revisions:[...(existing?.revisions??[]).slice(-4),next]};
    onSave(updated);
    setId(updated.id);setLegacyId('');setName(filename);setRevision(next.number);
    setCopy(null);setNotice(`Saved revision ${next.number}`);
  }
  function locateError(){
    if(!diagnostic||!textarea.current)return;
    const start=lines.slice(0,diagnostic.line-1).reduce((sum,line)=>sum+line.length+1,0)+diagnostic.column-1;
    const token=/^[\w.]+/.exec(source.slice(start))?.[0]??' ';
    textarea.current.focus();textarea.current.setSelectionRange(start,start+token.length);
    textarea.current.scrollLeft=Math.max(0,(diagnostic.column-7)*7.3);
    const top=(diagnostic.line-1)*19;
    if(top<textarea.current.scrollTop||top>textarea.current.scrollTop+textarea.current.clientHeight-19)textarea.current.scrollTop=top;
  }
  return <aside className="pine-editor" aria-label="Pine-compatible Editor">
    <header><h2>Pine-compatible Editor</h2><span>Chart {Number(target.paneId)+1}</span>
      <button aria-label="Import Pine source" title="Import .pine or .txt as a new draft" disabled={transferring||!!confirm} onClick={()=>transfer('import')}><FileUp size={16}/></button>
      <button aria-label="Export Pine source" title="Export current source" disabled={transferring} onClick={()=>transfer('export')}><FileDown size={16}/></button>
      <button aria-label="Close editor" onClick={()=>request(onClose)}><X size={17}/></button></header>
    <div className="pine-editor-files" inert={transferring}>
      <select aria-label="Open existing script" value={id} onChange={e=>{const next=scripts.find(item=>item.id===e.target.value);request(()=>load(next));}}>
        <option value="">{legacyScript?'Legacy source draft':'New script'}</option>
        {scripts.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <button className="secondary-button" onClick={()=>request(()=>load())}>New Script</button>
      <input aria-label="Script filename" placeholder="Script name" maxLength={64} value={name} onChange={e=>setName(e.target.value)}/>
      {(script||legacyScript)&&<select aria-label="Script revision" value={revision} onChange={e=>{
        const number=Number(e.target.value);
        const next=script?.revisions.find(item=>item.number===number);
        const old=legacyScript?.revisions.find(item=>item.number===number);
        request(()=>{setRevision(number);if(next)setSource(next.source);else if(old&&legacyScript)setSource(legacySource(legacyScript,old));setNotice('');setDiagnostic(null);});
      }}>{(script?.revisions??legacyScript?.revisions??[]).map(item=><option key={item.number} value={item.number}>Revision {item.number}</option>)}</select>}
    </div>
    {legacyScript&&<p className="pine-note">Legacy revision retained. Saving this draft creates a separate source script with Pine calculation semantics.</p>}
    <div className="pine-source">
      <div className="pine-gutter" ref={gutter} aria-hidden="true">{lines.map((_,i)=><span key={i} data-error={i+1===diagnostic?.line}>{i+1}</span>)}</div>
      <div className="pine-code">
        <pre ref={syntaxLayer} aria-hidden="true">{highlighted}</pre>
        <textarea ref={textarea} aria-label="Pine source code" spellCheck={false} autoCapitalize="off" autoComplete="off"
          aria-autocomplete="list" aria-controls={completions?'pine-options':undefined} aria-activedescendant={completions?'pine-option-'+choice:undefined}
          maxLength={maxSourceLength} wrap="off" value={source} readOnly={transferring}
          onBlur={()=>setCompletions(null)} onClick={()=>setCompletions(null)}
          onChange={e=>{setSource(e.target.value);setDiagnostic(null);setNotice('');
            if((e.nativeEvent as InputEvent).isComposing)setCompletions(null);else suggest(e.currentTarget);}}
          onScroll={e=>{if(syntaxLayer.current){syntaxLayer.current.scrollTop=e.currentTarget.scrollTop;syntaxLayer.current.scrollLeft=e.currentTarget.scrollLeft;}
            if(gutter.current)gutter.current.scrollTop=e.currentTarget.scrollTop;}}
          onKeyDown={e=>{
            if(e.nativeEvent.isComposing)return;
            if(e.ctrlKey&&e.code==='Space'){
              e.preventDefault();e.stopPropagation();suggest(e.currentTarget,true);return;
            }
            if(completions){
              if(!e.metaKey&&!e.ctrlKey&&['ArrowUp','ArrowDown','Tab','Enter','Escape'].includes(e.key)){
                e.preventDefault();e.stopPropagation();
                const count=completions.entries.length;
                if(e.key==='Escape')setCompletions(null);
                else if(e.key==='Tab'||e.key==='Enter')complete(choice);
                else {
                  const next=(choice+(e.key==='ArrowDown'?1:-1)+count)%count;
                  setChoice(next);document.getElementById('pine-option-'+next)?.scrollIntoView({block:'nearest'});
                }
                return;
              }
              setCompletions(null);
            }
            if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='s'){
              e.preventDefault();save();
            }
            if((e.metaKey||e.ctrlKey)&&e.key==='Enter'){
              e.preventDefault();verify();
            }
            if((e.metaKey||e.ctrlKey)&&e.key===']'){
              e.preventDefault();
              // Use the native text edit operation to keep the caret and undo history.
              document.execCommand('insertText',false,'  ');
            }
            if(e.key==='Escape'){e.stopPropagation();e.currentTarget.blur();}
          }}/>
      </div>
    </div>
    {completions&&<div className="pine-options" id="pine-options" role="listbox" aria-label="Pine suggestions">
      {completions.entries.map(({name,signature},i)=><button id={'pine-option-'+i} key={name} role="option"
        aria-selected={i===choice} tabIndex={-1} onMouseDown={e=>e.preventDefault()} onClick={()=>complete(i)}>
        <strong>{name}</strong><span>{signature}</span></button>)}
    </div>}
    <div className="pine-actions" inert={transferring}>
      <button className="secondary-button" onClick={verify}>Verify</button>
      <button className="secondary-button" onClick={()=>save()}>Save</button>
      <button className="secondary-button" onClick={()=>setCopy((name.trim()||'Script').slice(0,59)+' copy')}>Save As</button>
      <button className="secondary-button" disabled={!id||!currentSaved} onClick={()=>{if(verify())onApply(id);}}>Add to Chart</button>
    </div>
    {copy!==null&&<div className="pine-confirm" aria-label="Save script copy"><input aria-label="Copy filename" maxLength={64} value={copy} onChange={e=>setCopy(e.target.value)}/>
      <button onClick={()=>save(true,copy)}>Save copy</button><button onClick={()=>setCopy(null)}>Cancel</button></div>}
    {confirm&&<div className="pine-confirm" role="alert">
      Unsaved edits for this script. <button onClick={()=>{setConfirm(null);confirm();}}>Discard edits</button><button onClick={()=>setConfirm(null)}>Keep editing</button>
    </div>}
    {diagnostic?<button className="pine-diagnostic error" role="alert" onClick={locateError}>{diagnostic.message}</button>:<p className="pine-status" role="status">{notice||'Pine subset v4 / v5 / v6 · Ctrl+Space for suggestions'}</p>}
  </aside>;
}
