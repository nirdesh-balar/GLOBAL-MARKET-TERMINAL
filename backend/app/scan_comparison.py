"""Scanner-only numeric expressions. Operands select existing analytical series."""
import math
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .indicators import source
from .models import Source

ScanInterval = Literal['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1M']
Period = Annotated[int, Field(ge=2, le=500)]


class StrictModel(BaseModel):
    model_config = ConfigDict(strict=True, extra='forbid', allow_inf_nan=False)


class Price(StrictModel):
    kind: Literal['price']
    source: Source = 'close'


class Average(StrictModel):
    kind: Literal['EMA', 'SMA', 'WMA', 'RSI']
    period: Period
    source: Source = 'close'


class ATR(StrictModel):
    kind: Literal['ATR']
    period: Period


class MACD(StrictModel):
    kind: Literal['MACD']
    output: Literal['line', 'signal', 'histogram'] = 'line'
    fast: int = Field(default=12, ge=1, le=499)
    slow: Period = 26
    signal: int = Field(default=9, ge=1, le=500)
    source: Source = 'close'

    @model_validator(mode='after')
    def valid(self):
        if self.fast >= self.slow:
            raise ValueError('MACD fast period must precede slow period')
        return self


class Band(StrictModel):
    kind: Literal['BB']
    output: Literal['upper', 'middle', 'lower']
    period: Period
    deviation: float = Field(default=2, gt=0, le=10)
    source: Source = 'close'


class Threshold(StrictModel):
    kind: Literal['number']
    value: float = Field(ge=-1e15, le=1e15)
    currency: str = Field(default='', max_length=12, pattern=r'^[A-Za-z0-9]*$')


Series = Price | Average | ATR | MACD | Band


class Comparison(StrictModel):
    type: Literal['comparison']
    interval: ScanInterval | None = Field(default=None, exclude_if=lambda v: v is None)
    left: Series = Field(discriminator='kind')
    op: Literal['gt', 'gte', 'lt', 'lte', 'eq', 'neq', 'cross_over', 'cross_under']
    right: Series | Threshold = Field(discriminator='kind')

    @model_validator(mode='after')
    def units(self):
        oscillator = self.left.kind == 'RSI'
        if isinstance(self.right, Threshold):
            if oscillator and (self.right.currency or not 0 <= self.right.value <= 100):
                raise ValueError('RSI requires a unitless threshold from 0 to 100')
            if not oscillator and not self.right.currency:
                raise ValueError('Enter the exact quote currency for the threshold')
        elif oscillator != (self.right.kind == 'RSI'):
            raise ValueError('Compare RSI with another RSI or a unitless threshold')
        return self


def tail(engine, operand):
    """Only the last two values matter. IndicatorCalculator retains warmup gaps."""
    kind = operand.kind
    if kind == 'number':
        return [operand.value, operand.value]
    if kind == 'price':
        return source(engine.rows[-2:], operand.source)
    if kind == 'ATR':
        values = engine.indicator(kind, period=operand.period)[0]
    elif kind == 'RSI':
        values = engine.indicator(kind, period=operand.period, source=operand.source)[0]
    elif kind == 'MACD':
        index = ('line', 'signal', 'histogram').index(operand.output)
        values = engine.indicator(kind, fast=operand.fast, slow=operand.slow,
                                  signal=operand.signal, source=operand.source)[index]
    elif kind == 'BB':
        index = ('upper', 'middle', 'lower').index(operand.output)
        values = engine.indicator(kind, length=operand.period, deviation=operand.deviation,
                                  source=operand.source)[index]
    else:
        values = engine.indicator(kind, length=operand.period, source=operand.source)[0]
    return values[-2:]


def compare(engine, node):
    if not engine.rows or not engine.valid:
        return None, 'No valid eligible candles', {}
    if isinstance(node.right, Threshold) and node.right.currency:
        if node.right.currency != engine.security.get('currency'):
            return None, 'Threshold currency differs from instrument currency', {}
    cross = node.op in ('cross_over', 'cross_under')
    needed = 2 if cross else 1
    left, right = tail(engine, node.left), tail(engine, node.right)
    for values in (left, right):
        if len(values) < needed or any(v is None or not math.isfinite(v) for v in values[-needed:]):
            return None, 'Two consecutive valid values required' if cross else 'Indicator warming up', {}
    a, b = left[-1], right[-1]
    evidence = dict(left=a, right=b, op=node.op)
    if cross:
        evidence.update(previous_left=left[-2], previous_right=right[-2])
        if node.op == 'cross_over':
            return left[-2] <= right[-2] and a > b, None, evidence
        return left[-2] >= right[-2] and a < b, None, evidence
    return dict(gt=a > b, gte=a >= b, lt=a < b, lte=a <= b, eq=a == b, neq=a != b)[node.op], None, evidence
