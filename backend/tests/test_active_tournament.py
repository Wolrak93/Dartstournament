"""The phones show the tournament that was last opened on the main screen."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine
from test_api_referee import _auth, _claim, _match, _setup, _start
from test_api_rumble import _with_db

import app.database as database
from app.websocket import manager


def _shown(client: TestClient, player_id: int) -> set[int | None]:
    """Tournaments on the pages of a phone; all pages must show the same one."""
    pages = ("matches", "standings", "bracket", "betting")
    return {
        client.get(f"/mobile/{page}", headers=_auth(player_id)).json()["tournament_id"]
        for page in pages
    }


@pytest.fixture
def two_tournaments(client: TestClient) -> tuple[int, list[dict], int, dict[str, int]]:
    """An older and a newer tournament: old ID, old matches, new ID, players."""
    old_id, matches, players = _setup(client)
    new_id, _ = _start(client, list(players.values()))
    return old_id, matches, new_id, players


@pytest.fixture
def messages(monkeypatch) -> list[tuple[int, dict]]:
    """Every broadcast to a tournament channel."""
    sent: list[tuple[int, dict]] = []

    async def record(tournament_id: int, message: dict) -> None:
        sent.append((tournament_id, message))

    monkeypatch.setattr(manager, "broadcast_tournament", record)
    return sent


def _changed(old_id: int, new_id: int | None) -> tuple[int, dict]:
    data = {"tournament_id": new_id}
    return old_id, {"type": "active_tournament_changed", "data": data}


def test_a_new_tournament_is_shown(client: TestClient, two_tournaments):
    _, _, new_id, players = two_tournaments
    assert _shown(client, players["Mike"]) == {new_id}


def test_an_older_tournament_can_be_continued(client: TestClient, two_tournaments):
    old_id, matches, new_id, players = two_tournaments
    mike = players["Mike"]
    match = _match(matches, mike)
    assert _claim(client, match, mike).status_code == 404

    assert client.post(f"/tournaments/{old_id}/activate").status_code == 204
    assert _shown(client, mike) == {old_id}
    assert _claim(client, match, mike).status_code == 204

    client.post(f"/tournaments/{new_id}/activate")
    assert _shown(client, mike) == {new_id}


def test_new_and_cloned_tournaments_replace_a_continued_one(
    client: TestClient, two_tournaments
):
    old_id, _, _, players = two_tournaments
    client.post(f"/tournaments/{old_id}/activate")
    clone_id = client.post(f"/tournaments/{old_id}/clone").json()["id"]
    assert _shown(client, players["Mike"]) == {clone_id}

    client.post(f"/tournaments/{old_id}/activate")
    newest_id, _ = _start(client, list(players.values()))
    assert _shown(client, players["Mike"]) == {newest_id}


def test_deleting_returns_to_the_one_opened_before(client: TestClient, two_tournaments):
    old_id, _, new_id, players = two_tournaments
    newest_id, _ = _start(client, list(players.values()))
    client.post(f"/tournaments/{old_id}/activate")
    client.post(f"/tournaments/{newest_id}/activate")
    client.delete(f"/tournaments/{newest_id}")
    assert _shown(client, players["Mike"]) == {old_id}
    client.delete(f"/tournaments/{new_id}")
    assert _shown(client, players["Mike"]) == {old_id}


def test_phones_are_told_about_the_change(
    client: TestClient, two_tournaments, messages
):
    old_id, _, new_id, players = two_tournaments
    client.post(f"/tournaments/{old_id}/activate")
    client.post(f"/tournaments/{old_id}/activate")  # nothing changes
    assert messages == [_changed(new_id, old_id)]

    messages.clear()
    clone_id = client.post(f"/tournaments/{old_id}/clone").json()["id"]
    body = {"player_ids": list(players.values()), "mode": "fixed"}
    newest_id = client.post("/tournaments", json=body).json()["id"]
    assert messages == [_changed(old_id, clone_id), _changed(clone_id, newest_id)]


async def _forget_activations(db) -> None:
    await db.execute(text("UPDATE tournaments SET activation = 0"))
    await db.commit()


def test_phones_are_told_about_a_copy_in_an_existing_database(
    client: TestClient, two_tournaments, messages
):
    old_id, _, new_id, _ = two_tournaments
    _with_db(_forget_activations)
    clone_id = client.post(f"/tournaments/{old_id}/clone").json()["id"]
    assert messages == [_changed(new_id, clone_id)]


def test_phones_are_told_about_a_deleted_tournament(
    client: TestClient, two_tournaments, messages
):
    old_id, _, new_id, _ = two_tournaments
    client.post(f"/tournaments/{old_id}/activate")
    messages.clear()
    client.delete(f"/tournaments/{new_id}")  # not shown on the phones
    assert messages == []
    client.delete(f"/tournaments/{old_id}")
    assert messages == [_changed(old_id, None)]


def test_unknown_tournament(client: TestClient):
    assert client.post("/tournaments/99/activate").status_code == 404


async def test_existing_databases_keep_showing_the_newest(tmp_path, monkeypatch):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path.as_posix()}/old.db")
    monkeypatch.setattr(database, "engine", engine)
    async with engine.begin() as conn:
        await conn.execute(text("CREATE TABLE tournaments (id INTEGER PRIMARY KEY)"))
        await conn.execute(text("INSERT INTO tournaments (id) VALUES (1), (2)"))
    await database.init_db()
    await database.init_db()  # must be repeatable
    async with engine.connect() as conn:
        rows = await conn.execute(text("SELECT activation FROM tournaments"))
        assert [row[0] for row in rows] == [0, 0]
        # They were all played with a Lightning Round.
        rows = await conn.execute(text("SELECT has_lightning FROM tournaments"))
        assert [row[0] for row in rows] == [1, 1]
    await engine.dispose()
