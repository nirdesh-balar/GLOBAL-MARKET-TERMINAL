"""Deterministic fictional NSE identities, only for isolated acceptance profiles."""
from app.instruments import install_files
from synthetic_directory import fixture_csv


def install(db):
    data = 'SYMBOL,NAME OF COMPANY,SERIES,ISIN NUMBER\n' + ''.join(
        f'LAB{i:04},Example {i},EQ,INLAB{i:07}\n' for i in range(1001))
    sme = ''.join(f'TESTSME{i:03},Private Test {i},SM,INDSM{i:07}\n' for i in range(100))
    def with_rows(board, extra):
        original = fixture_csv(board).decode().strip().splitlines()
        return ('\n'.join(original) + '\n' + extra).encode()
    install_files(db, {'MAINBOARD': with_rows('MAINBOARD', data.split('\n', 1)[1]),
                       'SME': with_rows('SME', sme)})
    db.put('catalogue', {**db.get('catalogue'), 'source': 'Fictional test directory'})
