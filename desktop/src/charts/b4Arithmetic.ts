// Finite binary64 values expressed in units of the least positive subnormal.
const bits = new DataView(new ArrayBuffer(8));
const hidden = 1n << 52n;
const unit = 1n << 1074n;
const infinityBits = 0x7ff0000000000000n;

function positiveUnits(encoded: bigint): bigint {
  const exponent = Number(encoded >> 52n);
  const fraction = encoded & (hidden - 1n);
  return exponent ? (hidden + fraction) << BigInt(exponent - 1) : fraction;
}

function units(value: number): bigint {
  bits.setFloat64(0, Math.abs(value));
  const magnitude = positiveUnits(bits.getBigUint64(0));
  return value < 0 ? -magnitude : magnitude;
}

function roundedMean(total: bigint, count: number): number {
  const magnitude = total < 0n ? -total : total;
  const n = BigInt(count);
  const shift = Math.max(0, (magnitude / n).toString(2).length - 53);
  const divisor = n << BigInt(shift);
  let significand = magnitude / divisor;
  const twice = 2n * (magnitude % divisor);
  if (twice > divisor || (twice === divisor && (significand & 1n))) significand++;
  const value = Number(significand) * 2 ** (shift - 1074);
  return total < 0n && value ? -value : value;
}

export function exactMean(values: number[]): number {
  return roundedMean(values.reduce((s, v) => s + units(v), 0n), values.length);
}

export function compositeMean(values: number[]): number {
  let sum = 0;
  for (const value of values) {
    const next = sum + value;
    // FastTwoSum residual with the larger operand first.
    const residual = Math.abs(sum) >= Math.abs(value) ? value - (next - sum) : sum - (next - value);
    if (residual !== 0 || !Number.isFinite(next)) return exactMean(values);
    sum = next;
  }
  return sum / values.length;
}

export function weightedForce(raw: number, previous: number, length: number): number {
  const weight = length - 1;
  const current = 2 * raw, prior = weight * previous;
  const numerator = current + prior;
  if (Number.isFinite(numerator)) {
    // For opposing terms more than a factor of two apart the condition number
    // of the sum is at most three. Near cancellation, retain the product tail.
    if (raw * Math.sign(previous) >= 0 || Math.abs(current) < Math.abs(prior) / 2 ||
        Math.abs(prior) < Math.abs(current) / 2) return numerator / (length + 1) || 0;
    bits.setFloat64(0, previous);
    bits.setUint32(4, 0);
    const high = bits.getFloat64(0);
    // 21 leading and 32 trailing significand bits each multiply exactly by the
    // at-most-nine-bit integer weight. Sterbenz gives the exact first difference.
    const leading = high * weight;
    if (Math.abs(current) >= Math.abs(leading) / 2 && Math.abs(leading) >= Math.abs(current) / 2) {
      return ((current + leading) + (previous - high) * weight) / (length + 1) || 0;
    }
  }
  return roundedMean(2n * units(raw) + BigInt(weight) * units(previous), length + 1);
}

const compare = (a: bigint, b: bigint) => a < b ? -1 : a > b ? 1 : 0;

// Compare candidate doubles and their rounding midpoints without rounding sqrt(D).
function exactBand(values: number[], deviation: number): number | null {
  const origin = units(values[0]);
  const offsets = values.map(value => units(value) - origin);
  const n = BigInt(values.length);
  const sum = offsets.reduce((s, x) => s + x, 0n);
  const variance = n * offsets.reduce((s, x) => s + x*x, 0n) - sum*sum;
  if (!variance) return null;
  const t = (n * offsets[offsets.length-1] - sum) << 2148n;
  if (!t) return .5;
  const tSquared = t*t, factor = units(deviation);
  // q is the candidate in half-subnormal units. Compare 2*d*(q/2U−½)*sqrt(D) with T.
  function against(q: bigint): number {
    const left = (q - unit) * factor;
    if ((left < 0n) !== (t < 0n)) return left < 0n ? -1 : 1;
    const order = compare(left * left * variance, tSquared);
    return t < 0n ? -order : order;
  }
  const atZero = against(0n);
  if (!atZero) return 0;
  const sign = atZero > 0 ? -1 : 1;
  const order = (q: bigint) => sign * against(sign < 0 ? -q : q);
  let lo = 0n, hi = infinityBits;
  while (hi - lo > 1n) {
    const mid = (lo + hi) >> 1n;
    if (order(2n * positiveUnits(mid)) <= 0) lo = mid;
    else hi = mid;
  }
  // The notional successor of MAX is 2^1024; its bits also give that dyadic scale.
  const side = order(positiveUnits(lo) + positiveUnits(hi));
  const nearest = side < 0 || (side === 0 && (lo & 1n)) ? hi : lo;
  if (nearest === infinityBits) return null;
  bits.setBigUint64(0, nearest);
  return sign * bits.getFloat64(0) || 0;
}

export function percentB(values: number[], deviation: number): number | null {
  const last = values[values.length - 1];
  let sum = 0, squares = 0, max = 0;
  for (const x of values) {
    // Sterbenz's lemma makes these translated differences exact for nearby prices.
    if (x !== last && !(last !== 0 && x/last >= .5 && x/last <= 2)) return exactBand(values,deviation);
    const diff = last - x;
    sum += diff;
    squares += diff * diff;
    max = Math.max(max, Math.abs(diff));
  }
  if (max === 0) return null;
  const n = values.length, mean = sum/n, second = squares/n, variance = second - mean*mean;
  // Roundoff in n sums and in subtracting moments must not dominate the result.
  const error = 8 * n * Number.EPSILON;
  if (!(second >= 2**-1022 && Number.isFinite(second) && variance > error*second &&
        Math.abs(mean) > error*max)) return exactBand(values,deviation);
  const correction = (mean/Math.sqrt(variance)) * .5 / deviation;
  const result = .5 + correction;
  return Number.isFinite(result) && Math.abs(result) > error*(.5+Math.abs(correction))
    ? result : exactBand(values,deviation);
}
