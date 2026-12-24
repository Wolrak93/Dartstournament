"""WebSocket endpoint tests.

Uses FastAPI's synchronous TestClient which supports websocket_connect().
Each test gets a fresh SQLite database file via a dependency override.
"""

from __future__ import annotations

import asyncio

import pytest
from fastapi import WebSocketDisconnect
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

import app.models  # noqa: F401 — register all ORM models before create_all()
from app.auth import create_mobile_token
from app.database import Base, get_db
from app.main import app
from app.repositories.rumble_repo import create_rumble
from app.websocket import ConnectionManager

# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------


@pytest.fixture
def event_loop():
    loop = asyncio.new_event_loop()
    yield loop
    loop.close()


@pytest.fixture
def open_connections():
    """The DB connections that are in use at the moment."""
    return set()


@pytest.fixture
def client(event_loop, tmp_path, open_connections):
    """TestClient wired to an isolated DB file.

    Not an in-memory DB: closing a WebSocket can cancel a session while it is being
    released.  SQLAlchemy then drops the connection, and an in-memory DB with it.
    """
    engine = create_async_engine(
        f"sqlite+aiosqlite:///{(tmp_path / 'test.db').as_posix()}", poolclass=NullPool
    )

    @event.listens_for(engine.sync_engine, "checkout")
    def on_checkout(_dbapi_connection, record, _proxy):
        open_connections.add(record)

    @event.listens_for(engine.sync_engine, "checkin")
    def on_checkin(_dbapi_connection, record):
        open_connections.discard(record)

    session_factory = async_sessionmaker(
        engine, class_=AsyncSession, expire_on_commit=False
    )

    async def create_tables():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

    async def drop_tables():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()

    event_loop.run_until_complete(create_tables())

    async def override_get_db():
        async with session_factory() as session:
            yield session

    app.dependency_overrides[get_db] = override_get_db
    yield TestClient(app)
    app.dependency_overrides.clear()
    event_loop.run_until_complete(drop_tables())


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _create_player(client: TestClient, name: str, champ: int = 0) -> int:
    r = client.post("/players", json={"name": name, "championship_count": champ})
    assert r.status_code == 201
    return r.json()["id"]


def _create_and_start_tournament(client: TestClient) -> tuple[int, list[int]]:
    """Create 9 players + a tournament and start the vorrunde.

    Returns (tournament_id, match_ids).
    """
    player_ids = [_create_player(client, f"P{i}") for i in range(9)]
    r = client.post("/tournaments", json={"player_ids": player_ids, "mode": "fixed"})
    assert r.status_code == 201
    tournament_id = r.json()["id"]
    r = client.post(f"/tournaments/{tournament_id}/start")
    assert r.status_code == 201
    match_ids = [m["id"] for m in r.json()]
    return tournament_id, match_ids


def _create_rumble(client: TestClient, tournament_id: int) -> int:
    player_ids = [player["id"] for player in client.get("/players").json()]

    async def create() -> int:
        async for db in app.dependency_overrides[get_db]():
            rumble = await create_rumble(db, tournament_id, player_ids[2:])
            await db.commit()
            return rumble.id

    return asyncio.run(create())


# ---------------------------------------------------------------------------
# ConnectionManager unit behaviour
# ---------------------------------------------------------------------------


def test_ws_match_initial_message(client):
    """Connecting to a match channel immediately yields a match_state message."""
    _, match_ids = _create_and_start_tournament(client)
    match_id = match_ids[0]

    with client.websocket_connect(f"/ws/match/{match_id}") as ws:
        msg = ws.receive_json()
        assert msg["type"] == "match_state"
        assert msg["data"]["match_id"] == match_id
        assert "status" in msg["data"]
        assert "player1_id" in msg["data"]
        assert "player2_id" in msg["data"]
        assert "starting_score_p1" in msg["data"]
        assert "starting_score_p2" in msg["data"]


def test_ws_match_unknown_match_closes(client):
    """Connecting to a non-existent match should close with code 4004."""
    with pytest.raises(Exception):
        with client.websocket_connect("/ws/match/99999") as ws:
            ws.receive_json()


def test_ws_match_ping_pong(client):
    """Client ping returns pong."""
    _, match_ids = _create_and_start_tournament(client)
    match_id = match_ids[0]

    with client.websocket_connect(f"/ws/match/{match_id}") as ws:
        ws.receive_json()  # consume initial match_state
        ws.send_json({"type": "ping"})
        pong = ws.receive_json()
        assert pong["type"] == "pong"


# ---------------------------------------------------------------------------
# Rumble channel
# ---------------------------------------------------------------------------


def test_ws_rumble(client):
    tournament_id, _ = _create_and_start_tournament(client)
    rumble_id = _create_rumble(client, tournament_id)
    initial = {"type": "rumble_state", "data": {"rumble_id": rumble_id}}
    with client.websocket_connect(f"/ws/rumble/{rumble_id}") as ws:
        assert ws.receive_json() == initial
        ws.send_json({"type": "ping"})
        assert ws.receive_json() == {"type": "pong"}
        client.post(f"/rumbles/{rumble_id}/start")
        assert ws.receive_json() == initial


def test_ws_unknown_rumble_closes(client):
    with pytest.raises(WebSocketDisconnect) as error:
        with client.websocket_connect("/ws/rumble/99999") as ws:
            ws.receive_json()
    assert error.value.code == 4004


# ---------------------------------------------------------------------------
# Tournament channel
# ---------------------------------------------------------------------------


def test_ws_tournament_initial_message(client):
    """Connecting to a tournament channel immediately yields standings_update."""
    tournament_id, _ = _create_and_start_tournament(client)

    with client.websocket_connect(f"/ws/tournament/{tournament_id}") as ws:
        msg = ws.receive_json()
        assert msg["type"] == "standings_update"
        assert msg["data"]["tournament_id"] == tournament_id


def test_ws_tournament_unknown_tournament_closes(client):
    """Connecting to a non-existent tournament should close with code 4004."""
    with pytest.raises(Exception):
        with client.websocket_connect("/ws/tournament/99999") as ws:
            ws.receive_json()


def test_ws_tournament_ping_pong(client):
    """Client ping on tournament channel returns pong."""
    tournament_id, _ = _create_and_start_tournament(client)

    with client.websocket_connect(f"/ws/tournament/{tournament_id}") as ws:
        ws.receive_json()  # consume initial standings_update
        ws.send_json({"type": "ping"})
        pong = ws.receive_json()
        assert pong["type"] == "pong"


@pytest.mark.parametrize("channel", ["match", "tournament", "rumble"])
def test_ws_holds_no_db_connection_while_open(client, open_connections, channel):
    """Otherwise 15 open pages would use up the pool and block every request."""
    tournament_id, match_ids = _create_and_start_tournament(client)
    channel_id = {
        "match": match_ids[0],
        "tournament": tournament_id,
        "rumble": _create_rumble(client, tournament_id),
    }[channel]

    with client.websocket_connect(f"/ws/{channel}/{channel_id}") as ws:
        ws.receive_json()
        assert len(open_connections) == 0


# ---------------------------------------------------------------------------
# Broadcast integration: REST → WebSocket
# ---------------------------------------------------------------------------


def test_ws_receives_match_state_after_bull_throw(client):
    """Recording a bull throw broadcasts a match_state event to WS subscribers."""
    _, match_ids = _create_and_start_tournament(client)
    match_id = match_ids[0]

    # Fetch player IDs for this match.
    # Need player IDs — fetch from the initial WS message.
    with client.websocket_connect(f"/ws/match/{match_id}") as ws:
        init_msg = ws.receive_json()
        player1_id = init_msg["data"]["player1_id"]

        # Record bull throw via REST.
        bt_r = client.post(
            f"/matches/{match_id}/bull-throw",
            json={"winner_id": player1_id},
        )
        assert bt_r.status_code == 200

        # Should receive a broadcast match_state.
        broadcast = ws.receive_json()
        assert broadcast["type"] == "match_state"
        assert broadcast["data"]["match_id"] == match_id
        assert broadcast["data"]["status"] == "bull_throw"
        assert broadcast["data"]["starting_player_id"] == player1_id


def test_ws_receives_match_state_after_start(client):
    """Starting a match broadcasts a match_state(in_progress) event."""
    _, match_ids = _create_and_start_tournament(client)
    match_id = match_ids[0]

    with client.websocket_connect(f"/ws/match/{match_id}") as ws:
        init_msg = ws.receive_json()
        player1_id = init_msg["data"]["player1_id"]

        client.post(f"/matches/{match_id}/bull-throw", json={"winner_id": player1_id})
        ws.receive_json()  # consume bull_throw broadcast

        client.post(f"/matches/{match_id}/start")

        broadcast = ws.receive_json()
        assert broadcast["type"] == "match_state"
        assert broadcast["data"]["status"] == "in_progress"


def test_ws_receives_score_update_after_visit(client):
    """Recording a visit broadcasts a score_update event."""
    _, match_ids = _create_and_start_tournament(client)
    match_id = match_ids[0]

    with client.websocket_connect(f"/ws/match/{match_id}") as ws:
        init_msg = ws.receive_json()
        player1_id = init_msg["data"]["player1_id"]

        client.post(f"/matches/{match_id}/bull-throw", json={"winner_id": player1_id})
        ws.receive_json()  # bull_throw broadcast
        client.post(f"/matches/{match_id}/start")
        ws.receive_json()  # in_progress broadcast

        visit_r = client.post(
            f"/matches/{match_id}/visits",
            json={
                "player_id": player1_id,
                "dart1": 20,
                "dart2": 20,
                "dart3": 20,
                "bounce_flags": [False, False, False],
                "robin_hood_flags": [False, False, False],
            },
        )
        assert visit_r.status_code == 201

        broadcast = ws.receive_json()
        assert broadcast["type"] == "score_update"
        d = broadcast["data"]
        assert d["match_id"] == match_id
        assert d["player_id"] == player1_id
        assert d["total"] == 60
        assert not d["is_bust"]
        assert d["remaining_after"] == init_msg["data"]["starting_score_p1"] - 60


def test_ws_receives_checkout_update_after_profile_change(client):
    """Only running matches of the player are told to reload the suggestions."""
    _, match_ids = _create_and_start_tournament(client)
    match_id = match_ids[0]

    with client.websocket_connect(f"/ws/match/{match_id}") as ws:
        player1_id = ws.receive_json()["data"]["player1_id"]
        token = create_mobile_token(player_id=player1_id, name="P")
        headers = {"Authorization": f"Bearer {token}"}
        profile = {"sigma": 30, "strong_sigma": 20, "strong_fields": []}

        # Not started yet: the next message is the bull throw, not checkout_update.
        client.put("/mobile/throw-profile", json=profile, headers=headers)
        client.post(f"/matches/{match_id}/bull-throw", json={"winner_id": player1_id})
        assert ws.receive_json()["type"] == "match_state"
        client.post(f"/matches/{match_id}/start")
        ws.receive_json()  # in_progress broadcast

        expected = {"type": "checkout_update", "data": {"match_id": match_id}}
        client.put("/mobile/throw-profile", json=profile, headers=headers)
        assert ws.receive_json() == expected
        client.delete("/mobile/throw-profile", headers=headers)
        assert ws.receive_json() == expected


def test_ws_receives_match_finished_on_checkout(client):
    """Finishing a match by checkout broadcasts match_finished."""
    _, match_ids = _create_and_start_tournament(client)
    match_id = match_ids[0]

    with client.websocket_connect(f"/ws/match/{match_id}") as ws:
        init_msg = ws.receive_json()
        player1_id = init_msg["data"]["player1_id"]
        starting_score = init_msg["data"]["starting_score_p1"]

        client.post(f"/matches/{match_id}/bull-throw", json={"winner_id": player1_id})
        ws.receive_json()
        client.post(f"/matches/{match_id}/start")
        ws.receive_json()

        # Score down to a double-outable remainder.
        # starting_score is 301 (no handicap for same-level players).
        # Throw 60 per visit until remainder == 40 (D20 checkout).
        remaining = starting_score
        while remaining > 40:
            score_per_visit = min(60, remaining - 40)
            client.post(
                f"/matches/{match_id}/visits",
                json={
                    "player_id": player1_id,
                    "dart1": score_per_visit,
                    "dart2": 0,
                    "dart3": 0,
                    "bounce_flags": [False, False, False],
                    "robin_hood_flags": [False, False, False],
                },
            )
            remaining -= score_per_visit
            # Drain broadcasts (score_update + possible special_event msgs).
            msg = ws.receive_json()
            while msg["type"] != "score_update":
                msg = ws.receive_json()

        # Final checkout: D20 = 40.
        client.post(
            f"/matches/{match_id}/visits",
            json={
                "player_id": player1_id,
                "dart1": 40,  # treated as double-20 by dart_from_score
                "dart2": 0,
                "dart3": 0,
                "bounce_flags": [False, False, False],
                "robin_hood_flags": [False, False, False],
            },
        )

        # Collect messages until we see match_finished.
        messages = []
        for _ in range(10):  # safety limit
            msg = ws.receive_json()
            messages.append(msg)
            if msg["type"] == "match_finished":
                break

        types = [m["type"] for m in messages]
        assert "match_finished" in types
        finished_msg = next(m for m in messages if m["type"] == "match_finished")
        assert finished_msg["data"]["match_id"] == match_id
        assert finished_msg["data"]["winner_id"] == player1_id


def test_ws_tournament_receives_standings_update_after_match_finish(client):
    """Referee-override finish broadcasts standings_update on the tournament channel."""
    tournament_id, match_ids = _create_and_start_tournament(client)
    match_id = match_ids[0]

    # Get player IDs for the match.
    r = client.websocket_connect(f"/ws/match/{match_id}")
    with r as ws_match:
        init_msg = ws_match.receive_json()
        player1_id = init_msg["data"]["player1_id"]

    with client.websocket_connect(f"/ws/tournament/{tournament_id}") as ws_t:
        ws_t.receive_json()  # consume initial standings_update

        # Start match and finish via referee override.
        client.post(f"/matches/{match_id}/bull-throw", json={"winner_id": player1_id})
        client.post(f"/matches/{match_id}/start")
        finish_r = client.post(
            f"/matches/{match_id}/finish", json={"winner_id": player1_id}
        )
        assert finish_r.status_code == 200

        assert ws_t.receive_json()["type"] == "betting_update"  # bull throw
        assert ws_t.receive_json()["type"] == "matches_update"  # match started
        broadcast = ws_t.receive_json()
        assert broadcast["type"] == "standings_update"
        assert broadcast["data"]["tournament_id"] == tournament_id


def test_ws_tournament_receives_matches_update_after_start(client):
    """Spectators must learn about a new live match without reloading."""
    tournament_id, match_ids = _create_and_start_tournament(client)
    match_id = match_ids[0]
    player1_id = client.get(f"/matches/{match_id}").json()["player1_id"]

    with client.websocket_connect(f"/ws/tournament/{tournament_id}") as ws:
        ws.receive_json()  # consume initial standings_update
        client.post(f"/matches/{match_id}/bull-throw", json={"winner_id": player1_id})
        client.post(f"/matches/{match_id}/start")
        client.post(f"/matches/{match_id}/finish", json={"winner_id": player1_id})

        assert ws.receive_json()["type"] == "betting_update"  # bull throw
        broadcast = ws.receive_json()
        assert broadcast["type"] == "matches_update"
        assert broadcast["data"]["tournament_id"] == tournament_id
        assert ws.receive_json()["type"] == "standings_update"


def test_ws_tournament_receives_matches_update_after_reopen(client):
    """Undoing the last visit of a finished match makes it live again."""
    tournament_id, match_ids = _create_and_start_tournament(client)
    match_id = match_ids[0]
    player1_id = client.get(f"/matches/{match_id}").json()["player1_id"]
    client.post(f"/matches/{match_id}/bull-throw", json={"winner_id": player1_id})
    client.post(f"/matches/{match_id}/start")
    visit = {
        "player_id": player1_id,
        "dart1": 20,
        "dart2": 20,
        "dart3": 20,
        "bounce_flags": [False, False, False],
        "robin_hood_flags": [False, False, False],
    }
    assert client.post(f"/matches/{match_id}/visits", json=visit).status_code == 201
    client.post(f"/matches/{match_id}/finish", json={"winner_id": player1_id})

    with client.websocket_connect(f"/ws/tournament/{tournament_id}") as ws:
        ws.receive_json()  # consume initial standings_update
        assert client.delete(f"/matches/{match_id}/visits/last").status_code == 200
        # Sentinel: guarantees a further message even if no update is sent.
        ws.send_json({"type": "ping"})
        types = []
        while "pong" not in types:
            types.append(ws.receive_json()["type"])
        assert "matches_update" in types


# ---------------------------------------------------------------------------
# Lost connections
# ---------------------------------------------------------------------------


class _Phone:
    """WebSocket of a phone; a lost one fails while sending."""

    def __init__(self, is_lost: bool = False) -> None:
        self.is_lost = is_lost
        self.attempts = 0

    async def accept(self) -> None:
        pass

    async def send_json(self, message: dict) -> None:
        self.attempts += 1
        if self.is_lost:
            raise RuntimeError("connection lost")


@pytest.mark.parametrize("channel", ["match", "rumble", "tournament"])
async def test_ws_lost_phone_does_not_stop_the_others(channel: str):
    manager = ConnectionManager()
    phones = [_Phone(), _Phone(is_lost=True), _Phone()]
    for phone in phones:
        await getattr(manager, f"connect_{channel}")(1, phone)

    for _ in range(2):
        await getattr(manager, f"broadcast_{channel}")(1, {"type": "test"})

    # The lost phone is removed after the first attempt.
    assert [phone.attempts for phone in phones] == [2, 1, 2]
