import type {Comparison, Operand, Series} from './types';

export const sources=['close','open','high','low','HL2','HLC3','OHLC4'];
export const operators:Record<Comparison['op'],string>={
  gt:'> Greater than',gte:'≥ At least',lt:'< Less than',lte:'≤ At most',
  eq:'= Equal',neq:'≠ Not equal',cross_over:'Crosses over ↑',cross_under:'Crosses under ↓'
};
const labels:Record<Operand['kind'],string>={
  price:'Price',EMA:'EMA',SMA:'SMA',WMA:'WMA',RSI:'RSI',ATR:'ATR',MACD:'MACD',BB:'Bollinger',number:'Number'
};
const keys=Object.keys(labels) as Operand['kind'][];
function initial(kind:Operand['kind'],oscillator:boolean):Operand{
  switch(kind){
    case 'price':return {kind,source:'close'};
    case 'ATR':return {kind,period:14};
    case 'BB':return {kind,period:20,source:'close',deviation:2,output:'upper'};
    case 'MACD':return {kind,fast:12,slow:26,signal:9,output:'line',source:'close'};
    case 'number':return {kind,value:oscillator?50:100,currency:oscillator?'':'INR'};
    default:return {kind,period:kind==='RSI'?14:20,source:'close'};
  }
}
export function comparison():Comparison {
  return {type:'comparison',left:{kind:'EMA',period:9,source:'close'},
          op:'cross_over',right:{kind:'SMA',period:21,source:'close'}};
}

function OperandEditor({side,id,value,oscillator,onChange}:{
  side:'Left'|'Right';id:string;value:Operand;oscillator:boolean;onChange:(v:Operand)=>void
}){
  const allowed=keys.filter(k=>side==='Left'?k!=='number':k==='number'||(k==='RSI')===oscillator);
  const choice=(key:'source'|'output',options:string[],selected:string)=>
    <label>{key}<select aria-label={side+' '+key+' '+id} value={selected}
      onChange={e=>onChange({...value,[key]:e.target.value})}>
      {options.map(v=><option key={v}>{v}</option>)}
    </select></label>;
  const number=(key:string,n:number,min?:number,max?:number,step:number|'any'=1)=>
    <label>{key}<input type="number" aria-label={side+' '+key+' '+id}
      value={Number.isFinite(n)?n:''} min={min} max={max} step={step}
      onChange={e=>onChange({...value,[key]:e.target.valueAsNumber})}/></label>;
  return <div className="scan-operand">
    <label>{side}<select aria-label={side+' series '+id} value={value.kind}
      onChange={e=>onChange(initial(e.target.value as Operand['kind'],oscillator))}>
      {allowed.map(k=><option key={k} value={k}>{labels[k]}</option>)}
    </select></label>
    {'source' in value&&choice('source',sources,value.source)}
    {'period' in value&&number('period',value.period,2,500)}
    {value.kind==='BB'&&<>{choice('output',['upper','middle','lower'],value.output)}
      {number('deviation',value.deviation,0,10,'any')}</>}
    {value.kind==='MACD'&&<>{choice('output',['line','signal','histogram'],value.output)}
      {number('fast',value.fast,1,499)}{number('slow',value.slow,2,500)}{number('signal',value.signal,1,500)}</>}
    {value.kind==='number'&&<>{number('value',value.value,oscillator?0:-1e15,oscillator?100:1e15,'any')}
      {!oscillator&&<label>Currency<input aria-label={'Threshold currency '+id} maxLength={12} value={value.currency}
        onChange={e=>onChange({...value,currency:e.target.value})}/></label>}</>}
  </div>;
}

export function ComparisonEditor({node,id,update}:{node:Comparison;id:string;update:(v:Comparison)=>void}){
  const oscillator=node.left.kind==='RSI';
  return <>
    <OperandEditor side="Left" id={id} value={node.left} oscillator={oscillator} onChange={operand=>{
      const left=operand as Series;
      const right=(left.kind==='RSI')===oscillator?node.right:initial(left.kind==='RSI'?'number':'SMA',!oscillator);
      update({...node,left,right});
    }}/>
    <select aria-label={'Comparison operator '+id} value={node.op}
      onChange={e=>update({...node,op:e.target.value as Comparison['op']})}>
      {Object.entries(operators).map(([op,label])=><option key={op} value={op}>{label}</option>)}
    </select>
    <OperandEditor side="Right" id={id} value={node.right} oscillator={oscillator}
      onChange={right=>update({...node,right})}/>
  </>;
}
