"""Shared test utilities for the DartsTournament backend test suite.

The plain helper functions can be imported by the test modules:

    from conftest import _miss, make_visit

Some test modules have a ``client`` fixture of their own, which takes precedence.
"""

from __future__ import annotations

import asyncio
from collections.abc import Iterator

import pytest
from anyio.from_thread import start_blocking_portal
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

import app.models  # noqa: F401
import app.services.referee as referee_service
from app.database import Base, get_db
from app.main import app
from app.routers.admin import require_admin
from app.services.match import Dart, DartBand
from app.websocket import manager


@pytest.fixture(autouse=True)
def unlocked_start_page() -> Iterator[None]:
    """No test needs the admin PIN, except those in test_admin.py."""
    app.dependency_overrides[require_admin] = lambda: None
    yield
    app.dependency_overrides.pop(require_admin, None)


def _miss() -> Dart:
    """Return a dart that missed the board entirely."""
    return Dart(score=0, band=DartBand.MISS, number=0)


def make_visit(d1: Dart, d2: Dart, d3: Dart) -> list[Dart]:
    """Build a three-dart list for use with process_visit / detect_events."""
    return [d1, d2, d3]


def _client(monkeypatch, url: str, **engine_options) -> Iterator[TestClient]:
    # A lock that has been waited for belongs to the event loop of that test.
    monkeypatch.setattr(referee_service, "match_lock", asyncio.Lock())
    loop = asyncio.new_event_loop()
    engine = create_async_engine(url, **engine_options)
    session_factory = async_sessionmaker(
        engine, class_=AsyncSession, expire_on_commit=False
    )

    async def create_tables():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

    async def override_get_db():
        async with session_factory() as session:
            yield session

    loop.run_until_complete(create_tables())
    app.dependency_overrides[get_db] = override_get_db
    yield TestClient(app)
    app.dependency_overrides.clear()
    loop.run_until_complete(engine.dispose())
    loop.close()


@pytest.fixture
def client(tmp_path, monkeypatch):
    """TestClient wired to an isolated DB file (allows parallel requests)."""
    url = f"sqlite+aiosqlite:///{(tmp_path / 'test.db').as_posix()}"
    yield from _client(monkeypatch, url, poolclass=NullPool)


@pytest.fixture
def memory_client(monkeypatch):
    """TestClient with a DB in memory: several times faster, one request at a time."""
    options = {"check_same_thread": False}
    clients = _client(
        monkeypatch, "sqlite+aiosqlite:///:memory:", connect_args=options
    )
    # Without a portal, the client starts a new event loop for every request. That is
    # slow and blocks once Windows runs out of ports after thousands of them.
    with start_blocking_portal() as portal:
        for test_client in clients:
            test_client.portal = portal
            yield test_client


@pytest.fixture
def events(monkeypatch) -> list[tuple[str, str, dict]]:
    """Every broadcast as (channel, type, data)."""
    sent: list[tuple[str, str, dict]] = []

    async def match_event(_match_id: int, message: dict) -> None:
        sent.append(("match", message["type"], message["data"]))

    async def rumble_event(_rumble_id: int, message: dict) -> None:
        sent.append(("rumble", message["type"], message["data"]))

    async def tournament_event(_tournament_id: int, message: dict) -> None:
        sent.append(("tournament", message["type"], message["data"]))

    monkeypatch.setattr(manager, "broadcast_match", match_event)
    monkeypatch.setattr(manager, "broadcast_rumble", rumble_event)
    monkeypatch.setattr(manager, "broadcast_tournament", tournament_event)
    return sent
