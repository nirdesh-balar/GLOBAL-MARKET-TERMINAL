"""Golden chart values, including every replay prefix, shared with the renderer test."""
import json
from pathlib import Path

import pytest

from app.indicators import IndicatorCalculator


CASES = json.loads((Path(__file__).resolve().parents[2] / 'scripts/fixtures/b1-numerical.json').read_text())


@pytest.mark.parametrize('case', CASES, ids=lambda c: c['kind'])
def test_numerical_contract(case):
    closes = case['close']
    rows = [dict(time=case['times'][i] if 'times' in case else 1735813800 + i * 60, open=case.get('open', closes)[i],
                 high=value, low=value, close=value, volume=case.get('volume', [1] * len(closes))[i],
                 session=case.get('sessions', [None] * len(closes))[i]) for i, value in enumerate(closes)]
    cfg = dict(id='fixture', kind=case['kind'], **case['config'])
    for size in range(1, len(rows) + 1):
        result = IndicatorCalculator.calculate(rows[:size], [cfg], case.get('interval', '1m'), case.get('zone', 'Asia/Kolkata'))
        assert len(result['series']) == len(case['expected'])
        for series, expected in zip(result['series'], case['expected']):
            assert [p['time'] for p in series['points']] == [row['time'] for row in rows[:size]]
            for point, golden in zip(series['points'], expected[:size]):
                if golden is None:
                    assert point['value'] is None
                else:
                    assert point['value'] == pytest.approx(golden, abs=1e-9, rel=0)
