import type {CustomContext} from './custom';
import {applyCandleFrame,nextHistoryOrder,reconcileSnapshot} from '../streams/snapshotRevisions';
import type {StreamFeed} from '../streams/client';
export type BenchmarkHistory=NonNullable<CustomContext['benchmarks']>[string];

export function mergeBenchmarkSnapshot(previous:BenchmarkHistory|undefined,incoming:BenchmarkHistory,requestOrder?:number):BenchmarkHistory{
 const same=previous?.instrument?.provider===incoming.instrument?.provider &&
   previous?.instrument?.canonical_id===incoming.instrument?.canonical_id && previous?.interval===incoming.interval;
 if(incoming.instrument?.provider!=='hyperliquid')return same && previous && previous.fetched_at>incoming.fetched_at?previous:incoming;
 return reconcileSnapshot(same?previous:undefined,incoming,requestOrder);
}
export function applyBenchmarkFrame(entry:BenchmarkHistory,frame:StreamFeed,order=nextHistoryOrder()):BenchmarkHistory{
 if(entry.interval && frame.interval && entry.interval!==frame.interval)return entry;
 if(frame.identity && entry.instrument?.canonical_id && frame.identity!==entry.instrument.canonical_id)return entry;
 const base=frame.history?{...entry,candles:frame.history.candles,fetched_at:frame.history.fetched_at,stream_received_at:frame.history.stream_received_at}:entry;
 return applyCandleFrame(entry,base,frame,order);
}
