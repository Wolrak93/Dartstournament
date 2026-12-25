"""API tests for tournament endpoints."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from test_api_rumble import _with_db

import app.models  # noqa: F401
from app.database import Base, get_db
from app.main import app
from app.repositories.tournament_player_repo import update_tournament_player_standing

TEST_DB_URL = "sqlite+aiosqlite:///:memory:"

PLAYER_NAMES = ["Philipp", "Mike", "Henrik", "Lars", "Joachim", "Jonas", "Janni", "Jens", "Elina"]


@pytest.fixture
def event_loop():
    import asyncio
    loop = asyncio.new_event_loop()
    yield loop
    loop.close()


@pytest.fixture
def client(event_loop):
    engine = create_async_engine(TEST_DB_URL, connect_args={"check_same_thread": False})
    session_factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def setup():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

    async def teardown():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()

    event_loop.run_until_complete(setup())

    async def override_get_db():
        async with session_factory() as session:
            yield session

    app.dependency_overrides[get_db] = override_get_db
    yield TestClient(app)
    app.dependency_overrides.clear()
    event_loop.run_until_complete(teardown())


def _create_players(client, names: list[str]) -> list[int]:
    """Create players and return their IDs."""
    ids = []
    for name in names:
        r = client.post("/players", json={"name": name})
        assert r.status_code == 201
        ids.append(r.json()["id"])
    return ids


# ---------------------------------------------------------------------------
# POST /tournaments
# ---------------------------------------------------------------------------


def test_create_tournament(client):
    ids = _create_players(client, PLAYER_NAMES)
    payload = {"player_ids": ids, "mode": "swiss"}
    response = client.post("/tournaments", json=payload)
    assert response.status_code == 201
    data = response.json()
    assert data["player_count"] == 9
    assert data["mode"] == "swiss"
    assert data["status"] == "pending"


def test_create_tournament_too_few_players(client):
    ids = _create_players(client, PLAYER_NAMES[:8])
    response = client.post("/tournaments", json={"player_ids": ids, "mode": "swiss"})
    assert response.status_code == 422


def test_create_tournament_unknown_player(client):
    ids = _create_players(client, PLAYER_NAMES)
    ids[-1] = 9999  # replace last with nonexistent
    response = client.post("/tournaments", json={"player_ids": ids, "mode": "swiss"})
    assert response.status_code == 404
    assert response.json()["code"] == "player_not_found"


def test_create_tournament_duplicate_players(client):
    ids = _create_players(client, PLAYER_NAMES)
    ids[-1] = ids[0]  # duplicate
    response = client.post("/tournaments", json={"player_ids": ids, "mode": "swiss"})
    assert response.status_code == 400
    assert response.json()["code"] == "duplicate_player_ids"


# ---------------------------------------------------------------------------
# Tournament names
# ---------------------------------------------------------------------------


def _create_tournament(client, **fields) -> dict:
    ids = _create_players(client, PLAYER_NAMES)
    response = client.post("/tournaments", json={"player_ids": ids, **fields})
    assert response.status_code == 201
    return response.json()


def _listed_names(client) -> list[str | None]:
    return [t["name"] for t in client.get("/tournaments").json()]


@pytest.mark.parametrize(
    ("sent", "stored"),
    [("  Weihnachten 2026 ", "Weihnachten 2026"), ("   ", None), (None, None)],
)
def test_the_name_is_trimmed_and_optional(client, sent, stored):
    created = _create_tournament(client, name=sent)
    assert created["name"] == stored

    client.patch(f"/tournaments/{created['id']}", json={"name": "Other"})
    renamed = client.patch(f"/tournaments/{created['id']}", json={"name": sent})
    assert (renamed.status_code, renamed.json()["name"]) == (200, stored)
    assert _listed_names(client) == [stored]


def test_the_creation_time_says_that_it_is_utc(client):
    """Without the time zone, a browser takes the time for local time."""
    created = _create_tournament(client)
    renamed = client.patch(f"/tournaments/{created['id']}", json={"name": "A"}).json()
    copy = client.post(f"/tournaments/{created['id']}/clone").json()
    for tournament in (created, renamed, copy, *client.get("/tournaments").json()):
        age = datetime.now(UTC) - datetime.fromisoformat(tournament["created_at"])
        assert abs(age.total_seconds()) < 60


def test_a_running_tournament_can_be_renamed(client):
    tid = _create_tournament(client)["id"]
    client.post(f"/tournaments/{tid}/start")
    renamed = client.patch(f"/tournaments/{tid}", json={"name": "Finale"}).json()
    assert (renamed["name"], renamed["status"]) == ("Finale", "vorrunde")


def test_a_name_has_at_most_60_characters(client):
    tid = _create_tournament(client, name="x" * 60)["id"]
    response = client.patch(f"/tournaments/{tid}", json={"name": "y" * 61})
    assert response.status_code == 422
    assert _listed_names(client) == ["x" * 60]


def test_renaming_needs_a_name_and_a_tournament(client):
    tid = _create_tournament(client, name="Finale")["id"]
    assert client.patch(f"/tournaments/{tid}", json={}).status_code == 422
    assert _listed_names(client) == ["Finale"]
    unknown = client.patch("/tournaments/9999", json={"name": "Finale"})
    assert unknown.status_code == 404


def test_the_name_of_a_copy_is_not_too_long(client):
    tid = _create_tournament(client, name="x" * 60)["id"]
    copy = client.post(f"/tournaments/{tid}/clone").json()
    assert copy["name"] == "x" * 52 + " - Kopie"


# ---------------------------------------------------------------------------
# GET /tournaments/{id}
# ---------------------------------------------------------------------------


def test_get_tournament(client):
    ids = _create_players(client, PLAYER_NAMES)
    create_r = client.post("/tournaments", json={"player_ids": ids, "mode": "fixed"})
    tid = create_r.json()["id"]

    response = client.get(f"/tournaments/{tid}")
    assert response.status_code == 200
    data = response.json()
    assert data["id"] == tid
    assert data["player_count"] == 9
    assert len(data["players"]) == 9


def test_get_tournament_not_found(client):
    response = client.get("/tournaments/9999")
    assert response.status_code == 404
    assert response.json()["code"] == "tournament_not_found"


# ---------------------------------------------------------------------------
# POST /tournaments/{id}/start
# ---------------------------------------------------------------------------


def test_start_tournament_fixed(client):
    ids = _create_players(client, PLAYER_NAMES)
    create_r = client.post("/tournaments", json={"player_ids": ids, "mode": "fixed"})
    tid = create_r.json()["id"]

    response = client.post(f"/tournaments/{tid}/start")
    assert response.status_code == 201
    matches = response.json()
    assert len(matches) > 0
    # All matches should be vorrunde
    assert all(m["round_type"] == "vorrunde" for m in matches)
    # Each match has valid player IDs
    for m in matches:
        assert m["player1_id"] in ids
        assert m["player2_id"] in ids


def test_start_tournament_swiss(client):
    ids = _create_players(client, PLAYER_NAMES)
    create_r = client.post("/tournaments", json={"player_ids": ids, "mode": "swiss"})
    tid = create_r.json()["id"]

    response = client.post(f"/tournaments/{tid}/start")
    assert response.status_code == 201
    matches = response.json()
    assert len(matches) > 0


def test_start_tournament_cannot_start_twice(client):
    ids = _create_players(client, PLAYER_NAMES)
    create_r = client.post("/tournaments", json={"player_ids": ids, "mode": "fixed"})
    tid = create_r.json()["id"]

    client.post(f"/tournaments/{tid}/start")
    response = client.post(f"/tournaments/{tid}/start")
    assert response.status_code == 409
    assert response.json()["code"] == "tournament_already_started"


# ---------------------------------------------------------------------------
# GET /tournaments/{id}/standings
# ---------------------------------------------------------------------------


def test_get_standings(client):
    ids = _create_players(client, PLAYER_NAMES)
    create_r = client.post("/tournaments", json={"player_ids": ids, "mode": "fixed"})
    tid = create_r.json()["id"]
    client.post(f"/tournaments/{tid}/start")

    response = client.get(f"/tournaments/{tid}/standings")
    assert response.status_code == 200
    standings = response.json()
    assert len(standings) == 9
    ranks = [s["rank"] for s in standings]
    assert ranks == list(range(1, 10))


def test_equal_points_are_ranked_like_the_ko_qualification(client):
    """The table must show exactly those players who get into the KO phase."""
    ids = _create_players(client, PLAYER_NAMES)
    body = {"player_ids": ids, "mode": "fixed"}
    tid = client.post("/tournaments", json=body).json()["id"]
    client.post(f"/tournaments/{tid}/start")
    # Two players share the sixth place; the one with more bonus points is ahead.
    points = [4, 4, 4, 4, 4, 2, 2, 0, 0]
    bonus = [0, 0, 0, 0, 0, 10, 50, 30, 20]

    async def set_results(db):
        for player_id, reg_points, bonus_points in zip(ids, points, bonus, strict=True):
            await update_tournament_player_standing(
                db, tid, player_id, reg_points=reg_points, bonus_points=bonus_points
            )

    _with_db(set_results)

    standings = client.get(f"/tournaments/{tid}/standings").json()
    bracket = client.post(f"/tournaments/{tid}/ko/start").json()
    qualified = [p["player_id"] for p in bracket["qualified_players"]]
    assert [s["player_id"] for s in standings[:8]] == qualified
    assert ids[5] not in qualified


# ---------------------------------------------------------------------------
# Swiss rounds that are still missing
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("mode, before, started", [("swiss", 4, 3), ("fixed", 0, 0)])
def test_swiss_rounds_left(client, mode: str, before: int, started: int):
    ids = _create_players(client, PLAYER_NAMES)
    body = {"player_ids": ids, "mode": mode}
    tid = client.post("/tournaments", json=body).json()["id"]

    def rounds_left() -> int:
        return client.get(f"/tournaments/{tid}").json()["swiss_rounds_left"]

    assert rounds_left() == before
    client.post(f"/tournaments/{tid}/start")
    assert rounds_left() == started
    # After an early start of the KO phase, no more rounds follow.
    client.post(f"/tournaments/{tid}/ko/start")
    assert rounds_left() == 0


# ---------------------------------------------------------------------------
# GET /tournaments/{id}/matches
# ---------------------------------------------------------------------------


def test_get_matches(client):
    ids = _create_players(client, PLAYER_NAMES)
    create_r = client.post("/tournaments", json={"player_ids": ids, "mode": "fixed"})
    tid = create_r.json()["id"]
    client.post(f"/tournaments/{tid}/start")

    response = client.get(f"/tournaments/{tid}/matches")
    assert response.status_code == 200
    matches = response.json()
    assert len(matches) > 0


# ---------------------------------------------------------------------------
# GET /tournaments/{id}/matches/next
# ---------------------------------------------------------------------------


def test_get_next_matches(client):
    ids = _create_players(client, PLAYER_NAMES)
    create_r = client.post("/tournaments", json={"player_ids": ids, "mode": "fixed"})
    tid = create_r.json()["id"]
    client.post(f"/tournaments/{tid}/start")

    response = client.get(f"/tournaments/{tid}/matches/next")
    assert response.status_code == 200
    next_matches = response.json()
    assert len(next_matches) > 0
    # Fixed draw: returns all active (pending/bull_throw/in_progress) matches across all rounds
    active_statuses = {"pending", "bull_throw", "in_progress"}
    assert all(m["status"] in active_statuses for m in next_matches)
    # Ordered by round_number ascending
    round_numbers = [m["round_number"] for m in next_matches]
    assert round_numbers == sorted(round_numbers)
    # Fixed draw with 9 players generates multiple rounds (at least 2)
    assert len(set(round_numbers)) > 1
