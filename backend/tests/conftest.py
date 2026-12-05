import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest


@pytest.fixture(scope='session', autouse=True)
def directory_test_mode():
    from synthetic_directory import configure_test_bootstrap
    with pytest.MonkeyPatch.context() as patch:
        configure_test_bootstrap(patch)
        yield


def pytest_configure(config):
    config.addinivalue_line('markers', 'official_directory: requires complete official NSE inputs (Gate B)')
