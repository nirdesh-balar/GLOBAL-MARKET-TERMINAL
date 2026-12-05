import type {UTCTimestamp} from 'lightweight-charts';
import type {Candle, CandleClockBounds} from '../types';

export const defaultRenkoSize = 1;
const maxBricks = 50_000;
const maxObservations = 100_000;
export interface RenkoPoint extends Candle {
  time: UTCTimestamp;
  bricks: {open:number; close:number}[];
}
interface Projection {points: RenkoPoint[]; count: number; awaitingClose?: boolean; error?: string}
const reject = (error: string): Projection => ({points: [], count: 0, error});

// Use the provider number's canonical decimal representation. Rounding the
// quotient with an epsilon would turn some genuine near misses into crossings.
function decimal(price: number) {
  const [mantissa, exponent = '0'] = String(price).split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  return {units: BigInt(whole + fraction), exponent: Number(exponent) - fraction.length};
}
const shift = (units: bigint, places: number) => units * 10n ** BigInt(places);

export function projectRenko(rows: readonly Candle[], size: number, clock?: CandleClockBounds, fetchedAt?: number): Projection {
  if (!Number.isFinite(size) || size <= 0) return reject('Enter a finite brick size greater than zero.');
  if (rows.length > maxObservations) return reject('Renko exceeds 100,000 source candles. Choose a shorter history range.');
  const step = decimal(size);
  let gridExponent = step.exponent;
  let stride = step.units;
  let level: bigint | undefined;
  let direction = 0n;
  let count = 0;
  let awaitingClose = false;
  const points: RenkoPoint[] = [];
  for (const [index, row] of rows.entries()) {
    const point: RenkoPoint = {...row, time: row.time as UTCTimestamp, bricks: []};
    points.push(point);
    // A later observation proves that the preceding interval ended. Explicitly
    // partial aggregates remain incomplete even when later candles exist.
    const successor = rows[index + 1];
    const end = row.end_time ?? (clock?.bar_time === row.time ? clock.close_time : undefined);
    const closedAtFetch = row.complete !== false && end !== undefined && fetchedAt !== undefined && fetchedAt >= end;
    if (!row.partial && row.complete === false && successor) awaitingClose = true;
    if (awaitingClose) continue;
    const closed = row.complete === true || closedAtFetch || (successor && successor.time > row.time &&
      (end == null || successor.time >= end));
    if (row.partial || !closed) continue;
    if (!Number.isFinite(row.close)) return reject('Renko requires finite provider closing prices.');
    const observed = decimal(row.close);
    if (level === undefined) {
      gridExponent = Math.min(step.exponent, observed.exponent);
      stride = shift(step.units, step.exponent - gridExponent);
      level = shift(observed.units, observed.exponent - gridExponent);
      continue;
    }
    const exponent = Math.min(gridExponent, observed.exponent);
    const levels = (shift(observed.units, observed.exponent - exponent) - shift(level, gridExponent - exponent)) /
      shift(stride, gridExponent - exponent);
    if (levels === 0n) continue;
    const sign = levels > 0n ? 1n : -1n;
    const reverse = direction === -sign;
    const distance = levels * sign;
    if (reverse && distance < 2n) continue;
    const bricks = Number(distance - (reverse ? 1n : 0n));
    if (bricks > maxBricks - count) return reject('Renko exceeds 50,000 bricks. Increase brick size or shorten history.');
    const increment = sign * stride;
    if (reverse) level += increment;
    for (let i = 0; i < bricks; i++) {
      const open = Number(level + 'e' + gridExponent);
      level += increment;
      const close = Number(level + 'e' + gridExponent);
      if (!Number.isFinite(open) || !Number.isFinite(close) || open === close) {
        return reject('Brick size is too small to distinguish adjacent prices. Increase brick size.');
      }
      point.bricks.push({open, close});
    }
    direction = sign;
    count += bricks;
  }
  return {points, count, awaitingClose};
}
