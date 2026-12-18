"""Transactional index metadata. No quote or price requests."""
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

from .instruments import SOURCES, REIT_UNITS, reit_conflict, reit_unit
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
    action: Literal['import', 'auto', 'refresh', 'background', 'check', 'restore', 'preview', 'migrate', 'rollback']
    revision: int = Field(ge=0)
    id: str = Field(default='', max_length=80)
    content: str = Field(default='', max_length=1_000_000)
    count: int = Field(default=0, ge=0, le=1000)
    confirm_reduction: bool = False
    source: str = Field(default='', max_length=120)
    effective: str = Field(default='', max_length=10)
    confirm: bool = False
    manual: bool = False
    include_numbered: bool = False
    enabled: bool | None = None
    fingerprint: str = Field(default='', max_length=64)


def ticker_for(isin, symbol, series):
    if series == 'RR' and isin in REIT_UNITS and REIT_UNITS[isin][0] == symbol:
        return symbol + '-RR.NS'
    if series == 'BE' and (isin, symbol) == ('INE089C01029', 'STLTECH'):
        return symbol + '.NS'
    require(series == 'EQ' and isin not in REIT_UNITS and
            all(symbol != name for name, _ in REIT_UNITS.values()), 'Unsupported NSE security or series.')
    return symbol + '.NS'


def parse(op, *, publication=False):
    require(op.confirm and op.count > 0 and (publication or op.count == FIXED.get(op.id, op.count)),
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
        non_eq = {}
        details = {}
        for values in reader:
            require(len(values) == len(headers) and len(rows) < op.count, 'Malformed or extra constituent row.')
            row = dict(zip(headers, (v.strip().upper() for v in values)))
            isin, symbol = row['isin'], row['symbol']
            require(re.fullmatch('IN[A-Z0-9]{10}', isin) and re.fullmatch('[A-Z0-9&_.-]{1,50}', symbol)
                    and row.get('exchange','NSE') == 'NSE'
                    and row.get('index',NAMES[op.id].upper()) == NAMES[op.id].upper()
                    and isin not in rows and symbol not in symbols, 'Invalid, duplicate or conflicting constituent.')
            ticker = ticker_for(isin, symbol, row['series'])
            if row['series'] != 'EQ':
                non_eq[isin] = row['series']
            if 'yahoo symbol' in headers:
                require(row['yahoo symbol'] == ticker, 'Inconsistent Yahoo ticker.')
            if publication:
                company = row.get('company name', row.get('name of company', ''))
                industry = row.get('industry', row.get('sector', ''))
                require(0 < len(company) <= 160 and len(industry) <= 160 and
                        all(ch.isprintable() for ch in company+industry), 'Invalid company metadata.')
                details[isin] = dict(company=company, industry=industry)
            symbols.add(symbol)
            rows[isin] = symbol
        require(len(rows) == op.count, 'Incomplete membership. The published count must match the entire file.')
    except (csv.Error, StopIteration):
        raise HTTPException(422, 'Malformed constituent CSV.')
    return dict(source=op.source.strip(), effective=op.effective, symbols=rows,
                **({'non_eq':non_eq} if non_eq else {}),
                **({'details':details} if publication else {}),
                hash=hashlib.sha256(op.content.encode()).hexdigest(), count=op.count)


def directory(c):
    meta = read(c,'catalogue')
    require(meta.get('urls') == SOURCES and meta.get('mainboard',0) >= 1000
            and meta.get('sme',0) >= 100 and meta.get('count') == c.execute(
                'SELECT COUNT(*) FROM securities').fetchone()[0],
            'Load the complete official NSE directory in Settings first.')
    result = {}
    for row in c.execute("SELECT * FROM securities WHERE board='MAINBOARD' AND series IN ('EQ','BE')"):
        result.setdefault(row['isin'], []).append(dict(row))
    # EQUITY_L excludes REIT units. Never override a conflicting directory row.
    for isin in REIT_UNITS:
        unit = reit_unit(isin)
        if not reit_conflict(c, unit):
            result[isin] = [unit]
    return result


def resolve(batch, lookup, registry, *, importing=False):
    result = {}
    require(len(batch['symbols']) == batch['count'] > 0, 'Invalid cached membership.')
    for isin, symbol in batch['symbols'].items():
        matches = lookup.get(isin, [])
        require(len(matches) == 1, 'Missing or ambiguous NSE ISIN. Refresh the official directory first.')
        raw = matches[0]
        require(not importing or raw['base_symbol'] == symbol, 'Symbol and NSE ISIN do not match.')
        # Old profiles contained only EQ. Never reinterpret an old row as RR/BE.
        series = batch.get('non_eq', {}).get(isin, 'EQ')
        require(raw['series'] == series, 'NSE trading series mismatch. Verify the complete publication.')
        ticker = ticker_for(isin, raw['base_symbol'], series)
        security = registry.equity(raw)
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
    # Do not apply a directory rename ahead of a reviewed effective date.
    mapped = resolve(current, lookup, registry, importing='verified' in current)
    previous = {r['instrument_id']: r for r in row['items']}
    incoming = {r['instrument_id']: r for r in mapped.values()}
    added = [r['symbol'] for k,r in incoming.items() if k not in previous]
    removed = [r['symbol'] for k,r in previous.items() if k not in incoming]
    renamed = [dict(before=previous[k]['symbol'], after=r['symbol'], name=r['name'])
               for k,r in incoming.items() if k in previous and
               (previous[k]['symbol'],previous[k]['name']) != (r['symbol'],r['name'])]
    if added or removed or renamed or 'changes' not in meta:
        meta['changes'] = dict(added=added, removed=removed, renamed=renamed)
    # A refresh can remap symbols without receiving newer constituent data.
    # Keep the applied snapshot distinct from a newer cache on a paused list.
    applied = {key: current[key] for key in (
        'source', 'effective', 'effective_known', 'published', 'hash', 'count', 'verified') if key in current}
    if 'verified' in current:
        applied['reference'] = current['url']
    if meta.get('applied') != applied or added or removed or renamed:
        meta['updated'] = stamp
    meta['applied'] = applied
    row['items'] = list(mapped.values())
    return bool(added or removed or renamed)


def describe(cache):
    return [dict(id=k, name=name, fixed=FIXED.get(k), auto=cache.get(k,{}).get('auto',True),
                 applied=cache.get(k,{}).get('applied'),
                 updated=cache.get(k,{}).get('updated'), changes=cache.get(k,{}).get('changes'),
                 **{state:{a:b for a,b in cache.get(k,{}).get(state,{}).items() if a not in ('symbols','non_eq','details','url')}
                    for state in ('current','pending')}) for k,name in NAMES.items()]


def replacement_ids(w, include_numbered=False):
    # Only the confirmed legacy migration includes these five manually named
    # lists. A fresh profile may use those same names for unrelated custom lists.
    legacy = {r['id'] for r in w['watchlists']} & dict(MARKETS).keys()
    if include_numbered and legacy and not any(r['id'] in NAMES for r in w['watchlists']):
        legacy.update(r['id'] for r in w['watchlists'] if re.fullmatch(r'Nifty [1-5]', r['name']))
    return legacy


def catalog_preview(w, cache, include_numbered=False):
    removing = replacement_ids(w, include_numbered)
    legacy = [r for r in w['watchlists'] if r['id'] in removing]
    stable = {k:{field:meta.get(field) for field in ('current','pending','auto')} for k,meta in cache.items()}
    return dict(replace=[dict(name=r['name'],count=len(r['items'])) for r in legacy],
                numbered=bool(replacement_ids(w, True) - replacement_ids(w)),
                retain=sum(r['id'] not in removing and r['id'] not in NAMES for r in w['watchlists']),
                fingerprint=digest([sorted(removing),w['watchlists'],w['hidden_symbols'],w['sidebar']['groups'],stable]))


def replace_lists(w, replacements, removing):
    custom = [r for r in w['watchlists'] if r['id'] not in removing]
    require(len(custom)+len(replacements)<=40, 'Not enough space. Custom watchlists will not be removed.')
    require(not {r['name'].casefold() for r in custom} & {r['name'].casefold() for r in replacements},
            'Resolve conflicting custom list names first.')
    w['watchlists'] = replacements + custom
    for key in removing:
        w['hidden_symbols'].pop(key,None)
        w['sidebar']['groups'].pop(key,None)


def stage_publication(cache, publication, lookup, registry, today):
    require(set(publication) == set(NAMES), 'Incomplete publication.')
    for k, incoming in publication.items():
        batch = dict(incoming)
        scheduled = batch.pop('scheduled', None)
        resolve(batch, lookup, registry, importing=True)
        meta = cache.setdefault(k, {})
        previous = meta.get('current')
        require(batch['effective'] <= today, 'Publication not yet effective.')
        if previous:
            require(batch['effective'] >= previous['effective'], 'Outdated publication.')
            require(batch['effective'] != previous['effective'] or batch['symbols'] == previous['symbols'],
                    'Conflicting publication for the same date.')
        pending = meta.get('pending')
        if pending and pending['effective'] <= batch['effective']:
            require(pending['effective'] < batch['effective'] or pending['symbols'] == batch['symbols'],
                    'Conflicting scheduled membership.')
            del meta['pending']
        if scheduled:
            # A later reviewed announcement can replace an earlier future plan.
            # A separately staged local change must be reconciled explicitly.
            existing = meta.get('pending')
            require(not existing or existing == scheduled or
                    ('verified' in existing and batch['published'] > existing['published']),
                    'Conflicting pending change.')
            meta['pending'] = scheduled
        elif 'verified' in batch and 'verified' in meta.get('pending', {}):
            require(batch['published'] > meta['pending']['published'], 'Conflicting announcement.')
            del meta['pending']
        meta['current'] = batch


def protect_custom(w, removing):
    # Preserve editable favourites as an ordinary, independent list on upgrade.
    remapped = {}
    aliases = {}
    names = {v.casefold() for v in NAMES.values()}
    occupied = names | {r['name'].strip().casefold() for r in w['watchlists']}
    for row in w['watchlists']:
        key = row['id']
        if key == 'favourites' and row['items']:
            new_id = 'personal-' + digest(row)[:24]
            require(not any(r['id'] == new_id for r in w['watchlists']), 'Conflicting personal list ID.')
            row.update(id=new_id, market=None)
            remapped[new_id] = key
            for data in (w['sidebar']['groups'], w['hidden_symbols']):
                if key in data:
                    data[new_id] = data.pop(key)
        if row['id'] not in removing and row['name'].strip().casefold() in names:
            base = row['name']
            for i in range(1, 42):
                alias = f'{base[:48]} (custom {i})'
                if alias.casefold() not in occupied:
                    aliases[row['id']] = [base, alias]
                    row['name'] = alias
                    occupied.add(alias.casefold())
                    break
    return remapped, aliases


def stage_default_metadata(c, raw, w, removing, *, automatic=False):
    """Stage names and a reversible backup inside the caller's workspace transaction.

    Interactive migration still requires a complete publication. A separate
    review database can initialize this metadata without claiming membership.
    """
    require(not read(c, BACKUP), 'Migration already recorded.', 409)
    require(removing and removing <= {r['id'] for r in w['watchlists']},
            'Review the lists to replace.', 409)
    original = json.dumps(raw or w,sort_keys=True)
    # Keep the immutable export opaque to unrelated instrument-ID migrations.
    keys = ('watchlists','watchlist','active_watchlist','sidebar','hidden_symbols')
    snapshot = deepcopy({k:w[k] for k in keys})
    remapped, aliases = protect_custom(w, removing) if automatic else ({}, {})
    export = json.dumps({**snapshot, 'replaced_ids':sorted(removing), 'version':2,
                         'remapped':remapped, 'aliases':aliases}, sort_keys=True)
    backup = dict(state='available',workspace=original,export=export,hash=digest([original,export]))
    write(c,BACKUP,backup)
    require(read(c,BACKUP)==backup,'Could not verify backup.',500)
    replace_lists(w,defaults(),removing)
    w['watchlist']=[]
    w['active_watchlist']='nifty-50'
    return backup


def operate(service, op, *, publication=None, offline=False):
    from . import nifty_private
    from .nifty_delivery import SYNC
    now = datetime.now(IST)
    today, stamp = now.date().isoformat(), now.isoformat(timespec='seconds')
    action, target = op.action, op.id
    if action in ('import','auto','refresh'):
        require(target in NAMES, 'Select an index.')
    batch = parse(op) if action=='import' else None
    local = nifty_private.receive(service.db, today) if action == 'background' and publication is None else None
    with service.db.connect() as c:
        c.execute('BEGIN IMMEDIATE')
        raw = load(c)
        require(op.revision == raw.get('watchlist_revision',0), 'Watchlists changed. Review again.',409)
        w = normalize_for_write(deepcopy(raw),service.restore)
        cache = read(c,CACHE)
        backup = read(c,BACKUP)
        preview = catalog_preview(w,cache,op.include_numbered and not publication)
        if action=='preview':
            # A legacy profile may have staged future publications before migration.
            for meta in cache.values():
                if meta.get('pending', {}).get('effective', '9999-12-31') <= today and preview['replace']:
                    meta['current'] = meta.pop('pending')
            return dict(indices=describe(cache), migration=preview, backup=backup.get('state'))
        by_id = {r['id']:r for r in w['watchlists']}
        ids = set(by_id) & NAMES.keys()
        lookup = None
        automatic = False
        if local and ids and backup.get('state') != 'restored':
            nifty_private.stage(c, cache, local, service.registry, today)
        if publication is not None:
            if backup.get('state') == 'restored':
                return dict(indices=describe(cache), migration=preview, backup='restored',
                            watchlist_revision=op.revision)
            state = read(c, SYNC)
            batch = publication['nifty-50']
            require(batch['published'] >= state.get('date',''), 'Older publication rejected.')
            # A pinned offline bundle must never replace a later online snapshot.
            if offline and batch['published'] == state.get('date') and state.get('last'):
                return None
            # A duplicate resource may now contain a due reconstitution. Only
            # skip it if the effective snapshots have already been committed.
            if offline and state.get('checksum') == batch['publication'] and all(
                    cache.get(k, {}).get('current', {}).get('effective') == b['effective']
                    for k, b in publication.items()) and all(
                    by_id[k]['items'] or not cache[k].get('auto', True) for k in ids):
                return None
            lookup = directory(c)
            stage_publication(cache, publication, lookup, service.registry, today)
            if preview['replace'] and 'verified' not in batch:
                action = 'migrate'
                automatic = True
            elif not ids and not raw:
                raise HTTPException(422, 'No default watchlists available.')
            write(c, SYNC, dict(version=1, date=batch['published'], checksum=batch['publication'],
                                last=state.get('last') if offline else stamp,
                                checked=state.get('checked',0) if offline else now.timestamp()))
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
            require(target in ids and any(cache.get(target,{}).get(x) for x in ('current','pending')), 'No verified membership is available yet.')
        elif action in ('restore','migrate'):
            require(automatic or op.confirm and preview['fingerprint']==op.fingerprint,'Review the current lists before confirming.',409)
            if action=='migrate':
                require(not backup and preview['replace'] and not ids,'Migration already completed or not applicable.',409)
                removing = replacement_ids(w, op.include_numbered and not automatic)
                backup = stage_default_metadata(c, raw, w, removing, automatic=automatic)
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
            for row in w['watchlists']:
                alias = saved.get('aliases',{}).get(row['id'])
                if alias and row['name'] == alias[1] and not any(
                        r['name'].casefold() == alias[0].casefold() for r in w['watchlists']
                        if r['id'] not in NAMES):
                    row['name'] = alias[0]
            # Fold an untouched migrated favourites copy back into the original.
            # Preserve later user edits by keeping a changed copy independently.
            discard = set(NAMES)
            for new_id, original_id in saved.get('remapped',{}).items():
                original_row = next(r for r in old if r['id']==original_id)
                copy = by_id.get(new_id)
                if copy and copy['items']==original_row['items'] and copy['name']==original_row['name'] and (
                    w['hidden_symbols'].get(new_id)==saved['hidden_symbols'].get(original_id)
                    and w['sidebar']['groups'].get(new_id)==saved['sidebar']['groups'].get(original_id)):
                    discard.add(new_id)
                elif copy and copy['name']==original_row['name']:
                    copy['name'] = copy['name'][:51] + ' (retained)'
            replace_lists(w,old,discard)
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
            if apply_one(row,meta,lookup,service.registry,today,stamp):
                nifty_private.journal(c, k, meta, stamp)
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
        return dict(_replaced=automatic,watchlist=new['watchlist'],watchlists=new['watchlists'], active_watchlist=new['active_watchlist'],
                    watchlist_revision=new['watchlist_revision'],groups=new['sidebar']['groups'],
                    hidden_symbols=new['hidden_symbols'],summary=dict(action=action),
                    indices=describe(cache),backup=backup.get('state'),migration=catalog_preview(new,cache))


def routes(service):
    router=APIRouter()

    @router.post('/api/watchlists/nifty')
    async def update(op: Operation):
        import asyncio
        # Serialize both halves of delivery, including publication consumption.
        # A second check shares the pending result. Ordinary workspace edits
        # remain independent and are protected by the SQLite revision guard.
        if op.action in ('check', 'background'):
            async with service.delivery.sync_lock:
                if op.action == 'check':
                    return await service.delivery.fetch(op.manual)
                return await asyncio.to_thread(commit, op)
        return await asyncio.to_thread(commit, op)

    def commit(op):
        delivery = service.delivery
        bundle = delivery.pending_bundle if op.action == 'background' else None
        pending = delivery.pending if op.action == 'background' else None
        try:
            if bundle is not None:
                grant = delivery.grant
                require(grant and grant.valid() and grant.bundle_sha256 == bundle['nifty-50']['publication'],
                        'Maintained membership approval unavailable.')
            elif pending is not None:
                require(delivery.enabled(), 'Constituent authorization unavailable.')
            result = operate(service, op, publication=bundle or pending, offline=bundle is not None)
        except HTTPException as exc:
            if bundle is not None and exc.status_code != 409:
                delivery.bundle_error = True
            if pending is not None and pending is delivery.pending and exc.status_code != 409:
                delivery.failed = True
                delivery.pending = None
            raise
        if bundle is not None:
            delivery.pending_bundle = None
            delivery.bundle_error = False
        elif pending is not None and pending is delivery.pending:
            delivery.pending = None
        replaced = result.pop('_replaced', False)
        return dict(result, delivery=delivery.status(), replaced=replaced)
    return router
