"""API tests for the final: best of 3 legs, undo and the end of the tournament."""

from __future__ import annotations

import asyncio

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

import app.database
import app.models  # noqa: F401
from app.auth import create_mobile_token
from app.database import Base, get_db, init_db
from app.main import app as fastapi_app
from app.websocket import manager
from tests.test_api_ko_progression import _bracket, _finish, _next_round, _start_ko

TEST_DB_URL = "sqlite+aiosqlite:///:memory:"

# (dart scores, bands): 180 + 180 + 141 checks out 501 with double 12.
CHECKOUT_501 = [
    ([60, 60, 60], ["triple"] * 3),
    ([60, 60, 60], ["triple"] * 3),
    ([60, 57, 24], ["triple", "triple", "double"]),
]
MISSES = ([0, 0, 0], ["miss"] * 3)


@pytest.fixture
def client():
    """TestClient wired to an isolated in-memory DB."""
    loop = asyncio.new_event_loop()
    engine = create_async_engine(TEST_DB_URL, connect_args={"check_same_thread": False})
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
    fastapi_app.dependency_overrides[get_db] = override_get_db
    yield TestClient(fastapi_app)
    fastapi_app.dependency_overrides.clear()
    loop.run_until_complete(engine.dispose())
    loop.close()


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _start_final(client: TestClient) -> tuple[int, dict]:
    """Play up to the final and start it; player 1 won the bull throw."""
    tournament_id = _start_ko(client, 9)
    for stage in ("quarter_finals", "semi_finals"):
        for match in _bracket(client, tournament_id)[stage]:
            _finish(client, match)
        _next_round(client, tournament_id)
    final = _bracket(client, tournament_id)["final"]
    match_id = final["match_id"]
    throw = {"winner_id": final["player1_id"]}
    client.post(f"/matches/{match_id}/bull-throw", json=throw)
    client.post(f"/matches/{match_id}/start")
    return tournament_id, final


def _state(client: TestClient, match_id: int) -> dict:
    return client.get(f"/matches/{match_id}/state").json()


def _throw(client: TestClient, match_id: int, player_id: int, darts, bands) -> dict:
    r = client.post(
        f"/matches/{match_id}/visits",
        json={
            "player_id": player_id,
            "dart1": darts[0],
            "dart2": darts[1],
            "dart3": darts[2],
            "dart_bands": bands,
        },
    )
    assert r.status_code == 201, r.text
    return r.json()


def _play_leg(client: TestClient, match_id: int, winner_id: int) -> dict:
    """Follow the server's throwing order until winner_id checks out."""
    checkout = iter(CHECKOUT_501)
    while True:
        player_id = _state(client, match_id)["current_player_id"]
        darts, bands = next(checkout) if player_id == winner_id else MISSES
        response = _throw(client, match_id, player_id, darts, bands)
        if response["remaining_after"] == 0:
            return response


def _legs(source: dict) -> tuple[int, int]:
    return source["legs_p1"], source["legs_p2"]


def _undo(client: TestClient, match_id: int) -> None:
    assert client.delete(f"/matches/{match_id}/visits/last").status_code == 200


def _tournament_status(client: TestClient, tournament_id: int) -> str:
    return client.get(f"/tournaments/{tournament_id}").json()["status"]


def _mobile(client: TestClient, path: str) -> dict:
    token = create_mobile_token(player_id=1, name="P0")
    return client.get(path, headers={"Authorization": f"Bearer {token}"}).json()


# ---------------------------------------------------------------------------
# Legs
# ---------------------------------------------------------------------------


def test_only_the_final_needs_two_legs(client: TestClient):
    tournament_id, final = _start_final(client)
    legs = {
        m["id"]: m["legs_to_win"]
        for m in client.get(f"/tournaments/{tournament_id}/matches").json()
    }
    assert legs.pop(final["match_id"]) == 2
    assert set(legs.values()) == {1}


def test_first_leg_does_not_finish_the_final(client: TestClient):
    _, final = _start_final(client)
    match_id, p1, p2 = final["match_id"], final["player1_id"], final["player2_id"]

    response = _play_leg(client, match_id, winner_id=p1)
    assert response["leg_finished"] is True
    assert response["match_finished"] is False
    assert response["winner_id"] is None
    assert _legs(response) == (1, 0)

    state = _state(client, match_id)
    assert state["status"] == "in_progress"
    assert (state["current_leg"], state["legs_to_win"]) == (2, 2)
    assert _legs(state) == (1, 0)
    assert (state["remaining_p1"], state["remaining_p2"]) == (501, 501)
    assert (state["visit_count_p1"], state["visit_count_p2"]) == (0, 0)
    assert state["avg_p1"] == pytest.approx(167)  # average of the whole match
    assert state["current_player_id"] == p2  # the start alternates


def test_final_two_nil(client: TestClient):
    _, final = _start_final(client)
    match_id, p1 = final["match_id"], final["player1_id"]
    _play_leg(client, match_id, winner_id=p1)
    response = _play_leg(client, match_id, winner_id=p1)

    assert (response["leg_finished"], response["match_finished"]) == (True, True)
    assert response["winner_id"] == p1
    state = _state(client, match_id)
    assert (state["status"], state["current_leg"]) == ("finished", 2)
    assert _legs(state) == (2, 0)
    assert state["remaining_p1"] == 0


def test_final_goes_to_a_third_leg(client: TestClient):
    _, final = _start_final(client)
    match_id, p1, p2 = final["match_id"], final["player1_id"], final["player2_id"]
    _play_leg(client, match_id, winner_id=p1)
    second = _play_leg(client, match_id, winner_id=p2)
    assert second["match_finished"] is False

    state = _state(client, match_id)
    assert (state["current_leg"], _legs(state)) == (3, (1, 1))
    assert state["current_player_id"] == p1

    third = _play_leg(client, match_id, winner_id=p2)
    assert third["match_finished"] is True
    assert third["winner_id"] == p2
    assert _legs(third) == (1, 2)


def test_single_out_counts_visits_per_leg(client: TestClient):
    _, final = _start_final(client)
    match_id, p1 = final["match_id"], final["player1_id"]
    for _ in range(50):
        player_id = _state(client, match_id)["current_player_id"]
        _throw(client, match_id, player_id, *MISSES)
    assert _state(client, match_id)["single_out_mode"] is True
    _play_leg(client, match_id, winner_id=p1)
    assert _state(client, match_id)["single_out_mode"] is False


# ---------------------------------------------------------------------------
# Undo
# ---------------------------------------------------------------------------


def test_undo_across_a_leg_boundary(client: TestClient):
    _, final = _start_final(client)
    match_id, p1, p2 = final["match_id"], final["player1_id"], final["player2_id"]
    _play_leg(client, match_id, winner_id=p1)
    _throw(client, match_id, p2, *CHECKOUT_501[0])

    _undo(client, match_id)  # first visit of leg 2
    state = _state(client, match_id)
    assert (state["current_leg"], state["current_player_id"]) == (2, p2)
    assert state["remaining_p2"] == 501

    _undo(client, match_id)  # the checkout of leg 1
    state = _state(client, match_id)
    assert (state["current_leg"], state["current_player_id"]) == (1, p1)
    assert _legs(state) == (0, 0)
    assert state["remaining_p1"] == 141


def test_undo_reopens_a_finished_final(client: TestClient):
    _, final = _start_final(client)
    match_id, p1 = final["match_id"], final["player1_id"]
    _play_leg(client, match_id, winner_id=p1)
    _play_leg(client, match_id, winner_id=p1)

    _undo(client, match_id)
    state = _state(client, match_id)
    assert (state["status"], state["current_leg"]) == ("in_progress", 2)
    assert _legs(state) == (1, 0)
    assert client.get(f"/matches/{match_id}").json()["winner_id"] is None


# ---------------------------------------------------------------------------
# Leg score in the brackets, live updates, clone
# ---------------------------------------------------------------------------


def test_brackets_show_the_leg_score_of_the_final_only(client: TestClient):
    tournament_id, final = _start_final(client)
    assert _legs(_bracket(client, tournament_id)["final"]) == (0, 0)
    _play_leg(client, final["match_id"], winner_id=final["player2_id"])

    bracket = _bracket(client, tournament_id)
    assert _legs(bracket["final"]) == (0, 1)
    assert _legs(bracket["third_place"]) == (None, None)
    ko_rounds = _mobile(client, "/mobile/bracket")["ko_rounds"]
    rounds = {r["label"]: r["matches"] for r in ko_rounds}
    assert _legs(rounds["Finale"][0]) == (0, 1)
    assert _legs(rounds["Viertelfinale"][0]) == (None, None)


def test_leg_changes_update_the_brackets_live(client: TestClient, monkeypatch):
    tournament_id, final = _start_final(client)
    sent: list[tuple[int, str]] = []

    async def record(target_id: int, message: dict) -> None:
        sent.append((target_id, message["type"]))

    monkeypatch.setattr(manager, "broadcast_tournament", record)
    _play_leg(client, final["match_id"], winner_id=final["player1_id"])
    assert sent == [(tournament_id, "bracket_update")]
    _undo(client, final["match_id"])
    assert sent == [(tournament_id, "bracket_update")] * 2


def test_clone_keeps_the_legs(client: TestClient):
    tournament_id, final = _start_final(client)
    _play_leg(client, final["match_id"], winner_id=final["player1_id"])
    copy_id = client.post(f"/tournaments/{tournament_id}/clone").json()["id"]
    copied_final = _bracket(client, copy_id)["final"]
    assert _legs(copied_final) == (1, 0)
    assert _state(client, copied_final["match_id"])["current_leg"] == 2


# ---------------------------------------------------------------------------
# End of the tournament
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("final_first", [True, False])
def test_tournament_finishes_after_final_and_third_place(
    client: TestClient, final_first: bool
):
    tournament_id, final = _start_final(client)
    third_place = _bracket(client, tournament_id)["third_place"]

    def play_final():
        for _ in range(2):
            _play_leg(client, final["match_id"], winner_id=final["player1_id"])

    steps = [play_final, lambda: _finish(client, third_place)]
    first, second = steps if final_first else reversed(steps)
    first()
    assert _tournament_status(client, tournament_id) == "ko"
    second()
    assert _tournament_status(client, tournament_id) == "finished"


def test_undo_of_the_final_reopens_the_tournament(client: TestClient):
    tournament_id, final = _start_final(client)
    _finish(client, _bracket(client, tournament_id)["third_place"])
    for _ in range(2):
        _play_leg(client, final["match_id"], winner_id=final["player1_id"])
    assert _tournament_status(client, tournament_id) == "finished"
    _undo(client, final["match_id"])
    assert _tournament_status(client, tournament_id) == "ko"


def test_phones_keep_showing_the_finished_tournament(client: TestClient):
    unfinished_id, _ = _start_final(client)  # older, never finished
    tournament_id = client.post(f"/tournaments/{unfinished_id}/clone").json()["id"]
    final = _bracket(client, tournament_id)["final"]
    _finish(client, _bracket(client, tournament_id)["third_place"])
    for _ in range(2):
        _play_leg(client, final["match_id"], winner_id=final["player1_id"])

    bracket = _mobile(client, "/mobile/bracket")
    assert bracket["tournament_id"] == tournament_id
    assert bracket["ko_rounds"][-1]["matches"][0]["winner_name"] is not None


# ---------------------------------------------------------------------------
# Existing databases
# ---------------------------------------------------------------------------


def test_existing_databases_get_the_leg_columns(monkeypatch):
    async def run() -> tuple:
        engine = create_async_engine(TEST_DB_URL)
        monkeypatch.setattr(app.database, "engine", engine)
        async with engine.begin() as conn:
            await conn.execute(text("CREATE TABLE matches (id INTEGER PRIMARY KEY)"))
            await conn.execute(text("CREATE TABLE visits (id INTEGER PRIMARY KEY)"))
            await conn.execute(text("INSERT INTO matches (id) VALUES (1)"))
            await conn.execute(text("INSERT INTO visits (id) VALUES (1)"))
        await init_db()
        await init_db()  # must be repeatable
        async with engine.connect() as conn:
            legs = await conn.scalar(text("SELECT legs_to_win FROM matches"))
            leg_number = await conn.scalar(text("SELECT leg_number FROM visits"))
        await engine.dispose()
        return legs, leg_number

    assert asyncio.run(run()) == (1, 1)
