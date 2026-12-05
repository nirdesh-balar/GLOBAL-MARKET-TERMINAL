"""Independent test oracle for the actual ignored official CSV inputs, not app parsing."""
import csv
from pathlib import Path
import re
import os

RESOURCES = Path(os.environ.get('GMT_OFFICIAL_TEST_DIRECTORY', Path(__file__).parents[1] / 'resources'))
FIELDS = ('base_symbol', 'company_name', 'series', 'isin', 'board', 'yahoo_symbol')


def validate_board(handle, board):
    rows = csv.reader(handle, strict=True)
    headers = [''.join(c for c in h.upper() if c.isalnum()) for h in next(rows, [])]
    aliases = [('SYMBOL',), ('NAMEOFCOMPANY', 'COMPANYNAME'), ('SERIES',), ('ISINNUMBER', 'ISIN')]
    if 'GMTSYNTHETIC' in headers:
        raise ValueError('Synthetic test directory is not an official snapshot')
    missing = [keys[0] for keys in aliases if not any(k in headers for k in keys)]
    if missing:
        raise ValueError('Missing required columns: ' + ', '.join(missing))
    positions = [next(headers.index(k) for k in keys if k in headers) for keys in aliases]
    accepted = {}
    for row in rows:
        values = [row[i].strip() if i < len(row) else '' for i in positions]
        symbol, company, series, isin = values
        symbol, series, isin = symbol.upper(), series.upper(), isin.upper()
        if not symbol and not company:
            continue
        for field, value, pattern in [('symbol', symbol, r'[A-Z0-9&_.-]{1,50}'),
                                      ('series', series, r'[A-Z0-9]{1,3}'),
                                      ('ISIN', isin, r'IN[A-Z0-9]{10}')]:
            if not re.fullmatch(pattern, value):
                raise ValueError(f'Invalid {field} at CSV line {rows.line_num}')
        if not company:
            raise ValueError(f'Missing company at CSV line {rows.line_num}')
        # Official duplicate symbol/series rows resolve to the last occurrence.
        accepted[symbol + '-' + series] = dict(zip(FIELDS, (symbol, company, series, isin, board, symbol + '.NS')))
    minimum = {'MAINBOARD': 1000, 'SME': 100}[board]
    if len(accepted) < minimum:
        raise ValueError(f'Incomplete {board} directory: {len(accepted)} unique records, minimum {minimum}')
    return accepted


def official_reference():
    boards = {}
    for board, filename in [('MAINBOARD', 'EQUITY_L.csv'), ('SME', 'SME_EQUITY_L.csv')]:
        with (RESOURCES / filename).open(encoding='utf-8-sig', newline='') as handle:
            boards[board] = validate_board(handle, board)
    return boards


def expected_directory():
    from synthetic_directory import synthetic_mode, fixture_records, SYMBOLS
    return {b: fixture_records(b) for b in SYMBOLS} if synthetic_mode() else official_reference()


def installed_reference(db):
    with db.connect() as connection:
        return {r['symbol']: {k: r[k] for k in FIELDS} for r in connection.execute('SELECT * FROM securities')}


def universe_reference(rows):
    return {r['base_symbol'] + '-' + r['series']: {k: r[k] for k in FIELDS} for r in rows}


if __name__ == '__main__':
    import io
    import sys
    try:
        with io.TextIOWrapper(sys.stdin.buffer, encoding='utf-8-sig', newline='') as stream:
            print(len(validate_board(stream, sys.argv[1])))
    except (ValueError, csv.Error) as error:
        # Validation messages use fixed schema labels and counts, never input fields.
        print('Invalid CSV encoding' if isinstance(error, UnicodeError) else str(error))
        sys.exit(1)
