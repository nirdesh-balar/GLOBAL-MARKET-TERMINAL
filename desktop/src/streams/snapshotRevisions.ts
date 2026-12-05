import type {Candle} from '../types';
import type {StreamFeed} from './client';
import {mergeCandles} from '../refresh/scheduler';
import {mergeCandleRows} from './candleRevisions';

// Renderer-local ordering compares a shared request's dispatch to accepted
// stream publications. Backend fetched_at distinguishes cached and fresh data.
let sequence = 0;
export const nextHistoryOrder = () => ++sequence;
const revisionState = Symbol('candle snapshot revisions');
type Stamp = {order:number; through:number};
interface State {
  generation?:number;
  version?:number;
  awaitingSnapshot?:boolean;
  resetOrder:number;
  generationOrder:number;
  requestOrder:number;
  snapshotAt:number;
  revisions:Map<number,Stamp>;
}
interface History {
  candles:Candle[];
  fetched_at:number;
  stream_received_at?:number;
  [revisionState]?:State;
}
const empty = ():State => ({resetOrder:0, generationOrder:0, requestOrder:0, snapshotAt:0, revisions:new Map()});

export function applyCandleFrame<T extends History>(old:T, baseline:T, frame:StreamFeed, order:number):T {
  const prior=old[revisionState];
  if (prior?.generation!==undefined && frame.generation!==undefined) {
    if (frame.generation<prior.generation) return old;
    if (frame.generation===prior.generation && frame.version!==undefined && prior.version!==undefined &&
        (frame.version<prior.version || (frame.version===prior.version && !(frame.history && prior.awaitingSnapshot)))) return old;
    if ((frame.generation>prior.generation || prior.awaitingSnapshot) && !frame.history && !frame.candle_gap) return old;
  }
  const state:State=frame.history || !prior ? empty() : {...prior};
  state.generationOrder=prior?.generation!==undefined && frame.generation!==prior.generation
    ? order : prior?.generationOrder??0;
  state.awaitingSnapshot=!!frame.candle_gap;
  state.generation=frame.generation;
  state.version=frame.version;
  if (frame.history || frame.candle_gap) state.resetOrder=order;
  if (frame.history || !prior) state.snapshotAt=Math.max(baseline.fetched_at,baseline.stream_received_at??0);
  const candles=mergeCandleRows(baseline.candles,frame);
  const updates=frame.candle_revisions ?? (frame.candle?[frame.candle]:[]);
  if (updates.length) {
    state.revisions=new Map(state.revisions);
    const accepted=new Set(updates);
    for (const bar of candles) {
      if (accepted.has(bar)) state.revisions.set(bar.time,{order,through:Math.max(state.snapshotAt,baseline.fetched_at,frame.received_at)});
    }
    const first=candles[0]?.time;
    for (const time of state.revisions.keys()) if (time<first) state.revisions.delete(time);
  }
  return {...baseline,candles,stream_received_at:frame.received_at,[revisionState]:state};
}

export function reconcileSnapshot<T extends History>(old:T|undefined, incoming:T, requestOrder?:number):T {
  const snapshotAt=Math.max(incoming.fetched_at,incoming.stream_received_at??0);
  if (!old) return {...incoming,candles:mergeCandles([],incoming.candles).slice(-5000),
    [revisionState]:{...empty(),snapshotAt,requestOrder:requestOrder??0}};
  const state=old[revisionState] ?? empty();
  const older=snapshotAt<Math.max(state.snapshotAt,old.fetched_at) ||
    (requestOrder!==undefined && (requestOrder<state.requestOrder || requestOrder<state.resetOrder));
  if (older) {
    // A superseded response can extend the historical prefix within this
    // generation. It cannot revise an overlap or introduce a speculative tail.
    if (requestOrder!==undefined && requestOrder<state.generationOrder) return old;
    const first=old.candles[0]?.time;
    const prefix=incoming.candles.filter(c=>c.time<first);
    return prefix.length ? {...old,candles:mergeCandles(prefix,old.candles).slice(-5000)} : old;
  }

  const retained=new Map<number,Stamp>();
  const overlay:Candle[]=[];
  for (const candle of old.candles) {
    const stamp=state.revisions.get(candle.time);
    if (stamp && (stamp.through>=incoming.fetched_at || (requestOrder!==undefined && stamp.order>requestOrder))) {
      overlay.push(candle);
      retained.set(candle.time,{...stamp,through:Math.max(stamp.through,incoming.fetched_at)});
    }
  }
  // Older callers can supply a live tail without per-timestamp evidence.
  if (!old[revisionState] && (old.stream_received_at??0)>incoming.fetched_at) {
    const tail=old.candles.at(-1), last=incoming.candles.at(-1);
    if (tail && last && tail.time===last.time) overlay.push(tail);
    else overlay.push(...old.candles.filter(c=>!last || c.time>last.time));
    for(const candle of overlay) retained.set(candle.time,{order:0,through:old.stream_received_at!});
  }
  const candles=mergeCandles(incoming.candles,overlay).slice(-5000);
  for (const time of retained.keys()) if (time<candles[0]?.time) retained.delete(time);
  return {...incoming,candles,stream_received_at:overlay.length?old.stream_received_at:incoming.stream_received_at,
    [revisionState]:{...state,snapshotAt,requestOrder:requestOrder??state.requestOrder,revisions:retained}};
}
