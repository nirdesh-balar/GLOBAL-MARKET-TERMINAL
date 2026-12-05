import type {Candle} from '../types';
import type {StreamFeed} from './client';

// One delivery per 250 ms. A newer snapshot replaces everything preceding it.
export const maxPendingCandles = 128;
export function batchCandles(row:StreamFeed, pending?:StreamFeed, delivered?:StreamFeed):StreamFeed | undefined {
  const prior = pending ?? delivered;
  if (prior && (row.generation < prior.generation ||
      (row.generation === prior.generation && (row.version < prior.version || (row.version === prior.version && !(row.history && prior.candle_gap)))))) return;
  const gap = ():StreamFeed => ({...row, candle:undefined, candle_revisions:[], history:undefined,
    candle_gap:true, state:'stale', error:'Candle continuity unavailable until a history snapshot.'});
  if (!row.history && (prior?.candle_gap || (prior && row.generation !== prior.generation))) return gap();
  const revisions = new Map<number,Candle>();
  if (!row.history) for (const candle of pending?.candle_revisions ?? []) revisions.set(candle.time,candle);
  // A status-only transport frame may still contain the last candle. An
  // explicitly empty delta list means that no prices changed after the cursor.
  const incoming = row.candle_revisions ?? (row.candle ? [row.candle] : []);
  for (const candle of incoming) {
    if (!(revisions.get(candle.time)?.complete && candle.complete === false)) revisions.set(candle.time,candle);
    if (revisions.size > maxPendingCandles) return gap();
  }
  const ordered = Array.from(revisions.values()).sort((a,b)=>a.time-b.time);
  // A skipped native interval has no verified close. Only an authoritative
  // snapshot can establish that a discontinuity was present in provider history.
  let last = row.history ? row.history.candles.at(-1) : prior?.candle_through;
  for (const candle of ordered) {
    if (last && candle.time <= last.time) continue;
    if (last?.end_time !== undefined && candle.time > last.end_time) return gap();
    last = candle;
  }
  return {...row, history:row.history ?? pending?.history,
    candle_revisions:ordered, candle_through:last};
}

// An older, already confirmed candle must never regress to its forming state.
// Reuse unchanged row objects so chart/indicator caches can verify the prefix.
export function mergeCandleRows(base:Candle[], frame:StreamFeed):Candle[] {
  const revisions = frame.candle_revisions ?? (frame.candle ? [frame.candle] : []);
  if (!revisions.length) return base;
  const merged = base.slice();
  for (const candle of revisions) {
    const tail = merged.at(-1);
    if (!tail || candle.time > tail.time) {
      merged.push(candle);
    } else {
      const index = candle.time === tail.time ? merged.length-1 : merged.findIndex(row=>row.time===candle.time);
      if (index >= 0 && !(merged[index].complete && candle.complete === false)) merged[index] = candle;
    }
  }
  return merged.length > 5000 ? merged.slice(-5000) : merged;
}

export function onlyTailChanged(before:Candle[], after:Candle[]) {
  if (!before.length || !after.length || after.length < before.length || after.length > before.length+1) return false;
  return before[0].time===after[0].time && after.every((row,i)=>i===after.length-1 || before[i]===row);
}
