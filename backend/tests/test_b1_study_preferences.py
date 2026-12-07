from copy import deepcopy

import pytest
from pydantic import ValidationError

from app.models import IndicatorConfig, Workspace
from app.main import default_workspace


class EmptyDirectory:
    def search(self, *args):
        return []

    def resolve(self, *args):
        return None


@pytest.mark.parametrize('multiplier', [0, -1, 21, float('nan'), float('inf')])
def test_invalid_band_multiplier(multiplier):
    with pytest.raises(ValidationError):
        IndicatorConfig(id='v', kind='VWAP', vwap_bands=[dict(enabled=False, multiplier=multiplier)] * 3)


@pytest.mark.parametrize('unit,low,high', [('s', 1, 3), ('d', 4, 3), ('Y', 1, 2), ('m', 0, 5), ('M', 1, 7)])
def test_invalid_visibility(unit, low, high):
    with pytest.raises(ValidationError):
        IndicatorConfig(id='a', kind='SMA', presentation={'intervals': {unit: dict(enabled=True, min=low, max=high)}})


def test_legacy_and_new_instances_presets_and_defaults_round_trip():
    workspace = default_workspace(EmptyDirectory())
    legacy = dict(id='one', kind='VWAP')
    fields = dict(vwap_bands=[dict(enabled=n == 2, multiplier=n) for n in (1, 2, 3)],
                  presentation=dict(precision=3, scale_label=False, status_inputs=False,
                                    intervals={'m': dict(enabled=True, min=12, max=16)}))
    second = dict(id='two', kind='VWAP', **fields)
    workspace['panes'][0]['indicators'] = [legacy, second]
    workspace['presets'] = [dict(id='p', name='pair', indicators=[legacy, second])]
    workspace['indicator_defaults'] = {'VWAP': fields}
    before = deepcopy(workspace)
    saved = Workspace.model_validate(workspace)
    restored = Workspace.model_validate_json(saved.model_dump_json())
    assert before == workspace
    assert saved == restored
    one, two = restored.panes[0].indicators
    assert one.vwap_bands is None and one.presentation is None
    assert two.vwap_bands[1].enabled and two.presentation.intervals['m'].min == 12
    assert restored.presets[0].indicators == [one, two]
    assert restored.indicator_defaults['VWAP'] == fields
    workspace['indicator_defaults']['VWAP']['id'] = 'two'
    with pytest.raises(ValidationError):
        Workspace.model_validate(workspace)


def test_omitted_preferences_preserve_old_payload_shapes():
    existing = IndicatorConfig(id='legacy', kind='VWAP').model_dump()
    assert 'vwap_bands' not in existing and 'presentation' not in existing
    old = Workspace.model_validate(default_workspace(EmptyDirectory())).model_dump()
    assert 'indicator_defaults' not in old and 'volume_defaults' not in old
