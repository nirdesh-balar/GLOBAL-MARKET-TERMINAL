/** Closed operation catalogue shared with the compiler and completion list. */
import type {Candle} from '../types';

export type Scalar = number | string | boolean | null;
export const finite=(value:number)=>Number.isFinite(value)?value:null;
export const numeric=(value:Scalar)=>typeof value==='number'?finite(value):null;

export const unaryMath=new Map<string,(value:number)=>number>([
  ['abs',Math.abs],['ceil',Math.ceil],['floor',Math.floor],['round',Math.round],
  ['sqrt',Math.sqrt],['log',Math.log],['log10',Math.log10],['exp',Math.exp],
  ['sign',Math.sign],['sin',Math.sin],['cos',Math.cos],['tan',Math.tan],
  ['asin',Math.asin],['acos',Math.acos],['atan',Math.atan],
]);
export const binaryMath=new Map<string,(left:number,right:number)=>number>([
  ['min',Math.min],['max',Math.max],['pow',Math.pow],['avg',(a,b)=>(a+b)/2],
]);
export const moving=new Set(['sma','ema','wma','rsi','rma']);
export const windows=new Set(['highest','lowest','stdev','variance','sum']);
export const crosses=new Set(['cross','crossover','crossunder']);

export function trueRange(rows:readonly Candle[],fallback:boolean){
  return rows.map(({high,low},i)=>{
    if(!i)return fallback?finite(high-low):null;
    const close=rows[i-1].close;
    return finite(Math.max(high-low,Math.abs(high-close),Math.abs(low-close)));
  });
}

export function crossing(op:string,a:Scalar[],b:Scalar[]){
  return a.map((point,i)=>{
    if(!i)return false;
    const now=numeric(point),other=numeric(b[i]),prev=numeric(a[i-1]),prior=numeric(b[i-1]);
    if(now===null||other===null||prev===null||prior===null)return false;
    return (op!=='crossunder'&&now>other&&prev<=prior)||(op!=='crossover'&&now<other&&prev>=prior);
  });
}

export function change(op:string,source:Scalar[],length:number){
  return source.map((point,i)=>{
    const now=numeric(point),prev=i>=length?numeric(source[i-length]):null;
    if(now===null||prev===null)return null;
    return finite(op==='roc'?100*(now-prev)/prev:now-prev);
  });
}

export function cumulative(op:string,source:Scalar[]){
  let last=-1,sum=0;
  return source.map((point,i)=>{
    if(op==='barssince'){
      if(point===true)last=i;
      return last<0?null:i-last;
    }
    const x=numeric(point);
    if(x===null)return null;
    sum+=x;
    return finite(sum);
  });
}

// Windows count valid observations. Monotone deques and reversible Welford
// updates keep the work linear even for nested calls at maximum length.
export function rolling(op:string,source:Scalar[],length:number,biased=true){
  const buffer=new Array<number>(length);
  let count=0,head=0,tail=0,sum=0,mean=0,m2=0;
  const extreme=op==='highest'||op==='lowest';
  const values=new Array<number>(length);
  return source.map(point=>{
    const x=numeric(point);
    if(x===null)return null;
    const slot=count%length;
    if(extreme){
      if(head<tail&&buffer[head%length]<=count-length)head++;
      // Store positions in the deque and compare against a ring of values.
      while(head<tail){
        const prev=values[buffer[(tail-1)%length]%length];
        if(op==='highest'?prev>x:prev<x)break;
        tail--;
      }
      values[slot]=x;
      buffer[tail++%length]=count++;
      return count<length?null:values[buffer[head%length]%length];
    }
    if(count>=length){
      const old=buffer[slot];
      sum-=old;
      if(length===1){mean=0;m2=0;}
      else {
        const diff=old-mean;
        mean-=diff/(length-1);
        m2-=diff*(old-mean);
      }
    }
    buffer[slot]=x;
    sum+=x;
    const diff=x-mean;
    mean+=diff/Math.min(++count,length);
    m2+=diff*(x-mean);
    if(count<length)return null;
    if(op==='sum')return finite(sum);
    const variance=Math.max(0,m2)/(biased?length:length-1);
    return finite(op==='stdev'?Math.sqrt(variance):variance);
  });
}
