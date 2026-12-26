"""API tests for throw profiles and the personal checkout suggestions."""

from __future__ import annotations

import asyncio

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

import app.models  # noqa: F401
from app.auth import create_mobile_token
from app.database import Base, get_db
from app.main import app as fastapi_app
from app.services import checkout_plans
from tests.test_api_ko_progression import _lightning, _start_ko

TEST_DB_URL = "sqlite+aiosqlite:///:memory:"
PATH = "/mobile/throw-profile"
PROFILE = {"sigma": 25, "strong_sigma": 12, "strong_fields": ["D16"]}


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


def _auth(player_id: int) -> dict[str, str]:
    token = create_mobile_token(player_id=player_id, name="Test")
    return {"Authorization": f"Bearer {token}"}


def _create_player(client: TestClient, name: str = "Lars") -> int:
    return client.post("/players", json={"name": name}).json()["id"]


def _save(client: TestClient, player_id: int, **changes) -> None:
    response = client.put(PATH, json=PROFILE | changes, headers=_auth(player_id))
    assert response.status_code == 204, response.text


def _start_match(client: TestClient, player_count: int) -> dict:
    """Start the first Vorrunde match; player 1 throws first."""
    ids = [_create_player(client, f"P{i}") for i in range(player_count)]
    body = {"player_ids": ids, "mode": "fixed"}
    tournament_id = client.post("/tournaments", json=body).json()["id"]
    match = client.post(f"/tournaments/{tournament_id}/start").json()[0]
    _begin(client, match["id"], match)
    return match


def _begin(client: TestClient, match_id: int, match: dict) -> None:
    throw = {
        "winner_id": match["player1_id"],
        "best_player_id": match["player1_id"],
        "best_opponent_id": match["player2_id"],
    }
    assert client.post(f"/matches/{match_id}/bull-throw", json=throw).status_code == 200
    assert client.post(f"/matches/{match_id}/start").status_code == 200


def _throw(client: TestClient, match_id: int, player_id: int, *darts: int) -> None:
    body = {"player_id": player_id} | {f"dart{i}": d for i, d in enumerate(darts, 1)}
    assert client.post(f"/matches/{match_id}/visits", json=body).status_code == 201


def _state(client: TestClient, match_id: int) -> dict:
    return client.get(f"/matches/{match_id}/state").json()


def _match_with_40_left(client: TestClient) -> dict:
    """Singles match: player 1 is next and has 40 left."""
    match = _start_match(client, 9)
    for darts in ((60, 60, 60), (60, 20, 1)):
        _throw(client, match["id"], match["player1_id"], *darts)
        _throw(client, match["id"], match["player2_id"], 0, 0, 0)
    return match


# ---------------------------------------------------------------------------
# Profile
# ---------------------------------------------------------------------------


def test_profile_life_cycle(client: TestClient):
    player_id = _create_player(client)
    headers = _auth(player_id)
    assert client.get(PATH, headers=headers).json() is None

    _save(client, player_id)
    assert client.get(PATH, headers=headers).json() == PROFILE

    _save(client, player_id, sigma=40, strong_fields=["20", "T20", "Bull"])
    changed = client.get(PATH, headers=headers).json()
    assert changed["sigma"] == 40
    assert changed["strong_fields"] == ["20", "T20", "Bull"]

    # Deleting twice is harmless.
    for _ in range(2):
        assert client.delete(PATH, headers=headers).status_code == 204
    assert client.get(PATH, headers=headers).json() is None


def test_profiles_are_separate(client: TestClient):
    lars, mike = _create_player(client, "Lars"), _create_player(client, "Mike")
    _save(client, lars)
    assert client.get(PATH, headers=_auth(mike)).json() is None


@pytest.mark.parametrize(
    "changes",
    [
        {"sigma": 61},
        {"strong_sigma": 9},
        {"sigma": 20, "strong_sigma": 21},
        {"strong_fields": ["D21"]},
        {"strong_fields": ["BE"]},
        {"strong_fields": ["D16", "D16"]},
    ],
)
def test_invalid_profiles_are_rejected(client: TestClient, changes: dict):
    headers = _auth(_create_player(client))
    response = client.put(PATH, json=PROFILE | changes, headers=headers)
    assert response.status_code == 422


def test_login_is_required(client: TestClient):
    assert client.get(PATH).status_code in (401, 403)


def test_spectators_have_no_profile(client: TestClient):
    body = {"name": "Anna", "pin": "4711"}
    guest = client.post("/mobile/auth/register", json=body).json()
    headers = {"Authorization": f"Bearer {guest['token']}"}
    assert client.get(PATH, headers=headers).status_code == 403
    assert client.put(PATH, json=PROFILE, headers=headers).status_code == 403
    assert client.delete(PATH, headers=headers).status_code == 403
    assert client.get("/mobile/me", headers=headers).json()["is_spectator"] is True


def test_failed_calculation_keeps_the_old_profile(client: TestClient, monkeypatch):
    player_id = _create_player(client)
    _save(client, player_id)

    def fail(_values):
        raise RuntimeError("broken")

    monkeypatch.setattr(checkout_plans, "_solve_profile", fail)
    response = client.put(PATH, json=PROFILE | {"sigma": 30}, headers=_auth(player_id))
    assert response.status_code == 500
    assert response.json()["code"] == "calculation_failed"
    assert client.get(PATH, headers=_auth(player_id)).json() == PROFILE


# ---------------------------------------------------------------------------
# Match state
# ---------------------------------------------------------------------------


def test_without_profile_a_spread_of_35_mm_is_used(client: TestClient):
    match = _start_match(client, 9)
    _throw(client, match["id"], match["player1_id"], 60, 60, 60)
    _throw(client, match["id"], match["player2_id"], 0, 0, 0)
    standard = _state(client, match["id"])
    assert standard["remaining_p1"] == 121
    # The table says "T20 T11 D14".
    assert standard["checkout_suggestion"]["text"] == "T7 T7 T19 → Rest 22"
    assert standard["checkout_plan"]["2"]["100"] == "T7 T19 → Rest 22"
    assert standard["finish_plan"]["3"] == {"121": "T17 20 BE"}
    assert standard["finish_plan"]["2"]["100"] == "T20 D20"

    _save(client, match["player1_id"], sigma=35, strong_sigma=35, strong_fields=[])
    assert _state(client, match["id"]) == standard


def test_profile_changes_the_suggestion_of_a_running_match(client: TestClient):
    match = _match_with_40_left(client)
    _save(client, match["player1_id"])
    state = _state(client, match["id"])
    assert state["checkout_suggestion"] == {
        "darts": ["8", "D16"],
        "is_finish": True,
        "leave": 0,
        "text": "8 D16",
    }
    # Darts left → remaining score → text
    assert state["checkout_plan"]["2"]["32"] == "D16"
    assert state["checkout_plan"]["1"]["40"] == "8 → Rest 32"
    assert "1" not in state["checkout_plan"]["1"]

    client.delete(PATH, headers=_auth(match["player1_id"]))
    assert _state(client, match["id"])["checkout_suggestion"]["text"] == "D20"


def test_finish_is_only_sent_if_it_differs(client: TestClient):
    match = _match_with_40_left(client)
    state = _state(client, match["id"])
    assert state["checkout_suggestion"]["text"] == "D20"
    assert "3" not in state["finish_plan"]
    for darts_left in ("1", "2"):
        for score, text in state["finish_plan"][darts_left].items():
            assert "Rest" not in text
            assert text != state["checkout_plan"][darts_left][score]


def test_finish_uses_the_profile(client: TestClient):
    match = _match_with_40_left(client)
    before = _state(client, match["id"])["finish_plan"]
    _save(client, match["player1_id"])
    assert _state(client, match["id"])["finish_plan"] != before


def test_first_dart_above_230_leads_to_a_plan(client: TestClient):
    match = _start_match(client, 9)
    _save(client, match["player1_id"])
    _throw(client, match["id"], match["player1_id"], 20, 20, 11)
    _throw(client, match["id"], match["player2_id"], 0, 0, 0)
    state = _state(client, match["id"])
    assert state["remaining_p1"] == 250
    assert state["checkout_suggestion"] is None
    assert state["checkout_plan"]["2"]["190"] == "T19 T19 → Rest 76"
    assert state["finish_plan"] == {"1": {}, "2": {}}


def test_doubles_use_the_profile_of_the_thrower(client: TestClient):
    match = _start_match(client, 10)
    assert match["player3_id"] is not None
    _save(client, match["player1_id"], strong_fields=[])
    _save(client, match["player3_id"])
    order = [match[f"player{i}_id"] for i in (1, 2, 3, 4)]
    plans = {}
    for _ in range(4):
        state = _state(client, match["id"])
        thrower = state["current_player_id"]
        plans[thrower] = state["checkout_plan"]
        _throw(client, match["id"], thrower, 0, 0, 0)
    assert set(plans) == set(order)
    # The opponents have no profile: both get the standard suggestions.
    standard = plans[match["player2_id"]]
    assert plans[match["player4_id"]] == standard
    assert plans[match["player1_id"]] != standard
    assert plans[match["player3_id"]] != standard


def test_lightning_round_uses_single_out(client: TestClient):
    tournament_id = _start_ko(client, 11)
    match = _lightning(client, tournament_id)[0]
    match_id = match.get("match_id") or match["id"]
    _begin(client, match_id, match)
    _save(client, match["player1_id"], strong_fields=[])
    _throw(client, match_id, match["player1_id"], 60, 60, 60)
    _throw(client, match_id, match["player2_id"], 0, 0, 0)
    _throw(client, match_id, match["player1_id"], 60, 20, 16)
    _throw(client, match_id, match["player2_id"], 0, 0, 0)
    state = _state(client, match_id)
    assert (state["remaining_p1"], state["single_out_mode"]) == (25, True)
    assert state["checkout_suggestion"]["text"] == "B"


@pytest.mark.parametrize("has_profile", [True, False])
def test_failed_calculation_falls_back_to_the_table(
    client: TestClient, monkeypatch, has_profile: bool
):
    match = _match_with_40_left(client)
    if has_profile:
        _save(client, match["player1_id"])

    async def fail(*_args):
        raise RuntimeError("broken")

    monkeypatch.setattr("app.routers.entry.suggest_visit", fail)
    state = _state(client, match["id"])
    assert state["checkout_suggestion"]["text"] == "D20"
    assert state["checkout_plan"] is None
    assert state["finish_plan"] == {}
