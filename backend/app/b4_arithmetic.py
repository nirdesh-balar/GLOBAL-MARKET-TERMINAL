"""Numerical fallbacks confined to Bollinger %B and Elder Force Index."""
import math
import struct
import sys
from fractions import Fraction


def composite_mean(values):
    total = 0.
    for value in values:
        next_sum = total + value
        residual = value-(next_sum-total) if abs(total)>=abs(value) else total-(next_sum-value)
        if residual or not math.isfinite(next_sum):
            return float(sum(map(Fraction,values))/len(values))
        total = next_sum
    return total/len(values)


def weighted_force(raw, previous, length):
    weight = length-1
    current, prior = 2*raw, previous*weight
    numerator = current + prior
    if math.isfinite(numerator):
        if (raw*math.copysign(1,previous)>=0 or abs(current)<abs(prior)/2
                or abs(prior)<abs(current)/2):
            return numerator/(length+1) or 0.
        # Split into exact products of at most 21+9 and 32+9 bits.
        mantissa, exponent = math.frexp(previous)
        high = math.ldexp(math.trunc(mantissa*2**21), exponent-21)
        leading = high*weight
        if abs(current)>=abs(leading)/2 and abs(leading)>=abs(current)/2:
            return ((current+leading) + (previous-high)*weight)/(length+1) or 0.
    return float((2*Fraction(raw)+weight*Fraction(previous))/(length+1))


def _units(value):
    num, den = float(value).as_integer_ratio()
    return num << (1075-den.bit_length())


def _positive_units(bits):
    exp = bits >> 52
    frac = bits & ((1<<52)-1)
    return ((1<<52)+frac) << (exp-1) if exp else frac


def _exact_band(values, deviation):
    origin = _units(values[0])
    offsets = [_units(v)-origin for v in values]
    n, total = len(values), sum(offsets)
    variance = n*sum(x*x for x in offsets)-total*total
    if not variance:
        return None
    t = (n*offsets[-1]-total) << 2148
    if not t:
        return .5
    square = t*t
    factor = _units(deviation)

    def against(q):
        left = (q-(1<<1074))*factor
        if (left<0)!=(t<0):
            return -1 if left<0 else 1
        lhs = left*left*variance
        order = (lhs>square)-(lhs<square)
        return -order if t<0 else order

    sign = -against(0)
    if not sign:
        return 0.
    lo, hi = 0, 0x7ff0000000000000
    while hi-lo>1:
        mid = (hi+lo)//2
        if sign*against(sign*2*_positive_units(mid))<=0:
            lo = mid
        else:
            hi = mid
    side = sign*against(sign*(_positive_units(lo)+_positive_units(hi)))
    nearest = hi if side<0 or (side==0 and lo%2) else lo
    if nearest==0x7ff0000000000000:
        return None
    return sign*struct.unpack('>d',nearest.to_bytes(8,'big'))[0] or 0.


def percent_b(values, deviation):
    last = values[-1]
    total = squares = maximum = 0.
    for x in values:
        if x!=last and not (last and .5<=x/last<=2):
            return _exact_band(values,deviation)
        diff = last-x
        total += diff
        squares += diff*diff
        maximum = max(maximum,abs(diff))
    if not maximum:
        return None
    n = len(values)
    mean, second = total/n, squares/n
    variance = second-mean*mean
    error = 8*n*sys.float_info.epsilon
    if not (sys.float_info.min<=second<math.inf and variance>error*second and abs(mean)>error*maximum):
        return _exact_band(values,deviation)
    correction = mean/math.sqrt(variance)*.5/deviation
    result = .5+correction
    if math.isfinite(result) and abs(result)>error*(.5+abs(correction)):
        return result
    return _exact_band(values,deviation)
