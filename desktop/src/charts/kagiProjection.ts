import type {UTCTimestamp} from 'lightweight-charts';
import type {Candle, CandleClockBounds} from '../types';

export const defaultKagiReversal = 1;

interface Stroke {from: number; to: number; yang: boolean}
export interface KagiPoint extends Candle {
  time: UTCTimestamp;
  // The horizontal link enters at the previous confirmed level and thickness.
  link?: {level: number; yang: boolean};
  strokes: Stroke[];
}

interface Projection {points: KagiPoint[]; awaitingClose: boolean; error?: string}
const reject = (error: string): Projection => ({points: [], awaitingClose: false, error});

// Compare distances in the canonical decimals of the three input numbers.
// This includes exponent notation, negative prices and exact equality.
function decimal(value: number) {
  const [mantissa, exponent = '0'] = String(value).split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  return {units: BigInt(whole + fraction), power: Number(exponent) - fraction.length};
}

function reachesReversal(a: number, b: number, step: ReturnType<typeof decimal>) {
  const high = decimal(Math.max(a, b)), low = decimal(Math.min(a, b));
  const power = Math.min(high.power, low.power, step.power);
  const scaled = (n: typeof step) => n.units * 10n ** BigInt(n.power - power);
  return scaled(high) - scaled(low) >= scaled(step);
}

export function projectKagi(rows: readonly Candle[], reversal: number, clock?: CandleClockBounds, fetchedAt?: number): Projection {
  if (!Number.isFinite(reversal) || reversal <= 0) return reject('Enter a finite reversal amount greater than zero.');
  if (rows.length > 100_000) return reject('Kagi exceeds 100,000 source candles. Choose a shorter history range.');
  const step = decimal(reversal);
  const points: KagiPoint[] = [];
  let level: number | undefined, shoulder: number | undefined, waist: number | undefined;
  let direction = 0, yang = false, awaitingClose = false;
  for (const [i, row] of rows.entries()) {
    if (!Number.isFinite(row.time) || (i > 0 && row.time <= rows[i-1].time)) return reject('Kagi requires ordered, distinct candle timestamps.');
    const point: KagiPoint = {...row, time: row.time as UTCTimestamp, strokes: []};
    points.push(point);
    const end = row.end_time ?? (clock?.bar_time === row.time ? clock.close_time : undefined);
    const successor = rows[i + 1];
    const ended = end != null && fetchedAt != null && fetchedAt >= end;
    const succeeded = successor && (end == null || successor.time >= end);
    if (row.partial || row.complete === false || (row.complete !== true && !ended && !succeeded)) awaitingClose = true;
    if (awaitingClose) continue;
    const close = row.close;
    if (!Number.isFinite(close)) return reject('Kagi requires finite provider closing prices.');
    if (level === undefined) { level = close; continue; }
    point.link = {level, yang};
    const move = Math.sign(close - level);
    if (move === 0) continue;
    if (direction && move !== direction) {
      if (!reachesReversal(close, level, step)) continue;
      if (direction > 0) shoulder = level;
      else waist = level;
    }
    direction = move;
    const boundary = move > 0 ? shoulder : waist;
    const nextYang = move > 0;
    if (yang !== nextYang && boundary !== undefined &&
        (nextYang ? level <= boundary && close > boundary : level >= boundary && close < boundary)) {
      if (level !== boundary) point.strokes.push({from: level, to: boundary, yang});
      level = boundary;
      yang = nextYang;
    }
    point.strokes.push({from: level, to: close, yang});
    level = close;
  }
  return {points, awaitingClose};
}
