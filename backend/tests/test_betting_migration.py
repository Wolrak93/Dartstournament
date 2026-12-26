"""The unused betting tables of Cycle 1 are replaced at startup."""

from __future__ import annotations

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

import app.database as database
import app.models  # noqa: F401

_LEGACY_TABLES = [
    "CREATE TABLE players (id INTEGER PRIMARY KEY, name VARCHAR(100) NOT NULL)",
    "CREATE TABLE betting_accounts (id INTEGER PRIMARY KEY, name VARCHAR(100))",
    "CREATE TABLE bets (id INTEGER PRIMARY KEY, account_id INTEGER, amount FLOAT)",
]


@pytest.fixture
async def legacy_engine(tmp_path, monkeypatch):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path.as_posix()}/old.db")
    async with engine.begin() as conn:
        for statement in _LEGACY_TABLES:
            await conn.execute(text(statement))
    monkeypatch.setattr(database, "engine", engine)
    yield engine
    await engine.dispose()


async def _columns(engine, table: str) -> set[str]:
    async with engine.connect() as conn:
        result = await conn.execute(text(f"PRAGMA table_info({table})"))
        return {row[1] for row in result.fetchall()}


async def test_empty_legacy_tables_are_replaced(legacy_engine):
    await database.init_db()
    await database.init_db()  # a second start must not change anything

    assert await _columns(legacy_engine, "betting_accounts") == set()
    assert await _columns(legacy_engine, "bets") == {
        "id", "match_id", "player_id", "side", "amount",
    }
    assert "is_spectator" in await _columns(legacy_engine, "players")
    assert "betting_closed" in await _columns(legacy_engine, "matches")
    assert "referee_id" in await _columns(legacy_engine, "matches")
    assert "is_opened" in await _columns(legacy_engine, "matches")


async def test_rumble_table_gets_the_new_column(legacy_engine):
    async with legacy_engine.begin() as conn:
        await conn.execute(
            text(
                "CREATE TABLE rumbles (id INTEGER PRIMARY KEY, "
                "tournament_id INTEGER NOT NULL, is_started BOOLEAN NOT NULL, "
                "referee_id INTEGER)"
            )
        )
        await conn.execute(text("INSERT INTO rumbles VALUES (1, 1, 0, NULL)"))
    await database.init_db()
    await database.init_db()
    async with legacy_engine.connect() as conn:
        rows = await conn.execute(text("SELECT is_opened FROM rumbles"))
        assert rows.scalar_one() == 0


async def test_legacy_rows_are_never_dropped(legacy_engine):
    async with legacy_engine.begin() as conn:
        await conn.execute(text("INSERT INTO betting_accounts (name) VALUES ('Lars')"))

    with pytest.raises(RuntimeError, match="betting_accounts"):
        await database.init_db()
    assert "name" in await _columns(legacy_engine, "betting_accounts")
    assert "account_id" in await _columns(legacy_engine, "bets")
