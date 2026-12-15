"""Bounded local run summaries. Never store candles, measurements or provider payloads."""
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from .screener_conditions import ScreenConfig

KEY = 'screener_history'
LIMIT = 20


class Outcome(BaseModel):
    model_config = ConfigDict(extra='forbid')
    canonical_id: str = Field(min_length=1, max_length=180)
    symbol: str = Field(min_length=1, max_length=180)
    status: Literal['matched', 'no_match', 'unknown', 'failed', 'missing', 'cancelled']


class Run(BaseModel):
    model_config = ConfigDict(extra='forbid')
    id: str = Field(pattern=r'^[0-9a-f]{32}$')
    config: ScreenConfig
    created_at: float
    finished_at: float
    state: Literal['completed', 'cancelled']
    outcomes: list[Outcome] = Field(min_length=1, max_length=100)


class History(BaseModel):
    model_config = ConfigDict(extra='forbid')
    version: Literal[1] = 1
    runs: list[Run] = Field(default_factory=list, max_length=LIMIT)


def read_history(db):
    try:
        return History.model_validate(db.get(KEY, {'version': 1, 'runs': []}))
    except ValueError as exc:
        raise HTTPException(409, 'Unrecognized scan history preserved unchanged.') from exc


def record_run(db, job, rows, state, finished):
    history = read_history(db)
    statuses = {r['canonical_id']: r['status'] for r in job['results']}
    outcomes = [Outcome(canonical_id=row['canonical_id'], symbol=row['symbol'],
                        status=statuses.get(row['canonical_id'], 'cancelled')) for row in rows]
    run = Run(id=job['id'], config=job['config'], created_at=job['created_at'],
              finished_at=finished, state=state, outcomes=outcomes)
    db.put(KEY, History(runs=[run, *history.runs[:LIMIT - 1]]).model_dump())
