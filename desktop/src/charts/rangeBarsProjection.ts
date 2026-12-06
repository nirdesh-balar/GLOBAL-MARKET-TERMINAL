import type {UTCTimestamp} from 'lightweight-charts';
import type {Candle, CandleClockBounds} from '../types';

export const defaultRangeSize = 1;
export const maxRangeSize = 1e12;
const maxObservations = 100_000;
const maxBars = 50_000;

export interface RangeBar {open:number; high:number; low:number; close:number}
export interface RangePoint extends Candle {
  time: UTCTimestamp;
  completedBars: RangeBar[];
  workingBar?: RangeBar;
}
interface Projection {points:RangePoint[]; awaitingClose:boolean; error?:string}
const reject = (error:string):Projection => ({points:[], awaitingClose:false, error});

// Use the canonical decimal representation of each finite provider number.
function decimal(value:number) {
  const [mantissa, exponent='0'] = String(value).split('e');
  const [whole, fraction=''] = mantissa.split('.');
  return {units:BigInt(whole+fraction), power:Number(exponent)-fraction.length};
}
function unitsAt(number:ReturnType<typeof decimal>, power:number) {
  return number.units * 10n ** BigInt(number.power-power);
}

export function projectRangeBars(rows:readonly Candle[], size:number, clock?:CandleClockBounds, fetchedAt?:number):Projection {
  if (!Number.isFinite(size) || size<=0 || size>maxRangeSize) return reject('Range must be positive and at most 1 trillion price units.');
  if (rows.length>maxObservations) return reject('Range Bars exceeds 100,000 candles. Shorten history.');
  const range = decimal(size);
  let power = range.power;
  const closes:ReturnType<typeof decimal>[] = [];
  let awaitingClose = false;
  for (const [i,row] of rows.entries()) {
    if (!Number.isFinite(row.time) || (i>0 && row.time<=rows[i-1].time)) return reject('Range Bars requires distinct increasing timestamps.');
    const end = row.end_time ?? (clock?.bar_time===row.time ? clock.close_time : undefined);
    const ended = end!=null && fetchedAt!=null && fetchedAt>=end;
    const next = rows[i+1];
    const succeeded = next && (end==null || next.time>=end);
    if (row.partial || row.complete===false || (row.complete!==true && !ended && !succeeded)) awaitingClose = true;
    if (awaitingClose) continue;
    if (!Number.isFinite(row.close)) return reject('Range Bars requires finite completed closing prices.');
    const value = decimal(row.close);
    power = Math.min(power,value.power);
    closes.push(value);
  }

  const points:RangePoint[] = [];
  const step = unitsAt(range,power);
  const chartPrice = (price:bigint) => Number(price+'e'+power);
  let open = 0n, high = 0n, low = 0n, count = 0;
  for (const [i,row] of rows.entries()) {
    const point:RangePoint = {...row,time:row.time as UTCTimestamp,completedBars:[]};
    points.push(point);
    if (i>=closes.length) continue;
    const close = unitsAt(closes[i],power);
    if (i===0) open=high=low=close;
    // A reversal can finish the current bar using an earlier observation's
    // extreme. Only the remaining displacement starts from a fresh open.
    const up = close>=low+step;
    if (up || close<=high-step) {
      let boundary = up ? low+step : high-step;
      const remaining = up ? close-boundary : boundary-close;
      const generated = 1n + remaining/step;
      if (generated>BigInt(maxBars-count)) return reject('Range Bars exceeds 50,000 completed bars. Increase range or shorten history.');
      const length = Number(generated);
      for (let j=0;j<length;j++) {
        const endpoint = chartPrice(boundary);
        // Rendering rounds each exact decimal boundary once to binary64.
        // Keep the exact integer boundary for the next bar.
        const barHigh = up ? endpoint : chartPrice(high);
        const barLow = up ? chartPrice(low) : endpoint;
        if (barHigh<=barLow) return reject('Range cannot be represented at this price. Increase range.');
        point.completedBars.push({open:chartPrice(open),high:barHigh,low:barLow,close:endpoint});
        open=high=low=boundary;
        boundary += up ? step : -step;
      }
      count += length;
    }
    if (close>high) high=close;
    if (close<low) low=close;
    point.workingBar={open:chartPrice(open),high:chartPrice(high),low:chartPrice(low),close:row.close};
  }
  return {points,awaitingClose};
}
