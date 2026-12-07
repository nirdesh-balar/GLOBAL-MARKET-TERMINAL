import type {HistoryResult} from '../types';
import {mergeCandles} from '../refresh/scheduler';
import {reconcileSnapshot} from '../streams/snapshotRevisions';

const snapshotOrders=new WeakMap<HistoryResult,number>();

export function applyChartSnapshot(old:HistoryResult|null,value:HistoryResult,requestOrder?:number):HistoryResult {
  if (old && (value.canonical_id!==old.canonical_id || value.interval!==old.interval)) old=null;
  if (value.historical_only) {
    const retrieved=(snapshot:HistoryResult)=>Math.max(snapshot.fetched_at,snapshot.stream_received_at??0);
    if (old && (retrieved(value)<retrieved(old) || (requestOrder!==undefined && requestOrder<(snapshotOrders.get(old)??0)))) return old;
    if (requestOrder!==undefined) snapshotOrders.set(value,requestOrder);
    return value;
  }
  const incoming=old && value.incremental_only ? {...value,candles:mergeCandles(old.candles,value.candles),
    first_available:old.first_available,last_available:value.last_available>old.last_available?value.last_available:old.last_available,
    actions:mergeCandles(old.actions,value.actions)} : value;
  if (!value.canonical_id?.startsWith('hyperliquid:')) return incoming===value?value:{...incoming,returned:incoming.candles.length};
  const result=reconcileSnapshot(old??undefined,incoming,requestOrder);
  return {...result,returned:result.candles.length,stream_update_only:false,
    first_available:result.candles[0]?.time===value.candles[0]?.time?value.first_available:result.first_available,
    last_available:old && result.candles.length && result.candles.at(-1)!.time> (value.candles.at(-1)?.time??Infinity)
      ? old.last_available : result.last_available};
}
