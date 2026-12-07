from contextlib import contextmanager
from copy import deepcopy

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from fixtures import FixtureProvider


@pytest.fixture
def open_profile(tmp_path, monkeypatch):
    monkeypatch.setenv('IMT_OFFLINE', '1')
    token = 'disposable-interval-registration-test-token'

    @contextmanager
    def open_client():
        app = create_app(tmp_path, token, FixtureProvider())
        with TestClient(app, headers={'Authorization': 'Bearer ' + token}) as client:
            yield client
        assert app.state.history.metrics['provider_requests'] == 0

    return open_client


def workspace(client):
    response = client.get('/workspace')
    response.raise_for_status()
    return response.json()


def save(client, data):
    response = client.put('/workspace', json=data)
    response.raise_for_status()
    assert response.json()['saved'] is True


def stored_workspace(client):
    with client.app.state.db.connect() as connection:
        return connection.execute("SELECT value FROM settings WHERE key='workspace'").fetchone()[0]


@pytest.mark.parametrize('layout,users', [(2, [0]), (2, [0, 1]), (1, [7])],
                         ids=['visible', 'multiple', 'hidden'])
def test_reject_deleting_interval_in_use(open_profile, layout, users):
    with open_profile() as client:
        data = workspace(client)
        data.update(layout=layout, custom_intervals=['10m'])
        for index in users:
            data['panes'][index]['timeframe'] = '10m'
        save(client, data)
        before = workspace(client)
        raw = stored_workspace(client)
        response = client.put('/workspace', json={**before, 'custom_intervals': [], 'theme': 'light'})
        assert response.status_code == 422
        detail = response.json()['detail'][0]['msg']
        assert '10m' in detail and 'pane' in detail.lower()
        assert stored_workspace(client) == raw
        assert workspace(client) == before

    with open_profile() as restarted:
        assert stored_workspace(restarted) == raw
        assert workspace(restarted) == before


def test_reject_direct_unregistered_selection_and_favorite(open_profile):
    with open_profile() as client:
        data = workspace(client)
        save(client, data)
        raw = stored_workspace(client)
        unregistered = deepcopy(data)
        unregistered['panes'][3]['timeframe'] = '10m'
        for invalid in [unregistered, {**data, 'favorite_intervals': ['10m']}]:
            assert client.put('/workspace', json=invalid).status_code == 422
            assert stored_workspace(client) == raw


@pytest.mark.parametrize('atomic', [False, True], ids=['separate-saves', 'single-save'])
def test_delete_after_last_dependent_pane_changes(open_profile, atomic):
    with open_profile() as client:
        data = workspace(client)
        data.update(layout=1, custom_intervals=['10m'], favorite_intervals=['10m'])
        for index in (0, 7):
            data['panes'][index]['timeframe'] = '10m'
        save(client, data)
        data['favorite_intervals'] = []
        save(client, data)
        restored = workspace(client)
        assert restored['favorite_intervals'] == []
        assert all(restored['panes'][i]['timeframe'] == '10m' for i in (0, 7))

        data['panes'][0]['timeframe'] = '1d'
        if not atomic:
            save(client, data)
            assert client.put('/workspace', json={**data, 'custom_intervals': []}).status_code == 422
        data['panes'][7]['timeframe'] = '1h'
        if not atomic:
            save(client, data)
        data['custom_intervals'] = []
        save(client, data)
    with open_profile() as restarted:
        restored = workspace(restarted)
        assert restored['custom_intervals'] == []
        assert [restored['panes'][i]['timeframe'] for i in (0, 7)] == ['1d', '1h']


@pytest.mark.parametrize('repair', ['register', 'switch'])
def test_read_and_explicitly_repair_old_orphan(open_profile, repair):
    with open_profile() as client:
        original = workspace(client)
        original['panes'][7]['timeframe'] = '10m'
        client.app.state.db.put('workspace', original)
        raw = stored_workspace(client)
    with open_profile() as restarted:
        data = workspace(restarted)
        assert data == original and stored_workspace(restarted) == raw
        assert restarted.put('/workspace', json=data).status_code == 422
        assert stored_workspace(restarted) == raw
        if repair == 'register':
            data['custom_intervals'] = ['10m']
        else:
            data['panes'][7]['timeframe'] = '1d'
        save(restarted, data)
    with open_profile() as reopened:
        assert workspace(reopened) == data


def test_legacy_workspace_accepts_all_ten_original_intervals(open_profile):
    with open_profile() as client:
        data = workspace(client)
        del data['custom_intervals'], data['favorite_intervals']
        for frame in ('1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1M', '1Y'):
            data['panes'][7]['timeframe'] = frame
            save(client, data)
            restored = workspace(client)
            assert restored['panes'][7]['timeframe'] == frame
            assert restored['custom_intervals'] == []
