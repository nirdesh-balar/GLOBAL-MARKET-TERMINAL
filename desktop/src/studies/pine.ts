/** Bounded interpreter for GMT's indicator-only Pine subset. Source only becomes typed data. */
import type {Candle} from '../types';

import {binaryMath,change,crosses,crossing,cumulative,finite,moving,numeric,rolling,trueRange,unaryMath,windows,type Scalar} from './pineFunctions';
export {maxSourceLength} from './pineSource';
import {maxSourceLength} from './pineSource';
const maxBars = 8000;
type InputKind='int'|'float'|'bool'|'source'|'color'|'string';
export type PineValues=Record<string,number|string|boolean>;
export type PineInput={key:string;kind:InputKind;title:string;value:PineValues[string];min?:number;max?:number;step?:number};
type ValueType = 'number' | 'color' | 'bool' | 'text' | 'missing';
type Token = {text:string; line:number; column:number};
type Node = {type:ValueType; op:string; args:number[]; constant?:Scalar; value?:Scalar;biased?:boolean};
type Plot = {name:string; value:number; color:number; width:1|2|3|4; hline:boolean;style:string};
type Fill = {left:number; right:number; color:number};
export type PineProgram = {version:4|5|6; title:string; overlay:boolean; inputs:PineInput[]; nodes:Node[]; plots:Plot[]; fills:Fill[]};
type Argument = {key?:string; ref:number; at:Token};
type SymbolRef = {ref:number; handle?:boolean};

export class PineDiagnostic extends Error {
  constructor(readonly line:number, readonly column:number, message:string) {
    super(`Line ${line}, column ${column}: ${message}`);
  }
}

export const colors = new Map(Object.entries({
  aqua:'#00bcd4', black:'#363a45', blue:'#2196f3', fuchsia:'#e040fb', gray:'#787b86',
  green:'#4caf50', lime:'#00e676', maroon:'#880e4f', navy:'#311b92', olive:'#808000',
  orange:'#ff9800', purple:'#9c27b0', red:'#f23645', silver:'#b2b5be', teal:'#089981',
  white:'#ffffff', yellow:'#fdd835',
}));
// New chart aliases must not invalidate saved scripts that define those names.
const reservedSources=new Set(['open','high','low','close','volume','hl2','hlc3','ohlc4']);
export const sources=new Set([...reservedSources,'hlcc4']);
const precedence = new Map(Object.entries({or:1,and:2,'==':3,'!=':3,'<':4,'<=':4,'>':4,'>=':4,'+':5,'-':5,'*':6,'/':6,'%':6}));
const arithmetic = new Set(['+','-','*','/','%']);
const types=new Map<string,ValueType>([['float','number'],['int','number'],['bool','bool'],['color','color'],['string','text']]);
const legacyTypes=new Set(['input.integer','input.float','input.source','input.bool','input.color','input.string']);
export const styles=['plot.style_line','plot.style_histogram','plot.style_columns','plot.style_circles','plot.style_stepline',
  'hline.style_solid','hline.style_dotted','hline.style_dashed'];
type Definition={params:Map<string,ValueType>;body:number;scope:Map<string,SymbolRef>};
const tokenPattern = /\/\/[^\n]*|[ \t]+|\n|"[^"\\\n]*"|'[^'\\\n]*'|#[\da-fA-F]{6}(?:[\da-fA-F]{2})?\b|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*|=>|==|!=|<=|>=|[()+*/%,?=:<>-]|[\s\S]/gy;
const alpha = (color:string, percent:number) => color.slice(0,7)+Math.round(255*(1-percent/100)).toString(16).padStart(2,'0');
const fail = (token:Token, message:string):never => {throw new PineDiagnostic(token.line,token.column,message);};

function tokenize(source:string) {
  if(source.length>maxSourceLength) throw new PineDiagnostic(1,1,`Use at most ${maxSourceLength} characters.`);
  const input=source.replaceAll('\r\n','\n').replaceAll('\r','\n');
  const directive=/^\s*\/\/@version\s*=\s*(\S+)[^\n]*/.exec(input);
  const version=Number(directive?.[1]??'6');
  if(version!==4&&version!==5&&version!==6) throw new PineDiagnostic(1,1,'Supported version declarations are 4, 5 and 6.');
  const tokens:Token[]=[];
  let line=1,column=1,parens=0;
  for(const match of input.matchAll(tokenPattern)) {
    const text=match[0], token={text,line,column};
    if(text==='\n'){line++;column=1;if(parens===0&&tokens.length&&tokens.at(-1)?.text!=='\n')tokens.push(token);continue;}
    column+=text.length;
    if(text.startsWith('//')||/^[ \t]/.test(text))continue;
    if(text==='('||text==='[')parens++;
    if((text===')'||text===']')&&--parens<0)fail(token,`Unexpected ${text}.`);
    tokens.push(token);
    if(parens>24||tokens.length>1200)fail(token,'Script exceeds the expression complexity limit.');
  }
  tokens.push({text:'',line,column});
  return {tokens,version:version as PineProgram['version']};
}

class Compiler {
  private index=0;
  private variables=new Map<string,SymbolRef>();
  private declared=false;
  private definitions=new Map<string,Definition>();
  private validating=false;
  private callDepth=0;
  private depth=0;
  private steps=0;
  private result:PineProgram;
  constructor(private tokens:Token[],version:PineProgram['version'],private overrides:PineValues){
    this.result={version,title:'',overlay:false,inputs:[],nodes:[],plots:[],fills:[]};
  }
  private peek(){return this.tokens[this.index];}
  private take(){
    if(++this.steps>6000)fail(this.peek(),'Function expansion is too large. Simplify nested calls.');
    return this.tokens[this.index++];
  }
  private accept(value:string){if(this.peek().text!==value)return false;this.take();return true;}
  private require(value:string){if(!this.accept(value))fail(this.peek(),`Expected ${value}.`);}
  private add(node:Node,at:Token){if(this.result.nodes.length>=112)fail(at,'Use at most 112 calculation nodes.');return this.result.nodes.push(node)-1;}
  private literal(type:ValueType,value:Scalar,at:Token){return this.add({type,op:'const',constant:value,args:[]},at);}
  private operation(type:ValueType,op:string,args:number[],at:Token){
    const values=args.map(ref=>this.get(ref).constant);
    if(values.every(value=>value!==undefined)){
      return this.literal(type,calculatePoint(op,values[0]??null,values[1]??null,values[2]??null),at);
    }
    return this.add({type,op,args},at);
  }
  private get(ref:number){return this.result.nodes[ref];}
  private checked(ref:number,type:ValueType,at:Token){
    if(this.get(ref).type!==type&&this.get(ref).type!=='missing')fail(at,`Expected ${type}.`);
    return ref;
  }
  private constant(ref:number,type:ValueType,at:Token){
    this.checked(ref,type,at);
    const value=this.get(ref).constant;
    // A parameter used as a constant is checked again against each real call.
    if(this.validating&&value===undefined)return type==='number'?1:type==='bool'?true:'';
    if(value===undefined||value===null)fail(at,`Expected a constant ${type}.`);
    return value;
  }
  private unary():number {
    if(++this.depth>256)fail(this.peek(),'Expression nesting limit exceeded.');
    const ref=this.primary();
    this.depth--;
    return ref;
  }
  private primary():number {
    const at=this.take();
    const text=at.text;
    if(text==='-'||text==='+'||text==='not'){
      const type=text==='not'?'bool':'number';
      const v=this.checked(this.unary(),type,at);
      return this.operation(type,'unary'+text,[v],at);
    }
    const ref=this.atom(at);
    if(!this.accept('['))return ref;
    const offsetAt=this.peek();
    const offset=Number(this.constant(this.expression(),'number',offsetAt));
    this.require(']');
    if(!Number.isInteger(offset)||offset<0||offset>5000)fail(offsetAt,'History offset must be a constant integer from 0 to 5000.');
    if(this.peek().text==='[')fail(this.peek(),'Use one history offset per expression.');
    return this.add({type:this.get(ref).type,op:'history',args:[ref],value:offset},at);
  }
  private atom(at:Token):number {
    const text=at.text;
    if(text==='('){const ref=this.expression();this.require(')');return ref;}
    if(/^["']/.test(text)&&text.length>=2)return this.literal('text',text.slice(1,-1),at);
    if(/^#(?:[a-f\d]{6}|[a-f\d]{8})$/i.test(text))return this.literal('color',text,at);
    if(/^(?:\d|\.\d)/.test(text)&&Number.isFinite(Number(text)))return this.literal('number',Number(text),at);
    if(text==='na'&&this.peek().text!=='(')return this.literal('missing',null,at);
    if(text==='true'||text==='false')return this.literal('bool',text==='true',at);
    if(!/^[a-z_]\w*(?:\.[a-z_]\w*)*$/i.test(text))return fail(at,'Expected an expression.');
    if(this.peek().text==='(')return this.valueCall(at);
    const saved=this.variables.get(text);
    if(saved){if(saved.handle)fail(at,'A plot handle is only available to fill().');return saved.ref;}
    if(text==='math.pi'||text==='math.e')return this.literal('number',text==='math.pi'?Math.PI:Math.E,at);
    if(text==='ta.tr'||(this.result.version===4&&text==='tr'))return this.add({type:'number',op:'tr',args:[],value:false},at);
    if(styles.includes(text))return this.literal('text',text,at);
    if(sources.has(text)||text==='bar_index'||text==='time')return this.add({type:'number',op:'source',value:text,args:[]},at);
    if(this.result.version===4&&legacyTypes.has(text))return this.literal('text',text,at);
    if(text.startsWith('color.')||(this.result.version===4&&colors.has(text))){
      const color=colors.get(text.replace(/^color\./,''));
      if(color)return this.literal('color',color,at);
    }
    return fail(at,`Unknown variable ${text}.`);
  }
  private expression(min=0):number {
    if(++this.depth>256)fail(this.peek(),'Expression nesting limit exceeded.');
    let left=this.unary();
    while(true){
      const at=this.peek(), priority=precedence.get(at.text);
      if(priority===undefined||priority<min)break;
      const op=this.take().text;
      const type=op==='and'||op==='or'?'bool':op==='=='||op==='!='?this.get(left).type:'number';
      const right=this.expression(priority+1);
      this.checked(left,type,at);this.checked(right,type,at);
      left=this.operation(arithmetic.has(op)?'number':'bool',op,[left,right],at);
    }
    if(min===0&&this.accept('?')){
      const at=this.tokens[this.index-1];
      this.checked(left,'bool',at);
      const yes=this.expression();
      this.require(':');
      const no=this.expression();
      const type=this.get(yes).type==='missing'?this.get(no).type:this.get(yes).type;
      this.checked(no,type,at);
      left=this.operation(type,'select',[left,yes,no],at);
    }
    this.depth--;
    return left;
  }
  private arguments(at:Token, names:string[], handles=0){
    this.require('(');
    const values=new Map<string,Argument>();
    let position=0, sawNamed=false;
    if(this.accept(')'))return values;
    do {
      const start=this.peek();
      const named=this.tokens[this.index+1]?.text==='=';
      const key=named?this.take().text:names[position++];
      if(named){this.require('=');sawNamed=true;}
      else if(sawNamed)fail(start,'Positional arguments must precede named arguments.');
      if(!key||!names.includes(key)||values.has(key))fail(start,`Unsupported or duplicate argument for ${at.text}(). Expected ${names.join(', ')}.`);
      let ref;
      if(names.indexOf(key)<handles){
        const identifier=this.take(), symbol=this.variables.get(identifier.text);
        if(!symbol?.handle)fail(identifier,'Expected a named plot or hline handle.');
        ref=symbol!.ref;
      }else ref=this.expression();
      values.set(key,{ref,key:named?key:undefined,at:start});
    }while(this.accept(','));
    this.require(')');
    return values;
  }
  private required(args:Map<string,Argument>, name:string, at:Token){
    return args.get(name)?.ref ?? fail(at,`Missing ${name}.`);
  }
  private define(at:Token){
    if(this.definitions.size>=12)fail(at,'Use at most 12 functions.');
    if(!/^[a-z_]\w*$/i.test(at.text)||this.variables.has(at.text)||this.definitions.has(at.text)||
       sources.has(at.text)||['true','false','na','nz','input','not','or','and','strategy','indicator','study'].includes(at.text))
      fail(at,'Use a unique function name.');
    if(this.result.version===4&&(
      unaryMath.has(at.text)||binaryMath.has(at.text)||moving.has(at.text)||windows.has(at.text)||
      crosses.has(at.text)||['tr','atr','cum','barssince','change','mom','roc'].includes(at.text)
    ))fail(at,'Choose a function name that does not shadow a v4 built-in.');
    this.take();
    this.require('(');
    const params=new Map<string,ValueType>();
    const scope=this.variables;
    const before=this.result.nodes.length;
    this.variables=new Map(scope);
    if(!this.accept(')')){
      do {
        const type=types.get(this.peek().text)??'number';
        if(types.has(this.peek().text))this.take();
        const name=this.take();
        if(params.size>=8||!/^[a-z_]\w*$/i.test(name.text)||params.has(name.text)||['na','true','false','not'].includes(name.text))
          fail(name,'Use at most eight unique parameters.');
        params.set(name.text,type);
        this.variables.set(name.text,{ref:this.add({op:'parameter',type,args:[]},name)});
      }while(this.accept(','));
      this.require(')');
    }
    this.require('=>');
    const body=this.index;
    // Check even unused bodies. Only already validated definitions are in scope.
    this.validating=true;
    this.expression();
    this.validating=false;
    this.result.nodes.length=before;
    this.variables=scope;
    this.definitions.set(at.text,{params,body,scope:new Map(scope)});
  }
  private expand(at:Token,definition:Definition){
    const {params,body,scope}=definition;
    const args=this.arguments(at,[...params.keys()]);
    if(++this.callDepth>8)fail(at,'Use at most eight nested function calls.');
    const caller=this.variables, resume=this.index;
    this.variables=new Map(scope);
    for(const [name,type] of params){
      const ref=this.checked(this.required(args,name,at),type,args.get(name)?.at??at);
      this.variables.set(name,{ref});
    }
    this.index=body;
    const ref=this.expression();
    this.index=resume;
    this.variables=caller;
    this.callDepth--;
    return ref;
  }
  private input(at:Token){
    if(this.validating||this.callDepth)fail(at,'Declare inputs outside functions.');
    const legacy=at.text==='input'&&this.result.version===4;
    const args=this.arguments(at,legacy?['defval','title','type','minval','maxval','step']:['defval','title','minval','maxval','step']);
    const ref=this.required(args,'defval',at), node=this.get(ref);
    const legacyType=args.has('type')?String(this.constant(this.required(args,'type',at),'text',at)):undefined;
    if(legacyType!==undefined&&!legacyTypes.has(legacyType))fail(at,'Unsupported v4 input type.');
    const inferred=node.op==='source'?'source':node.type==='text'?'string':node.type==='number'?'float':node.type;
    const kind=(at.text==='input'?legacyType?.slice(6).replace('integer','int')??inferred:at.text.slice(6)) as InputKind;
    const type=kind==='source'?'number':types.get(kind)??fail(at,'Unsupported input type.');
    const key=String(this.result.inputs.length);
    const title=args.has('title')?String(this.constant(this.required(args,'title',at),'text',at)).slice(0,64):'';
    const numericInput=kind==='int'||kind==='float';
    if(!numericInput&&['minval','maxval','step'].some(k=>args.has(k)))fail(at,'Only numeric inputs accept bounds.');
    if(kind==='source'&&(node.op!=='source'||!sources.has(String(node.value))))fail(at,'Source inputs require an OHLCV source.');
    const initial=kind==='source'?String(node.value):this.constant(ref,type,at)!;
    const bound=(name:string)=>args.has(name)?Number(this.constant(this.required(args,name,at),'number',at)):undefined;
    const min=bound('minval'),max=bound('maxval'),step=bound('step');
    const input={key,kind,title:title||'Input '+(Number(key)+1),value:initial,min,max,step};
    const check=(value:PineValues[string])=>{
      if(numericInput){
        if(typeof value!=='number'||!Number.isFinite(value)||(kind==='int'&&!Number.isInteger(value))||
           value<(min??-Infinity)||value>(max??Infinity)||(step??1)<=0)fail(at,'Invalid input default or bounds for '+input.title+'.');
      }else if(typeof value!==typeof initial||
        (kind==='source'&&!sources.has(String(value)))||
        (kind==='color'&&!/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(String(value)))||
        (kind==='string'&&(String(value).length>128||/[\x00-\x1f]/.test(String(value)))))
        fail(at,'Invalid '+kind+' input for '+input.title+'.');
    };
    check(initial);
    // Legacy scripts may repeat constant defaults without creating new nodes.
    // Keep excess declarations at their source defaults beyond the settings cap.
    if(this.result.inputs.length>=112)return ref;
    this.result.inputs.push(input);
    if(!Object.hasOwn(this.overrides,key))return ref;
    const value=this.overrides[key];
    check(value);
    input.value=value;
    return kind==='source'?this.add({type,op:'source',value,args:[]},at):this.literal(type,value,at);
  }
  private length(args:Map<string,Argument>,at:Token){
    const arg=args.get('length')??fail(at,'Missing length.');
    const length=Number(this.constant(arg.ref,'number',arg.at));
    if(!Number.isInteger(length)||length<1||length>500)fail(arg.at,'Length must be an integer from 1 to 500.');
    return length;
  }
  private valueCall(at:Token):number{
    const v4=this.result.version===4;
    const original=at.text;
    const defined=this.definitions.get(original);
    if(defined)return this.expand(at,defined);
    const math=original.startsWith('math.')?original.slice(5):v4?original:'';
    if(unaryMath.has(math)||binaryMath.has(math)){
      const names=unaryMath.has(math)?['number']:math==='pow'?['base','exponent']:['number1','number2'];
      const args=this.arguments(at,names);
      return this.operation('number',math,names.map(name=>this.checked(this.required(args,name,at),'number',at)),at);
    }
    const name=math==='sum'?'sum':original.startsWith('ta.')&&original!=='ta.sum'?original.slice(3):v4?original:'';
    if(crosses.has(name)){
      const args=this.arguments(at,['source1','source2']);
      const refs=['source1','source2'].map(key=>this.checked(this.required(args,key,at),'number',at));
      return this.add({type:'bool',op:name,args:refs},at);
    }
    if(name==='tr'||name==='atr'){
      const args=this.arguments(at,name==='atr'?['length']:['handle_na']);
      const fallback=name==='atr'||Boolean(this.constant(this.required(args,'handle_na',at),'bool',at));
      const tr=this.add({type:'number',op:'tr',value:fallback,args:[]},at);
      return name==='tr'?tr:this.add({type:'number',op:'rma',args:[tr],value:this.length(args,at)},at);
    }
    if(name==='cum'||name==='barssince'){
      const key=name==='cum'?'source':'condition';
      const args=this.arguments(at,[key]);
      const ref=this.checked(this.required(args,key,at),name==='cum'?'number':'bool',at);
      return this.add({type:'number',op:name,args:[ref]},at);
    }
    if(moving.has(name)||windows.has(name)||['change','mom','roc'].includes(name)){
      const statistical=name==='variance'||name==='stdev';
      const args=this.arguments(at,statistical?['source','length','biased']:['source','length']);
      if((name==='highest'||name==='lowest')&&args.size===1&&!args.get('source')?.key){
        const length=args.get('source')??args.get('length')!;
        args.set('length',length);
        args.set('source',{ref:this.add({type:'number',op:'source',value:name==='highest'?'high':'low',args:[]},at),at});
      }
      const value=this.checked(this.required(args,'source',at),'number',at);
      const length=name==='change'&&!args.has('length')?1:this.length(args,at);
      const biased=!args.has('biased')||Boolean(this.constant(this.required(args,'biased',at),'bool',at));
      return this.add({type:'number',op:name,args:[value],value:length,biased},at);
    }
    if(/^input(?:\.(?:int|float|source|bool|color|string))?$/.test(original))return this.input(at);
    if(original==='color.new'){
      const args=this.arguments(at,['color','transp']);
      const color=this.checked(this.required(args,'color',at),'color',at);
      const percent=Number(this.constant(this.required(args,'transp',at),'number',at));
      if(percent<0||percent>100)fail(at,'Transparency must be between 0 and 100.');
      const fixed=this.get(color).constant;
      if(typeof fixed==='string')return this.literal('color',alpha(fixed,percent),at);
      return this.add({type:'color',op:'alpha',args:[color],value:percent},at);
    }
    if(original==='na'||original==='nz'){
      const args=this.arguments(at,original==='na'?['x']:['source','replacement']);
      const value=this.required(args,original==='na'?'x':'source',at);
      if(original==='na')return this.add({type:'bool',op:'missing',args:[value]},at);
      this.checked(value,'number',at);
      return this.add({type:'number',op:'replace',args:[value,this.checked(args.get('replacement')?.ref??this.literal('number',0,at),'number',at)]},at);
    }
    const hint=/^(request\.|security|strategy\.|alert)/.test(original)?' Scripts can use only local chart data.':
      moving.has(original)||windows.has(original)||crosses.has(original)?' Try '+(original==='sum'?'math.':'ta.')+original+'().':
      this.validating?' Define pure functions before use. Recursive calls are unsupported.':'';
    return fail(at,`Unsupported function ${original}().${hint}`);
  }
  private visual(at:Token){
    const name=at.text;
    if(name==='fill'){
      if(this.result.fills.length>=4)fail(at,'Use at most four fills.');
      const args=this.arguments(at,['plot1','plot2','color','title','transp'],2);
      const left=this.required(args,'plot1',at),right=this.required(args,'plot2',at);
      if(this.result.plots[left].hline!==this.result.plots[right].hline)fail(at,'Use two plots or two hlines for a fill.');
      if(args.has('title'))this.constant(this.required(args,'title',at),'text',at);
      this.result.fills.push({left,right,color:this.visualColor(args,at)});
      return;
    }
    if(this.result.plots.length>=8)fail(at,'Use at most eight plots and levels.');
    const level=name==='hline';
    const valueName=level?'price':'series';
    // Preserve numeric fourth/fifth arguments from legacy GMT scripts alongside
    // Pine's positional plot style and hline line style.
    const args=this.arguments(at,[valueName,'title','color','linewidth',level?'transp':'style',level?'linestyle':'transp']);
    const fourth=args.get('linewidth'),fifth=args.get('style');
    if(level&&fourth&&!fourth.key&&this.get(fourth.ref).type==='text'){
      if(args.has('linestyle'))fail(fourth.at,'Duplicate hline style.');
      const width=args.get('transp');
      args.delete('linewidth');
      if(width&&!width.key){args.set('linewidth',width);args.delete('transp');}
      args.set('linestyle',fourth);
    }
    if(fifth&&!fifth.key&&this.result.version===4&&this.get(fifth.ref).type==='number'){
      if(args.has('transp'))fail(fifth.at,'Duplicate plot transparency.');
      args.delete('style');args.set('transp',fifth);
    }
    const value=this.checked(this.required(args,valueName,at),'number',at);
    if(level)this.constant(value,'number',at);
    const title=args.has('title')?String(this.constant(this.required(args,'title',at),'text',at)):name;
    const width=args.has('linewidth')?Number(this.constant(this.required(args,'linewidth',at),'number',at)):1;
    if(![1,2,3,4].includes(width))fail(at,'Line width must be 1, 2, 3 or 4.');
    const styleKey=level?'linestyle':'style';
    const style=args.has(styleKey)?String(this.constant(this.required(args,styleKey,at),'text',at)):level?'hline.style_dashed':'plot.style_line';
    if(!styles.includes(style)||!style.startsWith(name+'.'))fail(args.get(styleKey)?.at??at,'Unsupported '+name+' style.');
    return this.result.plots.push({style,name:title.slice(0,64),value,color:this.visualColor(args,at),width:width as Plot['width'],hline:level})-1;
  }
  private visualColor(args:Map<string,Argument>,at:Token){
    let color=this.checked(args.get('color')?.ref??this.literal('color','#7f9feb',at),'color',at);
    if(args.has('transp')){
      if(this.result.version!==4)fail(at,'Use color.new() for transparency with this version.');
      const value=Number(this.constant(this.required(args,'transp',at),'number',at));
      if(value<0||value>100)fail(at,'Transparency must be between 0 and 100.');
      color=this.add({type:'color',op:'alpha',args:[color],value},at);
    }
    return color;
  }
  private isFunctionDeclaration(){
    if(this.tokens[this.index+1]?.text!=='('||['plot','hline','fill'].includes(this.peek().text))return false;
    for(let i=this.index+2;i<this.tokens.length;i++){
      const text=this.tokens[i].text;
      if(text===')')return this.tokens[i+1]?.text==='=>';
      if(text==='\n'||text==='(')break;
    }
    return false;
  }
  compile(){
    while(this.peek().text){
      if(this.accept('\n'))continue;
      const at=this.peek();
      if(!this.declared){
        const allowed=at.text==='indicator'||(at.text==='study'&&this.result.version===4);
        if(!allowed)fail(at,'Start with indicator() or the supported v4 study() declaration.');
        this.take();
        const args=this.arguments(at,['title','shorttitle','overlay']);
        this.result.title=String(this.constant(this.required(args,'title',at),'text',at)).trim().slice(0,64);
        if(!this.result.title)fail(at,'Enter an indicator title.');
        if(args.has('shorttitle'))this.constant(this.required(args,'shorttitle',at),'text',at);
        if(args.has('overlay'))this.result.overlay=Boolean(this.constant(this.required(args,'overlay',at),'bool',at));
        this.declared=true;
      }else if(this.isFunctionDeclaration()){
        this.define(at);
      }else{
        let type:ValueType|undefined;
        if(types.has(this.peek().text)&&/^[a-z_]\w*$/i.test(this.tokens[this.index+1]?.text??''))type=types.get(this.take().text);
        const name=this.peek();
        let target:Token|undefined;
        if(this.tokens[this.index+1]?.text==='='){
          if(!/^[a-z_]\w*$/i.test(name.text)||reservedSources.has(name.text)||this.variables.has(name.text)||this.definitions.has(name.text)||['na','true','false'].includes(name.text))fail(name,'Use a unique variable name.');
          target=this.take();this.take();
        }else if(type)fail(name,'Expected a variable assignment.');
        const expression=this.peek();
        if(['plot','hline','fill'].includes(expression.text)){
          const handle=this.visual(this.take());
          if(target){
            if(handle===undefined||type)fail(target,'Invalid visual assignment.');
            this.variables.set(target.text,{ref:handle!,handle:true});
          }
        }else if(target){
          const ref=this.expression();
          if(type)this.checked(ref,type,target);
          this.variables.set(target.text,{ref});
        }else fail(expression,`Unsupported statement ${expression.text}.`);
      }
      if(this.peek().text&&this.peek().text!=='\n')fail(this.peek(),'Expected the end of the statement.');
    }
    if(!this.result.plots.length)fail(this.peek(),'Add at least one plot() or hline().');
    if(Object.keys(this.overrides).some(key=>!this.result.inputs.some(input=>input.key===key)))fail(this.peek(),'Unknown script input. Reset settings.');
    return this.result;
  }
}

export function compilePine(source:string,overrides:PineValues={}):PineProgram {
  const {tokens,version}=tokenize(source);
  return new Compiler(tokens,version,overrides).compile();
}


function movingAverage(op:string, source:Scalar[], length:number):Scalar[] {
  const buffer=Array<number>(length);
  let sum=0, weighted=0, count=0, cursor=0, previous:number|null=null;
  let avg:number|null=null, gain=0, loss=0;
  const alpha=2/(length+1);
  return source.map(value=>{
    const x=numeric(value);
    if(x===null)return null;
    if(op==='ema'){avg=avg===null?x:avg+alpha*(x-avg);return finite(avg);}
    if(op==='rma'){
      if(avg===null){sum+=x;if(++count<length)return null;avg=sum/length;}
      else avg+=(x-avg)/length;
      return finite(avg);
    }
    if(op==='rsi'){
      if(previous===null){previous=x;return null;}
      const delta=x-previous;previous=x;
      const up=Math.max(0,delta),down=Math.max(0,-delta);
      if(count<length){gain+=up/length;loss+=down/length;count++;}
      else {gain+=(up-gain)/length;loss+=(down-loss)/length;}
      return count<length?null:loss===0?100:gain===0?0:100-100/(1+gain/loss);
    }
    if(count<length){count++;sum+=x;weighted+=count*x;}
    else {weighted+=length*x-sum;sum+=x-buffer[cursor];}
    buffer[cursor]=x;cursor=(cursor+1)%length;
    return count<length?null:finite(op==='wma'?weighted/(length*(length+1)/2):sum/length);
  });
}

function calculatePoint(op:string, a:Scalar, b:Scalar, c:Scalar, parameter?:Scalar):Scalar {
  if(op==='select')return a===true?b:c;
  if(op==='missing')return a===null;
  if(op==='replace')return a??b;
  if(op==='alpha')return typeof a==='string'?alpha(a,Number(parameter)):null;
  if(op==='unarynot')return a!==true;
  if(op==='and')return a===true&&b===true;
  if(op==='or')return a===true||b===true;
  if(op==='=='||op==='!=')return a===null||b===null?null:op==='=='?a===b:a!==b;
  const left=numeric(a),right=numeric(b);
  if(left===null)return null;
  if(op==='unary-'||op==='unary+')return op==='unary-'?-left:left;
  const unary=unaryMath.get(op);
  if(unary)return finite(unary(left));
  if(right===null)return null;
  const binary=binaryMath.get(op);
  if(binary)return finite(binary(left,right));
  switch(op){
    case '+':return finite(left+right);
    case '-':return finite(left-right);
    case '*':return finite(left*right);
    case '/':return finite(left/right);
    case '%':return finite(left%right);
    case '<':return left<right;
    case '<=':return left<=right;
    case '>':return left>right;
    case '>=':return left>=right;
    default:return null;
  }
}

export function runPine(program:PineProgram, history:readonly Candle[]){
  const rows=history.length>maxBars?history.slice(-maxBars):history;
  const values:Scalar[][]=[];
  for(const node of program.nodes){
    const [a,b,c]=node.args.map(ref=>values[ref]);
    if(node.op==='const')values.push(Array<Scalar>(rows.length).fill(node.constant??null));
    else if(node.op==='source')values.push(rows.map((row,i)=>{
      if(node.value==='bar_index')return history.length-rows.length+i;
      if(node.value==='time')return row.time*1000;
      if(node.value==='hlcc4')return (row.high+row.low+2*row.close)/4;
      if(node.value==='hl2')return (row.high+row.low)/2;
      if(node.value==='hlc3')return (row.high+row.low+row.close)/3;
      if(node.value==='ohlc4')return (row.open+row.high+row.low+row.close)/4;
      return numeric(row[node.value as 'open'|'high'|'low'|'close'|'volume']??null);
    }));
    else if(node.op==='history')values.push(a.map((_,i)=>a[i-Number(node.value)]??null));
    else if(node.op==='tr')values.push(trueRange(rows,Boolean(node.value)));
    else if(crosses.has(node.op))values.push(crossing(node.op,a,b));
    else if(node.op==='cum'||node.op==='barssince')values.push(cumulative(node.op,a));
    else if(['change','mom','roc'].includes(node.op))values.push(change(node.op,a,Number(node.value)));
    else if(windows.has(node.op))values.push(rolling(node.op,a,Number(node.value),node.biased));
    else if(moving.has(node.op))values.push(movingAverage(node.op,a,Number(node.value)));
    else values.push(a.map((point,i)=>calculatePoint(node.op,point,b?.[i]??null,c?.[i]??null,node.value)));
  }
  return {
    plots:program.plots.map(plot=>({...plot,points:rows.map((row,i)=>({
      time:row.time,value:numeric(values[plot.value][i]),color:values[plot.color][i] as string|null,
    }))})),
    fills:program.fills.map(fill=>({...fill,colors:values[fill.color] as (string|null)[]})),
  };
}
