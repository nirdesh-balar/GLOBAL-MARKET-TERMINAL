"""Metadata for disposable source tests. Never write these rows to backend/resources."""
import os
from pathlib import Path


# The search cap is 200 and the native scanner exercises a second 100-symbol page.
NAMED = 'RELIANCE TCS INFY HDFCBANK ICICIBANK SBIN ITC TMPV 20MICRONS M&M ADANIENT'.split()
SYMBOLS = {'MAINBOARD': NAMED + [f'GMTTEST{i:03}' for i in range(190)],
           'SME': ['RKFAL', 'GMTTESTSME']}


def synthetic_mode():
    return os.environ.get('GMT_SYNTHETIC_DIRECTORY') == '1'


def fixture_records(board):
    result = {}
    for i, symbol in enumerate(SYMBOLS[board]):
        series = 'EQ' if board == 'MAINBOARD' else 'SM'
        isin = ('INTST' if board == 'MAINBOARD' else 'INSME') + f'{i:07}'
        if symbol == 'RELIANCE':  # Existing bhavcopy regression vector.
            isin = 'INE002A01018'
        result[symbol + '-' + series] = dict(base_symbol=symbol, company_name='Synthetic ' + symbol,
            series=series, isin=isin, board=board, yahoo_symbol=symbol+'.NS')
    return result


def fixture_csv(board):
    rows = list(fixture_records(board).values())
    fields = ['SYMBOL,NAME OF COMPANY,SERIES,ISIN NUMBER,GMT SYNTHETIC']
    for row in [dict(rows[0], company_name='Superseded test name'), *rows]:
        fields.append(','.join([row['base_symbol'], row['company_name'], row['series'], row['isin'], 'TEST']))
    return ('\n'.join(fields)+'\n').encode()


def configure_test_bootstrap(monkeypatch=None):
    """Hook only the test launcher/pytest process, retaining the actual parser and DB."""
    import app.main as main
    from app.instruments import parse_directory
    official_root = os.environ.get('GMT_OFFICIAL_TEST_DIRECTORY')
    if not synthetic_mode() and not official_root:
        return
    if os.environ.get('IMT_OFFLINE') != '1' or (synthetic_mode() and official_root):
        raise RuntimeError('Directory test modes require isolated offline profiles and distinct inputs')
    original = main.bootstrap

    def bootstrap(db, resources):
        if not synthetic_mode():
            return original(db, Path(official_root))
        if db.count():
            return
        boards = {b: parse_directory(fixture_csv(b), b) for b in SYMBOLS}
        rows = boards['MAINBOARD'] + boards['SME']
        db.install(rows, dict(source='GMT synthetic test directory', urls={}, count=len(rows),
                              mainboard=len(boards['MAINBOARD']), sme=len(boards['SME']), updated=1))

    if monkeypatch is None:
        main.bootstrap = bootstrap
    else:
        monkeypatch.setattr(main, 'bootstrap', bootstrap)
