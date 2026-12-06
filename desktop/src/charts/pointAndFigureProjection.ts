import type {UTCTimestamp} from 'lightweight-charts';
import type {Candle, CandleClockBounds} from '../types';

export const defaultBoxSize = 1;
export const defaultReversalBoxes = 3;
export const maxBoxSize = 1e12;
export const maxReversalBoxes = 50_000;
const maxBoxes = 50_000;
const maxObservations = 100_000;

export interface PointAndFigurePoint extends Candle {
  time: UTCTimestamp;
  column: number | null;
  mark: 'X' | 'O' | null;
  // Previous box center (or seed), then the centers added at this timestamp.
  previousLevel?: number;
  boxes: number[];
}

interface Projection {points: PointAndFigurePoint[]; awaitingClose: boolean; error?: string}
const reject = (error: string): Projection => ({points: [], awaitingClose: false, error});

function decimal(value: number) {
  const [mantissa, exponent = '0'] = String(value).split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  return {units: BigInt(whole + fraction), power: Number(exponent) - fraction.length};
}
const scale = (units: bigint, places: number) => units * 10n ** BigInt(places);

export function projectPointAndFigure(rows: readonly Candle[], size: number, reversal: number,
    clock?: CandleClockBounds, fetchedAt?: number): Projection {
  if (!Number.isFinite(size) || size <= 0 || size > maxBoxSize) return reject('Box size must be positive and at most 1 trillion price units.');
  if (!Number.isInteger(reversal) || reversal < 1 || reversal > maxReversalBoxes) return reject('Reversal must be a whole number from 1 to 50,000 boxes.');
  if (rows.length > maxObservations) return reject('Point & Figure exceeds 100,000 candles. Shorten the history range.');
  const step = decimal(size);
  const points: PointAndFigurePoint[] = [];
  let level: bigint | undefined, power = step.power, stride = step.units;
  let direction = 0, column = 0, count = 0, awaitingClose = false;
  for (const [i,row] of rows.entries()) {
    if (!Number.isFinite(row.time) || (i && row.time <= rows[i-1].time)) return reject('Point & Figure requires distinct, increasing provider timestamps.');
    const point: PointAndFigurePoint = {...row, time:row.time as UTCTimestamp, column:null, mark:null, boxes:[]};
    points.push(point);
    const end = row.end_time ?? (clock?.bar_time === row.time ? clock.close_time : undefined);
    const ended = end != null && fetchedAt != null && fetchedAt >= end;
    const next = rows[i+1];
    const succeeded = next && (end == null || next.time >= end);
    if (row.partial || row.complete === false || (row.complete !== true && !ended && !succeeded)) awaitingClose = true;
    if (awaitingClose) continue;
    if (!Number.isFinite(row.close)) return reject('Point & Figure requires finite completed closing prices.');
    const observed = decimal(row.close);
    if (level === undefined) {
      power = Math.min(step.power, observed.power);
      stride = scale(step.units, step.power - power);
      level = scale(observed.units, observed.power - power);
      continue;
    }
    // Integer division truncates toward zero, so a near miss in either
    // direction never reaches a box. Keep grid levels exact between candles.
    const common = Math.min(power, observed.power);
    const distance = (scale(observed.units, observed.power-common) - scale(level, power-common)) /
      scale(stride, power-common);
    const move = distance < 0n ? -1 : 1;
    const n = distance < 0n ? -distance : distance;
    if (n > 0n && (direction !== -move || n >= BigInt(reversal))) {
      if (n > BigInt(maxBoxes-count)) return reject('Point & Figure exceeds 50,000 boxes. Increase box size or shorten history.');
      if (move !== direction) column++;
      direction = move;
      const increment = BigInt(move) * stride;
      let previous = Number(level + 'e' + power);
      point.previousLevel = previous;
      for (let j=0; j<Number(n); j++) {
        level += increment;
        const price = Number(level + 'e' + power);
        if (!Number.isFinite(price) || price === previous) return reject('Box levels cannot be distinguished at this price. Increase box size.');
        point.boxes.push(price);
        previous = price;
      }
      count += Number(n);
    }
    if (direction) {
      point.column = column;
      point.mark = direction > 0 ? 'X' : 'O';
    }
  }
  return {points, awaitingClose};
}
