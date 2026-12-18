// Use a single timer for a licensed feed and local effective dates.
type LocalIndex={auto:boolean;pending:{effective?:string}};
type Clock=Pick<Window,'setTimeout'|'clearTimeout'|'addEventListener'|'removeEventListener'>;
export function scheduleMembership(
  read:()=>Promise<{indices:LocalIndex[];delivery?:{hours:number}}>, warn:(message:string)=>void, clock:Clock=window, now=Date.now
){
  let disposed=false, busy=false, due=0, failures=0, timer:number|undefined;
  const check=async()=>{
    if(disposed||busy)return;
    const remaining=due-now();
    if(remaining>0){timer=clock.setTimeout(check,remaining);return;}
    busy=true;
    try{
      const {indices,delivery}=await read();
      if(disposed)return;
      failures=0;
      warn('');
      const time=now();
      const upcoming=indices.filter(x=>x.auto&&x.pending.effective)
        .map(x=>Date.parse(x.pending.effective+'T00:00:00+05:30')).filter(t=>t>time);
      due=Math.min(time+(delivery?.hours??24)*3600000,...upcoming);
    }catch{
      if(disposed)return;
      warn('Index refresh paused. Last saved lists retained. Check the NSE directory.');
      due=now()+Math.min(3600000,60000*2**Math.min(6,failures++));
    }finally{
      busy=false;
      if(!disposed)timer=clock.setTimeout(check,Math.max(1,due-now()));
    }
  };
  const online=()=>{if(!busy&&now()>=due){clock.clearTimeout(timer);void check();}};
  clock.addEventListener('online',online);
  void check();
  return ()=>{disposed=true;clock.clearTimeout(timer);clock.removeEventListener('online',online);};
}
