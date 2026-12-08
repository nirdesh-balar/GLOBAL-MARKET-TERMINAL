"""Independent channel goldens, source selection and persisted settings."""
import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.indicators import IndicatorCalculator
from app.models import IndicatorConfig

FIXTURES = json.loads((Path(__file__).resolve().parents[2] / 'scripts/fixtures/envelope.json').read_text())


def calculate(rows, **kwargs):
    cfg = dict(id='test', kind='ENVELOPE', **kwargs)
    return IndicatorCalculator.calculate(rows, [cfg])


@pytest.mark.parametrize('case,mode', [(c, m) for c in FIXTURES for m in ([c['mode']] if 'mode' in c else ['sma', 'ema'])])
def test_channel_and_every_replay_prefix(case, mode):
    rows = [dict(time=i+1, open=x, high=x, low=x, close=x, volume=None) for i, x in enumerate(case['close'])]
    for size in range(len(rows)+1):
        result = calculate(rows[:size], length=case['length'], envelope=dict(percentage=case['percent'], basis=mode))
        assert [s['name'] for s in result['series']] == ['Envelope Upper', 'Envelope Basis', 'Envelope Lower']
        for line, key in zip(result['series'], ('upper', 'basis', 'lower')):
            assert line['pane'] == 'main'
            assert [p['time'] for p in line['points']] == [r['time'] for r in rows[:size]]
            for point, expected in zip(line['points'], case[key]):
                if expected is None:
                    assert point['value'] is None
                else:
                    assert point['value'] == pytest.approx(expected, abs=1e-10)


@pytest.mark.parametrize('source,expected', [('open', 4), ('high', 18), ('low', 3), ('close', 12), ('HL2', 10.5), ('HLC3', 11), ('OHLC4', 9.25)])
def test_source(source, expected):
    row = dict(time=1, open=4, high=18, low=3, close=12, volume=None)
    assert calculate([row], length=1, source=source)['series'][1]['points'][0]['value'] == expected


@pytest.mark.parametrize('fields', [dict(length=x) for x in (0, 501, 1.5, True, '10')] +
                         [dict(envelope=dict(percentage=x)) for x in (-1, 101, float('nan'), float('inf'), True, '5')] +
                         [dict(source='volume'), dict(envelope=dict(basis='wma'))])
def test_invalid_inputs(fields):
    with pytest.raises(ValidationError):
        IndicatorConfig(id='test', kind='ENVELOPE', **fields)


def test_defaults_longest_length_and_chronology():
    cfg = IndicatorConfig(id='test', kind='ENVELOPE')
    assert (cfg.length, cfg.source, cfg.envelope.percentage, cfg.envelope.basis) == (20, 'close', 10, 'sma')
    assert IndicatorConfig.model_validate_json(cfg.model_dump_json()) == cfg
    assert 'envelope' not in IndicatorConfig(id='s', kind='SMA').model_dump()
    rows = [dict(time=i, open=100, high=100, low=100, close=100) for i in range(500)]
    points = calculate(rows, length=500)['series'][1]['points']
    assert [p['value'] for p in points] == [None]*499 + [100]
    assert calculate(rows[::-1])['series'] == []


def test_historical_correction_and_append():
    rows = [dict(time=i, close=v) for i, v in enumerate([100, 110, 120, 150, 130])]
    corrected = [*rows[:1], dict(time=1, close=140), *rows[2:]]
    series = calculate(corrected, length=3, envelope={'basis': 'ema', 'percentage': 5})['series']
    assert [p['value'] for p in series[1]['points']] == [None, None, 120, 135, 132.5]
    appended = calculate([*corrected, dict(time=5, close=140)], length=3,
                         envelope={'basis': 'ema', 'percentage': 5})['series']
    assert [s['points'][-1]['value'] for s in appended] == pytest.approx([143.0625, 136.25, 129.4375])
