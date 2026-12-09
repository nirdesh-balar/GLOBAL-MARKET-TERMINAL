import math
import pytest
from app.indicators import IndicatorCalculator
from b4_numerical_reference import cases, expected, warning_cases


@pytest.mark.parametrize('case', list(cases()), ids=lambda case: case['name'])
def test_b4_reference(case):
    config = dict(id='study',kind=case['kind'],**case['settings'])
    series, = IndicatorCalculator.calculate(case['rows'],[config])['series']
    for point, want in zip(series['points'], expected(case), strict=True):
        got = point['value']
        if want is None or want==0 or abs(want)<1e-300:
            assert got==want
        else:
            assert got is not None and math.isclose(got,want,rel_tol=1e-13)

@pytest.mark.parametrize('case', list(warning_cases()), ids=lambda c: c['kind']+'-'+c['name'])
def test_b4_warning(case):
    config = dict(id='7ea22b91-2c19-4358-84ab-c4c20d0b2484',kind=case['kind'],**case['settings'])
    result = IndicatorCalculator.calculate(case['rows'],[config],volume_context=case['context'])
    assert result['warnings']==case['warnings']
    points = result['series'][0]['points']
    if case['name'] in ('previous-missing','recovery'):
        assert points[1]['value'] is None
        assert points[4 if case['kind']=='EFI' else 2]['value']==1
