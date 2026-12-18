// Use a single timer for a licensed feed and local effective dates.
type LocalIndex={auto:boolean;pending:{effective?:string}};
type Clock=Pick<Window,'setTimeout'|'clearTimeout'|'addEventListener'|'removeEventListener'>;
export function scheduleMembership(
  read:()=>Promise<{indices:LocalIndex[];delivery?:{hours:number;next_check_ms?:number|null;failed?:boolean;outcome?:string}}>, warn:(message:string)=>void, clock:Clock=window, now=Date.now
){
  let disposed=false, busy=false, due=0, failures=0, timer:number|undefined;
  let reconnect=false;
  const retryDelay=(interval:number)=>{
    // Limit the retry burst. After eight backoffs resume the normal cadence.
    if(failures>=8)return interval;
    return Math.min(3600000,60000*2**failures++);
  };
  const check=async()=>{
    if(disposed||busy)return;
    const remaining=due-now();
    if(remaining>0){timer=clock.setTimeout(check,remaining);return;}
    busy=true;
    try{
      const {indices,delivery}=await read();
      if(disposed)return;
      const time=now();
      const interval=(delivery?.hours??24)*3600000;
      reconnect=delivery?.outcome==='offline';
      const failed=delivery?.failed&&!reconnect&&delivery.outcome!=='paused';
      warn(failed?'Constituent update failed. Last saved lists retained.':'');
      const delay=failed?retryDelay(interval):delivery?.next_check_ms??interval;
      if(!failed)failures=0;
      const upcoming=indices.filter(x=>x.auto&&x.pending.effective)
        .map(x=>Date.parse(x.pending.effective+'T00:00:00+05:30')).filter(t=>t>time);
      due=Math.min(time+delay,...upcoming);
    }catch{
      if(disposed)return;
      warn('Index refresh paused. Last saved lists retained. Check the NSE directory.');
      due=now()+retryDelay(86400000);
    }finally{
      busy=false;
      if(!disposed)timer=clock.setTimeout(check,Math.max(1,due-now()));
    }
  };
  const offline=()=>{reconnect=true;};
  const online=()=>{
    if(disposed||(!reconnect&&now()<due))return;
    due=0;
    if(!busy){clock.clearTimeout(timer);void check();}
  };
  clock.addEventListener('offline',offline);
  clock.addEventListener('online',online);
  void check();
  return ()=>{disposed=true;clock.clearTimeout(timer);clock.removeEventListener('offline',offline);clock.removeEventListener('online',online);};
}
