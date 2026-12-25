"""API tests for the KO phase: quarter-finals → semi-finals → final + Rumble."""

from __future__ import annotations

import asyncio
from collections import Counter

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

import app.models  # noqa: F401
from app.auth import create_mobile_token
from app.database import Base, get_db
from app.main import app
from app.models.match import Match
from app.repositories.rumble_repo import delete_tournament_rumble
from app.services.lightning import pair_eliminated_players

TEST_DB_URL = "sqlite+aiosqlite:///:memory:"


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
    app.dependency_overrides[get_db] = override_get_db
    yield TestClient(app)
    app.dependency_overrides.clear()
    loop.run_until_complete(engine.dispose())
    loop.close()


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _start_tournament(
    client: TestClient, count: int, mode: str = "fixed", **options
) -> int:
    ids = [
        client.post("/players", json={"name": f"P{i}"}).json()["id"]
        for i in range(count)
    ]
    body = {"player_ids": ids, "mode": mode, **options}
    tournament_id = client.post("/tournaments", json=body).json()["id"]
    assert client.post(f"/tournaments/{tournament_id}/start").status_code == 201
    return tournament_id


def _start_ko(client: TestClient, count: int = 9) -> int:
    tournament_id = _start_tournament(client, count)
    assert client.post(f"/tournaments/{tournament_id}/ko/start").status_code == 201
    return tournament_id


def _finish(client: TestClient, match: dict, winner_id: int | None = None) -> int:
    """Play a match via referee override; player 1 wins unless stated otherwise."""
    match_id = match.get("match_id") or match["id"]
    winner = winner_id or match["player1_id"]
    throw = {
        "winner_id": match["player1_id"],
        "best_player_id": match["player1_id"],
        "best_opponent_id": match["player2_id"],
    }
    assert client.post(f"/matches/{match_id}/bull-throw", json=throw).status_code == 200
    assert client.post(f"/matches/{match_id}/start").status_code == 200
    r = client.post(f"/matches/{match_id}/finish", json={"winner_id": winner})
    assert r.status_code == 200
    return winner


def _next_round(client: TestClient, tournament_id: int):
    return client.post(f"/tournaments/{tournament_id}/ko/next-round")


def _bracket(client: TestClient, tournament_id: int) -> dict:
    return client.get(f"/tournaments/{tournament_id}/ko/bracket").json()


def _lightning(client: TestClient, tournament_id: int) -> list[dict]:
    return client.get(f"/tournaments/{tournament_id}/lightning").json()["matches"]


def _players(match: dict) -> set[int]:
    return {match["player1_id"], match["player2_id"]}


def _rumble(client: TestClient, tournament_id: int) -> dict | None:
    return client.get(f"/tournaments/{tournament_id}/rumble").json()


def _finish_rumble(client: TestClient, tournament_id: int) -> int:
    """The first player gets 40 and checks out, all others miss; returns the winner."""
    rumble = _rumble(client, tournament_id)
    url = f"/rumbles/{rumble['rumble_id']}"
    assert client.post(f"{url}/start").status_code == 200
    order = [p["player_id"] for p in rumble["players"]]
    for index, player_id in enumerate([*order, order[0]]):
        double_20 = {"dart1": 40, "dart_bands": ["double", "miss", "miss"]}
        body = {"player_id": player_id, "dart1": 0, "dart2": 0, "dart3": 0}
        if index in (0, len(order)):
            body |= double_20
        assert client.post(f"{url}/visits", json=body).status_code == 201
    return order[0]


def _play_to_the_last_round(client: TestClient, tournament_id: int) -> dict:
    """Quarter-finals and semi-finals; returns the bracket."""
    for stage in ("quarter_finals", "semi_finals"):
        for match in _bracket(client, tournament_id)[stage]:
            _finish(client, match)
        assert _next_round(client, tournament_id).status_code == 201
    return _bracket(client, tournament_id)


def _make_legacy(client: TestClient, tournament_id: int) -> dict:
    """Replace the Rumble by a third-place match, as in older tournaments.

    The third-place match was created before the final. Returns the bracket.
    """
    bracket = _bracket(client, tournament_id)
    losers = [
        pid
        for m in bracket["semi_finals"]
        for pid in sorted(_players(m) - {m["winner_id"]})
    ]

    async def change() -> None:
        async for db in app.dependency_overrides[get_db]():
            await delete_tournament_rumble(db, tournament_id)
            first = await db.get(Match, bracket["final"]["match_id"])
            db.add(
                Match(
                    tournament_id=tournament_id,
                    round_type=first.round_type,
                    round_number=3,
                    player1_id=first.player1_id,
                    player2_id=first.player2_id,
                    starting_score_p1=501,
                    starting_score_p2=501,
                    legs_to_win=2,
                )
            )
            first.player1_id, first.player2_id = losers
            first.legs_to_win = 1
            await db.commit()

    asyncio.run(change())
    return _bracket(client, tournament_id)


# ---------------------------------------------------------------------------
# KO progression
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("count", [9, 10, 11, 12, 13])
def test_full_ko_phase(client: TestClient, count: int):
    tournament_id = _start_ko(client, count)
    quarter_finals = _bracket(client, tournament_id)["quarter_finals"]
    qf_winners = [_finish(client, m) for m in quarter_finals]

    r = _next_round(client, tournament_id)
    assert r.status_code == 201
    semi_finals = r.json()["semi_finals"]
    assert [_players(m) for m in semi_finals] == [
        {qf_winners[0], qf_winners[3]},
        {qf_winners[1], qf_winners[2]},
    ]

    sf_winners = [_finish(client, m) for m in semi_finals]
    r = _next_round(client, tournament_id)
    assert r.status_code == 201
    body = r.json()
    assert _players(body["final"]) == set(sf_winners)
    assert body["third_place"] is None
    assert body["final"]["starting_score_p1"] == 501

    # Everybody except the finalists plays the Rumble.
    rumble = _rumble(client, tournament_id)
    assert rumble["status"] == "pending"
    participants = {p["player_id"] for p in rumble["players"]}
    assert len(rumble["players"]) == len(participants) == count - 2
    assert not participants & set(sf_winners)

    # Every player eliminated in the quarter-finals or before has one Lightning match
    # during the semi-finals (odd: one sits out). The last round has none.
    lightning = _lightning(client, tournament_id)
    assert {m["round_number"] for m in lightning} <= {1, 2}
    matches = [m for m in lightning if m["round_number"] == 2]
    participants = [pid for m in matches for pid in sorted(_players(m))]
    assert len(participants) == len(set(participants)) == (count - 4) // 2 * 2
    assert not set(qf_winners) & set(participants)
    pairings = Counter(frozenset(_players(m)) for m in lightning)
    assert max(pairings.values()) == 1  # no rematches


def test_older_tournament_keeps_the_third_place_match(client: TestClient):
    tournament_id = _start_ko(client)
    _play_to_the_last_round(client, tournament_id)
    bracket = _make_legacy(client, tournament_id)
    third_place, final = bracket["third_place"], bracket["final"]
    assert third_place["match_id"] < final["match_id"]
    assert (final["legs_p1"], third_place["legs_p1"]) == (0, None)
    assert _rumble(client, tournament_id) is None

    token = create_mobile_token(player_id=1, name="P")
    headers = {"Authorization": f"Bearer {token}"}
    rounds = client.get("/mobile/bracket", headers=headers).json()["ko_rounds"]
    assert [(r["label"], r["matches"][0]["match_id"]) for r in rounds[2:]] == [
        ("Spiel um Platz 3", third_place["match_id"]),
        ("Finale", final["match_id"]),
    ]
    assert _standing(client, third_place["player1_id"]) == "Im Spiel um Platz 3"

    def status() -> str:
        return client.get(f"/tournaments/{tournament_id}").json()["status"]

    _finish(client, third_place)
    assert status() == "ko"
    _finish(client, final)
    assert status() == "finished"
    assert _standing(client, third_place["player1_id"]) == "Platz 3"
    assert _standing(client, third_place["player2_id"]) == "Platz 4"
    assert _standing(client, final["player1_id"]) == "Turniersieg"


def test_next_round_requires_finished_matches(client: TestClient):
    tournament_id = _start_ko(client)
    for match in _bracket(client, tournament_id)["quarter_finals"][:3]:
        _finish(client, match)
    r = _next_round(client, tournament_id)
    assert r.status_code == 409
    assert r.json()["code"] == "ko_round_not_finished"
    assert _bracket(client, tournament_id)["semi_finals"] == []


def test_next_round_before_ko_and_after_final_round(client: TestClient):
    tournament_id = _start_tournament(client, 9)
    assert _next_round(client, tournament_id).json()["code"] == "ko_not_started"

    client.post(f"/tournaments/{tournament_id}/ko/start")
    for stage in ("quarter_finals", "semi_finals"):
        for match in _bracket(client, tournament_id)[stage]:
            _finish(client, match)
        assert _next_round(client, tournament_id).status_code == 201
    r = _next_round(client, tournament_id)
    assert r.status_code == 409
    assert r.json()["code"] == "ko_complete"


def test_handicap_applies_in_semi_final(client: TestClient):
    """A four-time champion starts 140 points higher against a newcomer."""
    ids = [
        client.post(
            "/players", json={"name": f"P{i}", "championship_count": 4 if i == 0 else 0}
        ).json()["id"]
        for i in range(9)
    ]
    r = client.post("/tournaments", json={"player_ids": ids, "mode": "fixed"})
    tournament_id = r.json()["id"]
    client.post(f"/tournaments/{tournament_id}/start")
    client.post(f"/tournaments/{tournament_id}/ko/start")
    champion = ids[0]
    for match in _bracket(client, tournament_id)["quarter_finals"]:
        _finish(client, match, champion if champion in _players(match) else None)
    semi_finals = _next_round(client, tournament_id).json()["semi_finals"]
    match = next(m for m in semi_finals if champion in _players(m))
    side = "p1" if match["player1_id"] == champion else "p2"
    assert match[f"starting_score_{side}"] == 641


def test_next_round_notifies_subscribers(client: TestClient):
    tournament_id = _start_ko(client)
    for match in _bracket(client, tournament_id)["quarter_finals"]:
        _finish(client, match)
    with client.websocket_connect(f"/ws/tournament/{tournament_id}") as ws:
        ws.receive_json()  # initial standings_update
        _next_round(client, tournament_id)
        ws.send_json({"type": "ping"})  # guarantees a further message
        assert ws.receive_json()["type"] == "bracket_update"


# ---------------------------------------------------------------------------
# Queue, Swiss start and undo
# ---------------------------------------------------------------------------


def _play_swiss_until_ko(client: TestClient, count: int) -> int:
    tournament_id = _start_tournament(client, count, mode="swiss")
    for _ in range(10):  # safety limit
        for match in client.get(f"/tournaments/{tournament_id}/matches/next").json():
            _finish(client, match)
        r = client.post(f"/tournaments/{tournament_id}/next-round")
        assert r.status_code == 201
        if r.json() == []:
            return tournament_id
    raise AssertionError("KO phase was not reached")


def test_swiss_ko_start_creates_lightning_and_queue_shows_all_rounds(
    client: TestClient,
):
    tournament_id = _play_swiss_until_ko(client, 11)
    first_round = _lightning(client, tournament_id)
    assert len(first_round) == 1  # 3 non-qualifiers: one match, one bye

    for match in _bracket(client, tournament_id)["quarter_finals"]:
        _finish(client, match)
    semi_finals = _next_round(client, tournament_id).json()["semi_finals"]

    # The unplayed Lightning match of round 1 must not hide the semi-finals.
    queue = client.get(f"/tournaments/{tournament_id}/matches/next").json()
    queued = {m["id"] for m in queue}
    assert {m["match_id"] for m in semi_finals} <= queued
    assert first_round[0]["match_id"] in queued


@pytest.mark.parametrize("mode", ["fixed", "swiss"])
def test_lightning_is_queued_before_ko_in_every_round(client: TestClient, mode: str):
    tournament_id = _start_tournament(client, 10, mode)
    while client.get(f"/tournaments/{tournament_id}").json()["status"] == "vorrunde":
        for match in client.get(f"/tournaments/{tournament_id}/matches/next").json():
            _finish(client, match)
        step = "ko/start" if mode == "fixed" else "next-round"
        assert client.post(f"/tournaments/{tournament_id}/{step}").status_code == 201

    for expected in ({"lightning", "ko"}, {"lightning", "ko"}, {"ko"}):
        queue = client.get(f"/tournaments/{tournament_id}/matches/next").json()
        types = [m["round_type"] for m in queue]
        assert set(types) == expected
        assert types == sorted(types, reverse=True)  # "lightning" before "ko"
        for match in queue:
            _finish(client, match)
        _next_round(client, tournament_id)


def test_final_is_last_in_queue(client: TestClient):
    # Play the Vorrunde first: its open matches would stay in the queue otherwise.
    tournament_id = _start_tournament(client, 10)
    for match in client.get(f"/tournaments/{tournament_id}/matches").json():
        _finish(client, match)
    assert client.post(f"/tournaments/{tournament_id}/ko/start").status_code == 201
    for stage in ("quarter_finals", "semi_finals"):
        for match in _bracket(client, tournament_id)[stage]:
            _finish(client, match)
        _next_round(client, tournament_id)
    queue = client.get(f"/tournaments/{tournament_id}/matches/next").json()
    final = _bracket(client, tournament_id)["final"]
    assert queue[-1]["id"] == final["match_id"]


def test_undo_blocked_once_next_ko_round_exists(client: TestClient):
    tournament_id = _start_ko(client)
    quarter_finals = _bracket(client, tournament_id)["quarter_finals"]
    first = quarter_finals[0]
    match_id, player_id = first["match_id"], first["player1_id"]
    client.post(f"/matches/{match_id}/bull-throw", json={"winner_id": player_id})
    client.post(f"/matches/{match_id}/start")
    visit = {
        "player_id": player_id,
        "dart1": 20,
        "dart2": 20,
        "dart3": 20,
        "bounce_flags": [False] * 3,
        "robin_hood_flags": [False] * 3,
    }
    for _ in range(2):
        assert client.post(f"/matches/{match_id}/visits", json=visit).status_code == 201
    finish = {"winner_id": player_id}
    client.post(f"/matches/{match_id}/finish", json=finish)

    # Still allowed: the semi-finals do not exist yet.
    assert client.delete(f"/matches/{match_id}/visits/last").status_code == 200
    client.post(f"/matches/{match_id}/finish", json=finish)

    for match in quarter_finals[1:]:
        _finish(client, match)
    assert _next_round(client, tournament_id).status_code == 201
    r = client.delete(f"/matches/{match_id}/visits/last")
    assert r.status_code == 409
    assert r.json()["code"] == "next_ko_round_started"
    assert client.get(f"/matches/{match_id}").json()["status"] == "finished"


# ---------------------------------------------------------------------------
# Tournaments without a Lightning Round
# ---------------------------------------------------------------------------


def _mobile(client: TestClient, path: str) -> dict:
    token = create_mobile_token(player_id=1, name="P")
    r = client.get(f"/mobile/{path}", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200
    return r.json()


@pytest.mark.parametrize("mode", ["fixed", "swiss"])
def test_without_lightning_only_ko_matches_and_the_rumble(
    client: TestClient, mode: str
):
    tournament_id = _start_tournament(client, 13, mode, has_lightning=False)
    while client.get(f"/tournaments/{tournament_id}").json()["status"] == "vorrunde":
        for match in client.get(f"/tournaments/{tournament_id}/matches/next").json():
            _finish(client, match)
        step = "ko/start" if mode == "fixed" else "next-round"
        assert client.post(f"/tournaments/{tournament_id}/{step}").status_code == 201

    for count in (4, 2, 1):  # quarter-finals, semi-finals, final
        queue = client.get(f"/tournaments/{tournament_id}/matches/next").json()
        assert [m["round_type"] for m in queue] == ["ko"] * count
        assert _bracket(client, tournament_id)["lightning_player_ids"] == []
        for match in queue:
            _finish(client, match)
        _next_round(client, tournament_id)

    # Everybody except the finalists still plays the Rumble.
    assert _lightning(client, tournament_id) == []
    assert len(_rumble(client, tournament_id)["players"]) == 11
    _finish_rumble(client, tournament_id)
    tournament = client.get(f"/tournaments/{tournament_id}").json()
    assert tournament["status"] == "finished"


@pytest.mark.parametrize("has_lightning", [True, False])
def test_every_client_learns_about_the_lightning_round(
    client: TestClient, has_lightning: bool
):
    original = _start_tournament(client, 9, has_lightning=has_lightning)
    copy = client.post(f"/tournaments/{original}/clone").json()["id"]
    listed = client.get("/tournaments").json()
    assert {t["id"]: t["has_lightning"] for t in listed} == {
        original: has_lightning,
        copy: has_lightning,
    }
    detail = client.get(f"/tournaments/{copy}").json()
    assert detail["has_lightning"] is has_lightning
    assert _mobile(client, "matches")["has_lightning"] is has_lightning
    assert _mobile(client, "bracket")["has_lightning"] is has_lightning


def test_lightning_round_is_the_default(client: TestClient):
    tournament_id = _start_ko(client, 10)
    detail = client.get(f"/tournaments/{tournament_id}").json()
    assert detail["has_lightning"] is True
    assert len(_lightning(client, tournament_id)) == 1


def test_profile_without_lightning_does_not_mention_it(client: TestClient):
    tournament_id = _start_tournament(client, 9, has_lightning=False)
    client.post(f"/tournaments/{tournament_id}/ko/start")
    quarter_finals = _bracket(client, tournament_id)["quarter_finals"]
    (not_qualified,) = set(range(1, 10)) - set().union(*map(_players, quarter_finals))
    assert _standing(client, not_qualified) == "In der Vorrunde ausgeschieden"


# ---------------------------------------------------------------------------
# Lightning pairing (pure logic)
# ---------------------------------------------------------------------------


def test_pairing_avoids_rematches():
    matches = pair_eliminated_players([1, 2, 3, 4], [(1, 2), (3, 4)], round_number=2)
    pairs = {frozenset((m.player1_id, m.player2_id)) for m in matches}
    assert len(pairs) == 2
    assert not pairs & {frozenset((1, 2)), frozenset((3, 4))}
    assert {m.round_number for m in matches} == {2}


def test_pairing_lets_most_active_player_sit_out():
    matches = pair_eliminated_players([1, 2, 3], [(1, 9), (1, 8), (2, 9)], 3)
    assert [{m.player1_id, m.player2_id} for m in matches] == [{2, 3}]


def test_pairing_allows_unavoidable_rematch_and_small_pools():
    assert len(pair_eliminated_players([1, 2], [(1, 2)], 3)) == 1
    assert pair_eliminated_players([1], [], 1) == []
    assert pair_eliminated_players([], [], 1) == []


# ---------------------------------------------------------------------------
# Current standing on the mobile profile
# ---------------------------------------------------------------------------


def _standing(client: TestClient, player_id: int) -> str | None:
    token = create_mobile_token(player_id=player_id, name="P")
    r = client.get("/mobile/me", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200
    return r.json()["ko_standing"]


def test_profile_standing_follows_the_ko_phase(client: TestClient):
    tournament_id = _start_tournament(client, 9)
    assert _standing(client, 1) is None  # Vorrunde: the page shows the rank

    client.post(f"/tournaments/{tournament_id}/ko/start")
    quarter_finals = _bracket(client, tournament_id)["quarter_finals"]
    in_ko = set().union(*map(_players, quarter_finals))
    assert {_standing(client, pid) for pid in in_ko} == {"Im Viertelfinale"}
    (not_qualified,) = set(range(1, 10)) - in_ko
    assert _standing(client, not_qualified) == "In der Nebenrunde"

    for match in quarter_finals:
        _finish(client, match)
    winner, loser = quarter_finals[0]["player1_id"], quarter_finals[0]["player2_id"]
    # A winner has reached the next round, even before its matches are created.
    assert _standing(client, winner) == "Im Halbfinale"
    assert _standing(client, loser) == "Im Viertelfinale verloren"

    semi_finals = _next_round(client, tournament_id).json()["semi_finals"]
    assert _standing(client, winner) == "Im Halbfinale"
    assert _standing(client, loser) == "Im Viertelfinale verloren"

    for match in semi_finals:
        _finish(client, match)
    assert _standing(client, semi_finals[0]["player1_id"]) == "Im Finale"
    assert _standing(client, semi_finals[0]["player2_id"]) == "Im Halbfinale verloren"

    last_round = _next_round(client, tournament_id).json()
    final = last_round["final"]
    semi_final_loser = semi_finals[0]["player2_id"]
    assert _standing(client, final["player1_id"]) == "Im Finale"
    assert _standing(client, semi_final_loser) == "Im Halbfinale verloren"

    _finish(client, final)
    assert _standing(client, final["player1_id"]) == "Turniersieg"
    assert _standing(client, final["player2_id"]) == "Platz 2"
    assert _standing(client, semi_final_loser) == "Im Halbfinale verloren"
    assert _standing(client, loser) == "Im Viertelfinale verloren"
    assert _standing(client, not_qualified) == "In der Nebenrunde"


def test_profile_names_the_rumble_winner(client: TestClient):
    tid = _start_ko(client)
    _play_to_the_last_round(client, tid)
    bracket = _bracket(client, tid)
    finalists = _players(bracket["final"])
    losers = set().union(*map(_players, bracket["semi_finals"])) - finalists

    def profile(player_id: int) -> dict:
        token = create_mobile_token(player_id=player_id, name="x")
        headers = {"Authorization": f"Bearer {token}"}
        return client.get("/mobile/me", headers=headers).json()

    everybody = [p["player_id"] for p in _rumble(client, tid)["players"]]
    assert not any(profile(pid)["is_rumble_winner"] for pid in everybody)
    winner = _finish_rumble(client, tid)
    everybody += finalists
    assert [pid for pid in everybody if profile(pid)["is_rumble_winner"]] == [winner]
    for player_id in losers:
        assert profile(player_id)["ko_standing"] == "Im Halbfinale verloren"


def test_profile_standing_of_a_spectator(client: TestClient):
    _start_ko(client)
    guest = client.post("/players", json={"name": "Guest"}).json()["id"]
    assert _standing(client, guest) is None
