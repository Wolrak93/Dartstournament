"""API tests for the betting system."""

from __future__ import annotations

import asyncio

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

import app.models  # noqa: F401
from app.auth import create_mobile_token
from app.database import Base, get_db
from app.main import app
from app.websocket import manager


@pytest.fixture
def client():
    """TestClient wired to an isolated in-memory DB."""
    loop = asyncio.new_event_loop()
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:", connect_args={"check_same_thread": False}
    )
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


# --- Helpers ---


def _start_tournament(client: TestClient, count: int = 9) -> int:
    existing = client.get("/players").json()
    ids = [p["id"] for p in existing if not p["is_spectator"]]
    for i in range(len(ids), count):
        ids.append(client.post("/players", json={"name": f"P{i}"}).json()["id"])
    body = {"player_ids": ids[:count], "mode": "fixed"}
    tournament_id = client.post("/tournaments", json=body).json()["id"]
    assert client.post(f"/tournaments/{tournament_id}/start").status_code == 201
    return tournament_id


def _guest(client: TestClient, name: str) -> dict[str, str]:
    """Register a spectator and return the auth header."""
    body = {"name": name, "pin": "1234"}
    token = client.post("/mobile/auth/register", json=body).json()["token"]
    return {"Authorization": f"Bearer {token}"}


def _player_auth(player_id: int) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_mobile_token(player_id, 'x')}"}


def _first_match(client: TestClient, tournament_id: int) -> dict:
    return client.get(f"/tournaments/{tournament_id}/matches").json()[0]


def _bet(client: TestClient, auth: dict, match_id: int, side: int, amount: int):
    body = {"side": side, "amount": amount}
    return client.put(f"/mobile/bets/{match_id}", json=body, headers=auth)


def _betting(client: TestClient, auth: dict) -> dict:
    response = client.get("/mobile/betting", headers=auth)
    assert response.status_code == 200
    return response.json()


def _view(overview: dict, match_id: int) -> dict:
    return next(m for m in overview["matches"] if m["match_id"] == match_id)


def _start_match(client: TestClient, match: dict) -> None:
    throw = {
        "winner_id": match["player1_id"],
        "best_player_id": match["player1_id"],
        "best_opponent_id": match["player2_id"],
    }
    url = f"/matches/{match['id']}"
    assert client.post(f"{url}/bull-throw", json=throw).status_code == 200
    assert client.post(f"{url}/start").status_code == 200


def _finish(client: TestClient, match: dict, winner_id: int) -> None:
    body = {"winner_id": winner_id}
    response = client.post(f"/matches/{match['id']}/finish", json=body)
    assert response.status_code == 200


def _visit(client: TestClient, match: dict, player_id: int, *darts) -> dict:
    """Each dart is a (score, band) pair."""
    body = {"player_id": player_id, "dart_bands": [band for _, band in darts]}
    body |= {f"dart{i}": score for i, (score, _) in enumerate(darts, start=1)}
    response = client.post(f"/matches/{match['id']}/visits", json=body)
    assert response.status_code == 201
    return response.json()


# --- Placing bets ---


def test_place_change_and_withdraw(client: TestClient):
    match = _first_match(client, _start_tournament(client))
    anna = _guest(client, "Anna")

    assert _bet(client, anna, match["id"], 1, 100).status_code == 204
    data = _betting(client, anna)
    assert (data["available"], data["open_stakes"]) == (900.0, 100)
    assert data["my_bets"] == [
        {"match_id": match["id"], "side": 1, "amount": 100, "payout": None}
    ]

    # The old stake is available again when a bet is changed.
    assert _bet(client, anna, match["id"], 2, 1000).status_code == 204
    data = _betting(client, anna)
    assert data["available"] == 0.0
    assert [(b["side"], b["amount"]) for b in data["my_bets"]] == [(2, 1000)]

    url = f"/mobile/bets/{match['id']}"
    assert client.delete(url, headers=anna).status_code == 204
    data = _betting(client, anna)
    assert (data["available"], data["my_bets"]) == (1000.0, [])


def test_rejected_bets(client: TestClient):
    tournament_id = _start_tournament(client)
    match = _first_match(client, tournament_id)
    anna = _guest(client, "Anna")

    assert client.put(f"/mobile/bets/{match['id']}").status_code in (401, 403)
    assert _bet(client, anna, 9999, 1, 10).status_code == 404
    assert _bet(client, anna, match["id"], 1, 1001).json()["code"] == (
        "insufficient_balance"
    )
    for side, amount in [(3, 10), (1, 0), (1, -5), (1, 1.5)]:
        assert _bet(client, anna, match["id"], side, amount).status_code == 422

    # Own match, on either side
    for player in ("player1_id", "player2_id"):
        response = _bet(client, _player_auth(match[player]), match["id"], 1, 10)
        assert (response.status_code, response.json()["code"]) == (403, "own_match")

    # Matches of an older tournament are over
    _start_tournament(client)
    assert _bet(client, anna, match["id"], 1, 10).status_code == 404


def test_split_is_hidden_until_closing(client: TestClient):
    tournament_id = _start_tournament(client)
    match = _first_match(client, tournament_id)
    anna, ben = _guest(client, "Anna"), _guest(client, "Ben")
    _bet(client, anna, match["id"], 1, 100)
    _bet(client, ben, match["id"], 2, 50)

    def views() -> list[dict]:
        main_screen = client.get(f"/tournaments/{tournament_id}/betting").json()
        return [_view(d, match["id"]) for d in (_betting(client, ben), main_screen)]

    for view in views():
        assert view["is_open"] is True
        assert (view["pot"], view["bet_count"]) == (170, 2)
        assert (view["odds1"], view["odds2"], view["stakes"]) == (None, None, [])
    # Open stakes count, so the leaderboard does not reveal them.
    ranking = _betting(client, ben)["leaderboard"]
    assert {entry["total"] for entry in ranking} == {1000.0}

    closed = client.post(f"/matches/{match['id']}/close-betting")
    assert closed.status_code == 200
    for view in views():
        assert view["is_open"] is False
        assert view["odds1"] == pytest.approx(170 / 110)
        assert view["odds2"] == pytest.approx(170 / 60)
        stakes = [(s["name"], s["side"], s["amount"]) for s in view["stakes"]]
        assert ("Anna", 1, 100) in stakes and ("Ben", 2, 50) in stakes
        system = [s for s in view["stakes"] if s["is_system"]]
        assert [(s["player_id"], s["amount"]) for s in system] == [
            (match["player1_id"], 10),
            (match["player2_id"], 10),
        ]


def test_closing(client: TestClient):
    tournament_id = _start_tournament(client)
    first, second = client.get(f"/tournaments/{tournament_id}/matches").json()[:2]
    anna = _guest(client, "Anna")
    _bet(client, anna, first["id"], 1, 100)

    # Walk-on: explicit, repeatable, and the match itself stays pending
    for _ in range(2):
        response = client.post(f"/matches/{first['id']}/close-betting")
        assert response.status_code == 200
    assert client.get(f"/matches/{first['id']}").json()["status"] == "pending"
    assert client.post("/matches/9999/close-betting").status_code == 404

    # Vorrunde: the bull throw closes
    _start_match(client, second)

    for match in (first, second):
        response = _bet(client, anna, match["id"], 1, 10)
        assert response.status_code == 409
        assert response.json()["code"] == "betting_closed"
        url = f"/mobile/bets/{match['id']}"
        assert client.delete(url, headers=anna).status_code == 409


# --- Payouts ---


def test_payout_and_leaderboard(client: TestClient):
    match = _first_match(client, _start_tournament(client))
    p1, p2 = match["player1_id"], match["player2_id"]
    anna, ben, _idle = (_guest(client, n) for n in ("Anna", "Ben", "Idle"))
    _bet(client, anna, match["id"], 1, 100)
    _bet(client, ben, match["id"], 2, 50)
    _start_match(client, match)
    _finish(client, match, p1)

    data = _betting(client, anna)
    assert (data["available"], data["open_stakes"]) == (1054.55, 0)
    assert data["my_bets"][0]["payout"] == 154.55
    assert _betting(client, ben)["my_bets"][0]["payout"] == 0.0

    winner = _betting(client, _player_auth(p1))
    assert winner["available"] == 1015.45
    assert winner["my_winnings"] == [{"match_id": match["id"], "payout": 15.45}]
    assert _betting(client, _player_auth(p2))["my_winnings"] == []

    ranking = data["leaderboard"]
    assert (ranking[0]["name"], ranking[0]["is_guest"]) == ("Anna", True)
    assert (ranking[1]["player_id"], ranking[1]["is_guest"]) == (p1, False)
    assert [e["rank"] for e in ranking] == [1, 2] + [3] * 8 + [11]
    # Spectators without a bet are not listed.
    assert "Idle" not in [e["name"] for e in ranking]


def test_undo_corrects_balances_and_keeps_betting_closed(client: TestClient):
    match = _first_match(client, _start_tournament(client))
    p1, p2 = match["player1_id"], match["player2_id"]
    anna = _guest(client, "Anna")
    _bet(client, anna, match["id"], 1, 100)
    _start_match(client, match)

    triple20, miss = (60, "triple"), (0, "miss")
    _visit(client, match, p1, triple20, triple20, triple20)
    _visit(client, match, p2, miss, miss, miss)
    last = _visit(client, match, p1, triple20, (21, "triple"), (40, "double"))
    assert last["match_finished"] is True
    assert _betting(client, anna)["available"] > 1000

    assert client.delete(f"/matches/{match['id']}/visits/last").status_code == 200
    data = _betting(client, anna)
    assert (data["available"], data["open_stakes"]) == (900.0, 100)
    assert _view(data, match["id"])["is_open"] is False
    assert _bet(client, anna, match["id"], 2, 10).status_code == 409

    _finish(client, match, p2)
    assert _betting(client, anna)["available"] == 900.0


# --- Tournament life cycle ---


def test_every_tournament_starts_fresh(client: TestClient):
    match = _first_match(client, _start_tournament(client))
    anna = _guest(client, "Anna")
    _bet(client, anna, match["id"], 1, 100)

    _start_tournament(client)
    data = _betting(client, anna)
    assert (data["available"], data["my_bets"]) == (1000.0, [])


def test_deleted_tournament_leaves_no_bets(client: TestClient):
    tournament_id = _start_tournament(client)
    match = _first_match(client, tournament_id)
    anna = _guest(client, "Anna")
    _bet(client, anna, match["id"], 1, 100)
    assert client.delete(f"/tournaments/{tournament_id}").status_code == 204

    # SQLite reuses the ids: a leftover bet would show up in the next tournament.
    _start_tournament(client)
    data = _betting(client, anna)
    assert data["my_bets"] == []
    assert {m["bet_count"] for m in data["matches"]} == {0}


def test_clone_keeps_closing_but_no_bets(client: TestClient):
    tournament_id = _start_tournament(client)
    match = _first_match(client, tournament_id)
    _bet(client, _guest(client, "Anna"), match["id"], 1, 100)
    client.post(f"/matches/{match['id']}/close-betting")

    clone_id = client.post(f"/tournaments/{tournament_id}/clone").json()["id"]
    clone = client.get(f"/tournaments/{clone_id}/betting").json()
    assert sum(not m["is_open"] for m in clone["matches"]) == 1
    assert {m["bet_count"] for m in clone["matches"]} == {0}


def test_without_tournament(client: TestClient):
    data = _betting(client, _guest(client, "Anna"))
    assert data["tournament_id"] is None
    assert (data["matches"], data["leaderboard"]) == ([], [])
    assert client.get("/tournaments/1/betting").status_code == 404


def test_live_updates(client: TestClient, monkeypatch):
    tournament_id = _start_tournament(client)
    first, second = client.get(f"/tournaments/{tournament_id}/matches").json()[:2]
    anna = _guest(client, "Anna")
    messages: list[tuple[int, dict]] = []

    async def record(channel_id: int, message: dict) -> None:
        messages.append((channel_id, message))

    monkeypatch.setattr(manager, "broadcast_tournament", record)
    update = {"type": "betting_update", "data": {"tournament_id": tournament_id}}

    _bet(client, anna, first["id"], 1, 100)
    client.delete(f"/mobile/bets/{first['id']}", headers=anna)
    client.post(f"/matches/{first['id']}/close-betting")
    throw = {"winner_id": second["player1_id"]}
    client.post(f"/matches/{second['id']}/bull-throw", json=throw)
    assert messages == [(tournament_id, update)] * 4
