"""Owner-supplied reference files only. No network, market snapshots or price calls."""
from copy import deepcopy
import csv
import hashlib
import io
import json
import re
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from typing import Literal

from .instruments import SOURCES
from .markets import MARKETS, canonical, entry
from .models import SymbolEntry, Workspace
from .watchlists import load, normalize_for_write

NAMES = {f'nifty-{name.lower().replace(" ", "-")}': 'Nifty ' + name for name in (
    '50', '500', 'Auto', 'IT', 'Bank', 'Metal', 'Infrastructure', 'FMCG',
    'Pharma', 'Next 50', 'Private Bank', 'Midcap 50', 'Realty', 'Healthcare', 'Media')}
FIXED = {'nifty-50': 50, 'nifty-500': 500, 'nifty-next-50': 50, 'nifty-midcap-50': 50}
IST = timezone(timedelta(hours=5, minutes=30))
CACHE = 'nifty.membership.v1'
BACKUP = 'nifty.migration.v1'


def defaults():
    return [dict(id=k, name=v, items=[], market=None) for k, v in NAMES.items()]


def require(ok, message, status=422):
    if not ok:
        raise HTTPException(status, message)


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def read(c, key):
    row = c.execute('SELECT value FROM settings WHERE key=?', (key,)).fetchone()
    return json.loads(row[0]) if row else {}


def write(c, key, value):
    c.execute('INSERT OR REPLACE INTO settings VALUES(?,?)', (key, json.dumps(value)))


class Operation(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    action: Literal['import', 'auto', 'refresh', 'background', 'restore', 'preview', 'migrate', 'rollback']
    revision: int = Field(ge=0)
    id: str = Field(default='', max_length=80)
    content: str = Field(default='', max_length=1_000_000)
    count: int = Field(default=0, ge=0, le=1000)
    confirm_reduction: bool = False
    source: str = Field(default='', max_length=120)
    effective: str = Field(default='', max_length=10)
    confirm: bool = False
    enabled: bool | None = None
    fingerprint: str = Field(default='', max_length=64)


def parse(op):
    require(op.confirm and op.count > 0 and op.count == FIXED.get(op.id, op.count),
            'Confirm the licensed source and independently published full count.')
    require(re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}', op.effective), 'Use the effective date YYYY-MM-DD.')
    try:
        date.fromisoformat(op.effective)
    except ValueError:
        raise HTTPException(422, 'Invalid effective date.')
    require(re.fullmatch(r'[\w .()&+-]{2,120}', op.source.strip()), 'Provide a source label without paths or links.')
    require(len(op.content.encode()) <= 1_000_000 and '\0' not in op.content, 'Invalid or oversized file.')
    try:
        reader = csv.reader(io.StringIO(op.content.lstrip('\ufeff')), strict=True)
        headers = [v.strip().lower().replace('_', ' ') for v in next(reader)]
        headers = ['isin' if h in ('isin code', 'isin number') else h for h in headers]
        require(len(set(headers)) == len(headers) <= 20 and {'symbol','series','isin'} <= set(headers),
                'Require unique Symbol, Series and ISIN Code columns.')
        rows = {}
        symbols = set()
        for values in reader:
            require(len(values) == len(headers) and len(rows) < op.count, 'Malformed or extra constituent row.')
            row = dict(zip(headers, (v.strip().upper() for v in values)))
            isin, symbol = row['isin'], row['symbol']
            require(re.fullmatch('IN[A-Z0-9]{10}', isin) and re.fullmatch('[A-Z0-9&_.-]{1,50}', symbol)
                    and row['series'] == 'EQ' and row.get('exchange','NSE') == 'NSE'
                    and row.get('index',NAMES[op.id].upper()) == NAMES[op.id].upper()
                    and isin not in rows and symbol not in symbols, 'Invalid, duplicate or conflicting constituent.')
            if 'yahoo symbol' in headers:
                require(row['yahoo symbol'] == symbol + '.NS', 'Inconsistent Yahoo ticker.')
            symbols.add(symbol)
            rows[isin] = symbol
        require(len(rows) == op.count, 'Incomplete membership. The published count must match the entire file.')
    except (csv.Error, StopIteration):
        raise HTTPException(422, 'Malformed constituent CSV.')
    return dict(source=op.source.strip(), effective=op.effective, symbols=rows,
                hash=hashlib.sha256(op.content.encode()).hexdigest(), count=op.count)


def directory(c):
    meta = read(c,'catalogue')
    require(meta.get('urls') == SOURCES and meta.get('mainboard',0) >= 1000
            and meta.get('sme',0) >= 100 and meta.get('count') == c.execute(
                'SELECT COUNT(*) FROM securities').fetchone()[0],
            'Load the complete official NSE directory in Settings first.')
    result = {}
    for row in c.execute("SELECT * FROM securities WHERE board='MAINBOARD' AND series='EQ'"):
        result.setdefault(row['isin'], []).append(dict(row))
    return result


def resolve(batch, lookup, registry, *, importing=False):
    result = {}
    require(len(batch['symbols']) == batch['count'] > 0, 'Invalid cached membership.')
    for isin, symbol in batch['symbols'].items():
        matches = lookup.get(isin, [])
        require(len(matches) == 1, 'Missing or ambiguous NSE ISIN. Refresh the official directory first.')
        raw = matches[0]
        require(not importing or raw['base_symbol'] == symbol, 'Symbol and NSE ISIN do not match.')
        security = registry.equity(raw)
        ticker = raw['base_symbol'] + '.NS'
        require(raw['yahoo_symbol'] == ticker and security['provider'] == 'yahoo'
                and security['exchange'] == 'NSE' and security['kind'] == 'equity'
                and security['canonical_id'] == canonical(ticker,'NSE','equity'),
                'Unverified Yahoo/NSE instrument mapping.')
        result[isin] = SymbolEntry.model_validate(entry(security)).model_dump()
    require(len({r['canonical_id'] for r in result.values()}) == len(result), 'Duplicate NSE identity.')
    return result


def apply_one(row, meta, lookup, registry, today, stamp):
    pending = meta.get('pending')
    if pending and pending['effective'] <= today:
        meta['current'] = meta.pop('pending')
    current = meta.get('current')
    if not current:
        return
    require(current['effective'] <= today, 'Membership is not effective yet.')
    mapped = resolve(current, lookup, registry)
    previous = {r['instrument_id']: r for r in row['items']}
    incoming = {r['instrument_id']: r for r in mapped.values()}
    added = [r['symbol'] for k,r in incoming.items() if k not in previous]
    removed = [r['symbol'] for k,r in previous.items() if k not in incoming]
    renamed = [dict(before=previous[k]['symbol'], after=r['symbol'], name=r['name'])
               for k,r in incoming.items() if k in previous and
               (previous[k]['symbol'],previous[k]['name']) != (r['symbol'],r['name'])]
    if added or removed or renamed or 'changes' not in meta:
        meta['changes'] = dict(added=added, removed=removed, renamed=renamed)
    meta['updated'] = stamp
    row['items'] = list(mapped.values())


def describe(cache):
    return [dict(id=k, name=name, fixed=FIXED.get(k), auto=cache.get(k,{}).get('auto',True),
                 updated=cache.get(k,{}).get('updated'), changes=cache.get(k,{}).get('changes'),
                 **{state:{a:b for a,b in cache.get(k,{}).get(state,{}).items() if a!='symbols'}
                    for state in ('current','pending')}) for k,name in NAMES.items()]


def replacement_ids(w):
    # Only the confirmed legacy migration includes these five manually named
    # lists. A fresh profile may use those same names for unrelated custom lists.
    legacy = {r['id'] for r in w['watchlists']} & dict(MARKETS).keys()
    if legacy and not any(r['id'] in NAMES for r in w['watchlists']):
        legacy.update(r['id'] for r in w['watchlists'] if re.fullmatch(r'Nifty [1-5]', r['name']))
    return legacy


def catalog_preview(w, cache):
    removing = replacement_ids(w)
    legacy = [r for r in w['watchlists'] if r['id'] in removing]
    stable = {k:{field:meta.get(field) for field in ('current','pending','auto')} for k,meta in cache.items()}
    return dict(replace=[dict(name=r['name'],count=len(r['items'])) for r in legacy],
                retain=sum(r['id'] not in removing and r['id'] not in NAMES for r in w['watchlists']),
                fingerprint=digest([w['watchlists'],w['hidden_symbols'],w['sidebar']['groups'],stable]))


def replace_lists(w, replacements, removing):
    custom = [r for r in w['watchlists'] if r['id'] not in removing]
    require(len(custom)+len(replacements)<=40, 'Not enough space. Custom watchlists will not be removed.')
    require(not {r['name'].casefold() for r in custom} & {r['name'].casefold() for r in replacements},
            'Resolve conflicting custom list names first.')
    w['watchlists'] = replacements + custom
    for key in removing:
        w['hidden_symbols'].pop(key,None)
        w['sidebar']['groups'].pop(key,None)


def operate(service, op):
    now = datetime.now(IST)
    today, stamp = now.date().isoformat(), now.isoformat(timespec='seconds')
    action, target = op.action, op.id
    if action in ('import','auto','refresh'):
        require(target in NAMES, 'Select an index.')
    batch = parse(op) if action=='import' else None
    with service.db.connect() as c:
        c.execute('BEGIN IMMEDIATE')
        raw = load(c)
        require(op.revision == raw.get('watchlist_revision',0), 'Watchlists changed. Review again.',409)
        w = normalize_for_write(deepcopy(raw),service.restore)
        cache = read(c,CACHE)
        backup = read(c,BACKUP)
        preview = catalog_preview(w,cache)
        if action=='preview':
            # A legacy profile may have staged future publications before migration.
            for meta in cache.values():
                if meta.get('pending', {}).get('effective', '9999-12-31') <= today and preview['replace']:
                    meta['current'] = meta.pop('pending')
            return dict(indices=describe(cache), migration=preview, backup=backup.get('state'))
        by_id = {r['id']:r for r in w['watchlists']}
        ids = set(by_id) & NAMES.keys()
        lookup = None
        if action=='import':
            lookup = directory(c)
            resolve(batch,lookup,service.registry,importing=True)
            meta = cache.setdefault(target,{})
            pending = meta.get('pending')
            if pending and pending['effective'] <= today:
                meta['current'] = meta.pop('pending')
            previous = meta.get('current')
            if previous:
                require(batch['count'] >= previous['count'] or op.confirm_reduction,
                        'Verify the reduced published count separately before replacing this list.')
                require(batch['effective']>=previous['effective'],'Older membership cannot replace the cache.')
                require(batch['effective']!=previous['effective'] or batch['symbols']==previous['symbols'],
                        'Conflicting membership for the same effective date.')
            if batch['effective'] > today:
                scheduled = meta.get('pending')
                require(not scheduled or batch==scheduled, 'A different future file is already scheduled.')
                meta['pending']=batch
            else:
                meta['current']=batch
        elif action=='auto':
            require(target in ids and op.enabled is not None,'Select an existing default list.')
            cache.setdefault(target,{})['auto']=op.enabled
        elif action=='refresh':
            require(target in ids and any(cache.get(target,{}).get(x) for x in ('current','pending')), 'Import an authorized full CSV first.')
        elif action in ('restore','migrate'):
            require(op.confirm and preview['fingerprint']==op.fingerprint,'Review the current lists before confirming.',409)
            if action=='migrate':
                require(not backup and preview['replace'] and not ids,'Migration already completed or not applicable.',409)
                original = json.dumps(raw or w,sort_keys=True)
                # Keep the immutable export opaque to unrelated instrument-ID migrations.
                keys = ('watchlists','watchlist','active_watchlist','sidebar','hidden_symbols')
                removing = replacement_ids(w)
                export = json.dumps({**{k:w[k] for k in keys}, 'replaced_ids':sorted(removing)}, sort_keys=True)
                backup = dict(state='available',workspace=original,export=export,hash=digest([original,export]))
                write(c,BACKUP,backup)
                require(read(c,BACKUP)==backup,'Could not verify backup.',500)
                replace_lists(w,defaults(),removing)
                w['watchlist']=[]
                w['active_watchlist']='nifty-50'
            else:
                require(not preview['replace'],'Review and migrate the old default lists first.')
                restored = [by_id.get(r['id'],r) for r in defaults()]
                require(len(w['watchlists'])-len(ids)+len(restored)<=40,'Too many lists to restore defaults.')
                other=[r for r in w['watchlists'] if r['id'] not in NAMES]
                require(len({r['name'].casefold() for r in restored+other})==len(restored+other),'Resolve conflicting list names first.')
                w['watchlists']=restored+other
                if not w['active_watchlist']:w['active_watchlist']='nifty-50'
        elif action=='rollback':
            require(op.confirm and preview['fingerprint']==op.fingerprint and backup.get('state')=='available',
                    'Review the current lists and select a valid backup.',409)
            require(digest([backup['workspace'],backup['export']])==backup['hash'],'Backup integrity check failed.')
            saved = json.loads(backup['export'])
            # Older verified exports replaced only system defaults.
            removed = set(saved.get('replaced_ids', dict(MARKETS)))
            old = [r for r in saved['watchlists'] if r['id'] in removed]
            require(not removed.intersection(by_id.keys() - ids), 'Resolve conflicting list identities first.')
            replace_lists(w,old,set(NAMES))
            order = {row['id']: i for i, row in enumerate(saved['watchlists'])}
            w['watchlists'].sort(key=lambda row: order.get(row['id'], len(order)))
            for r in old:
                k=r['id']
                if k in saved['hidden_symbols']:w['hidden_symbols'][k]=saved['hidden_symbols'][k]
                if k in saved['sidebar']['groups']:w['sidebar']['groups'][k]=saved['sidebar']['groups'][k]
            w['watchlist']=saved['watchlist']
            w['active_watchlist']=saved['active_watchlist'] if saved['active_watchlist'].startswith('color:') or saved['active_watchlist'] in {r['id'] for r in w['watchlists']} else old[0]['id']
            backup['state']='restored'
            write(c,BACKUP,backup)
        for row in w['watchlists']:
            k=row['id']
            if k not in NAMES:continue
            meta=cache.get(k,{})
            if action=='background':
                if not meta.get('auto',True):continue
            elif action=='migrate' or (action=='restore' and k not in ids):pass
            elif action not in ('import','refresh') or k!=target:continue
            if lookup is None and ('current' in meta or 'pending' in meta):
                lookup = directory(c)
            apply_one(row,meta,lookup,service.registry,today,stamp)
            if action=='migrate':
                require(row['items'],'All replacement lists need complete, effective data.')
        new = Workspace.model_validate(w).model_dump()
        prior = raw if raw.get('watchlist_defaults_initialized') else service.restore(load(c))
        changed = new['watchlists']!=prior['watchlists'] or action in ('migrate','restore','rollback','auto','import')
        if changed:
            new['watchlist_revision']=op.revision+1
            # Keep unrelated stored fields opaque, including future workspace settings.
            value = dict(raw) if raw.get('watchlist_defaults_initialized') else dict(new)
            for k in ('watchlists','watchlist','active_watchlist','hidden_symbols','watchlist_revision','watchlist_defaults_initialized'):
                value[k]=new[k]
            value['sidebar']={**value.get('sidebar',{}),'groups':new['sidebar']['groups']}
            write(c,'workspace',value)
            c.execute('INSERT OR REPLACE INTO watchlists VALUES(?,?)',('Favourites',json.dumps(new['watchlist'])))
        if cache:
            write(c,CACHE,cache)
        return dict(watchlist=new['watchlist'],watchlists=new['watchlists'], active_watchlist=new['active_watchlist'],
                    watchlist_revision=new['watchlist_revision'],groups=new['sidebar']['groups'],
                    hidden_symbols=new['hidden_symbols'],summary=dict(action=action),
                    indices=describe(cache),backup=backup.get('state'),migration=catalog_preview(new,cache))


def routes(service):
    router=APIRouter()

    @router.post('/api/watchlists/nifty')
    def update(op: Operation):
        return operate(service,op)
    return router
