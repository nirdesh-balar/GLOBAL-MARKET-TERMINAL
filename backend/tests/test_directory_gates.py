"""Test-only directory isolation and fail-closed validation."""
import csv
import io

import pytest

from app.database import Database
from app.instruments import install_files, parse_directory
from directory_reference import FIELDS, validate_board
from synthetic_directory import SYMBOLS, fixture_csv, fixture_records


@pytest.mark.parametrize('board', SYMBOLS)
def test_synthetic_catalogue_and_last_duplicate(board):
    data = fixture_csv(board)
    rows = parse_directory(data, board)
    actual = {r['symbol']: {f: r[f] for f in FIELDS} for r in rows}
    assert actual == fixture_records(board)
    assert len(data.splitlines()) == len(rows) + 2
    with pytest.raises(ValueError, match='Synthetic test directory'):
        validate_board(io.StringIO(data.decode()), board)


def test_synthetic_snapshot_rejected_by_production_import(tmp_path):
    db = Database(tmp_path / 'test.sqlite3')
    with pytest.raises(ValueError, match='Incomplete NSE files'):
        install_files(db, {board: fixture_csv(board) for board in SYMBOLS})
    assert db.count() == 0


HEADER = 'SYMBOL,COMPANY NAME,SERIES,ISIN\n'


@pytest.mark.parametrize(('content', 'error'), [
    ('<html><body>unavailable</body></html>', 'Missing required columns'),
    ('SYMBOL,COMPANY NAME,SERIES\n', 'ISINNUMBER'),
    (HEADER + 'BAD!,Name,EQ,INTST0000000\n', 'Invalid symbol'),
    (HEADER + 'EXAMPLE,,EQ,INTST0000000\n', 'Missing company'),
    (HEADER + 'EXAMPLE,Name,XXXX,INTST0000000\n', 'Invalid series'),
    (HEADER + 'EXAMPLE,Name,EQ,invalid\n', 'Invalid ISIN'),
    (HEADER + 'EXAMPLE,"unterminated', 'unexpected end of data'),
])
def test_official_oracle_rejects_invalid_csv(content, error):
    with pytest.raises((ValueError, csv.Error), match=error):
        validate_board(io.StringIO(content), 'SME')


@pytest.mark.parametrize(('board', 'minimum'), [('MAINBOARD', 1000), ('SME', 100)])
def test_official_coverage_counts_unique_valid_records(board, minimum):
    data = HEADER + 'EXAMPLE,Test,EQ,INTST0000000\n' * minimum
    with pytest.raises(ValueError, match=f'1 unique records, minimum {minimum}'):
        validate_board(io.StringIO(data), board)


def test_offline_bootstrap_without_resource_files(tmp_path, monkeypatch):
    from app import main
    from directory_reference import installed_reference
    from synthetic_directory import configure_test_bootstrap

    monkeypatch.setenv('IMT_OFFLINE', '1')
    monkeypatch.setenv('GMT_SYNTHETIC_DIRECTORY', '1')
    monkeypatch.delenv('GMT_OFFICIAL_TEST_DIRECTORY', raising=False)
    configure_test_bootstrap(monkeypatch)
    db = Database(tmp_path / 'profile.sqlite3')
    main.bootstrap(db, tmp_path / 'absent-resources')
    assert installed_reference(db) == {**fixture_records('MAINBOARD'), **fixture_records('SME')}
    assert db.get('catalogue')['source'] == 'GMT synthetic test directory'
    assert db.get('catalogue')['urls'] == {}
    for query in ['RKFAL', 'Synthetic RKFAL', fixture_records('SME')['RKFAL-SM']['isin']]:
        assert db.search(query)[0]['symbol'] == 'RKFAL-SM'
