"""Tests for mobile API: auth, matches, standings, bracket, stats, profile."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

import app.models  # noqa: F401
from app.database import Base, get_db
from app.main import app

TEST_DB_URL = "sqlite+aiosqlite:///:memory:"


@pytest.fixture
def event_loop():
    import asyncio
    loop = asyncio.new_event_loop()
    yield loop
    loop.close()


@pytest.fixture
def client(event_loop):
    engine = create_async_engine(TEST_DB_URL, connect_args={"check_same_thread": False})
    session_factory = async_sessionmaker(
        engine, class_=AsyncSession, expire_on_commit=False
    )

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
    tc = TestClient(app)
    # Attach helpers so tests can seed into the in-memory DB
    tc._event_loop = event_loop
    tc._session_factory = session_factory
    yield tc
    app.dependency_overrides.clear()
    event_loop.run_until_complete(teardown())


# --- JWT utility tests ---

def test_create_and_verify_token():
    from app.auth import create_mobile_token, verify_mobile_token
    token = create_mobile_token(player_id=7, name="Lars")
    payload = verify_mobile_token(token)
    assert payload is not None
    assert payload["sub"] == "7"
    assert payload["name"] == "Lars"


def test_verify_invalid_token_returns_none():
    from app.auth import verify_mobile_token
    assert verify_mobile_token("not.a.token") is None


def test_verify_token_with_non_int_sub_is_valid_jwt_but_rejected_by_dependency():
    """A JWT with sub='not-a-number' passes verify_mobile_token (valid signature)
    but get_current_player must catch the ValueError and raise 401.
    Full dependency path is tested in test_mobile_endpoints.py (TODO 22).
    """
    # Manually craft a token with non-int sub using same secret/algorithm
    import os

    import jwt as pyjwt

    from app.auth import verify_mobile_token
    secret = os.getenv("MOBILE_JWT_SECRET", "backsberger-open-dev-secret-key-2024")
    bad_token = pyjwt.encode(
        {"sub": "not-a-number", "name": "x"}, secret, algorithm="HS256"
    )
    payload = verify_mobile_token(bad_token)
    # Token is cryptographically valid, so verify_mobile_token returns the dict
    assert payload is not None
    assert payload["sub"] == "not-a-number"
    # Attempting int() on it raises ValueError — get_current_player catches this as 401
    with pytest.raises(ValueError):
        int(payload["sub"])


# TODO (task 22, feature/mobile-backend-endpoints): add tests for
# get_current_player failure paths (missing 'sub', non-int 'sub', player not found)
# via a real protected endpoint in test_mobile_endpoints.py.


# --- Auth endpoint tests ---

def test_mobile_login_success(client: TestClient):
    from app.models.player import Player

    async def seed():
        async with client._session_factory() as db:
            db.add(Player(name="Lars", pin="1234"))
            await db.commit()

    client._event_loop.run_until_complete(seed())

    resp = client.post("/mobile/auth/login", json={"player_id": 1, "pin": "1234"})
    assert resp.status_code == 200
    body = resp.json()
    assert "token" in body
    assert body["name"] == "Lars"


def test_mobile_login_wrong_pin(client: TestClient):
    from app.models.player import Player

    async def seed():
        async with client._session_factory() as db:
            db.add(Player(name="Mike", pin="5678"))
            await db.commit()

    client._event_loop.run_until_complete(seed())

    resp = client.post("/mobile/auth/login", json={"player_id": 1, "pin": "0000"})
    assert resp.status_code == 401


# --- GET /mobile/matches ---

def test_mobile_matches_no_active_tournament(client: TestClient):
    from app.auth import create_mobile_token
    from app.models.player import Player

    async def seed():
        async with client._session_factory() as db:
            db.add(Player(name="Lars", pin="1234"))
            await db.commit()

    client._event_loop.run_until_complete(seed())

    token = create_mobile_token(player_id=1, name="Lars")
    resp = client.get("/mobile/matches", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["tournament_id"] is None
    assert body["live"] == []
    assert body["upcoming"] == []
    assert body["completed"] == []


def _seed_matches(client: TestClient, tournaments: int = 1, **match_fields) -> dict:
    """Seed 4 players and one match per tournament; return GET /mobile/matches."""
    from app.auth import create_mobile_token
    from app.models.match import Match, RoundType
    from app.models.player import Player
    from app.models.tournament import Tournament, TournamentStatus

    async def seed():
        async with client._session_factory() as db:
            db.add_all([Player(name=n) for n in ("Lars", "Mike", "Jens", "Lena")])
            for tournament_id in range(1, tournaments + 1):
                db.add(Tournament(player_count=10, status=TournamentStatus.vorrunde))
                await db.flush()
                db.add(
                    Match(
                        tournament_id=tournament_id,
                        round_type=RoundType.vorrunde,
                        round_number=1,
                        player1_id=1,
                        player2_id=2,
                        starting_score_p1=301,
                        starting_score_p2=301,
                        **match_fields,
                    )
                )
            await db.commit()

    client._event_loop.run_until_complete(seed())
    token = create_mobile_token(player_id=1, name="Lars")
    resp = client.get("/mobile/matches", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200
    return resp.json()


def test_mobile_matches_uses_newest_tournament(client: TestClient):
    """Older tournaments never reach 'finished', so the newest one must win."""
    body = _seed_matches(client, tournaments=2)
    assert body["tournament_id"] == 2


def test_mobile_matches_singles_has_no_partners(client: TestClient):
    match = _seed_matches(client)["upcoming"][0]
    assert match["player1_name"] == "Lars"
    assert match["player3_name"] is None
    assert match["player4_name"] is None


@pytest.mark.parametrize(
    ("status", "section"),
    [("in_progress", "live"), ("pending", "upcoming"), ("finished", "completed")],
)
def test_mobile_matches_doubles_includes_partners(
    client: TestClient, status: str, section: str
):
    """Doubles: player1 + player3 play against player2 + player4."""
    from app.models.match import MatchStatus

    match = _seed_matches(
        client,
        player3_id=3,
        player4_id=4,
        status=MatchStatus(status),
        winner_id=2 if status == "finished" else None,
    )[section][0]
    assert match["player3_name"] == "Jens"
    assert match["player4_name"] == "Lena"
    if section == "live":
        assert (match["player3_id"], match["player4_id"]) == (3, 4)
    if section == "completed":
        assert match["winner_name"] == "Mike & Lena"


# --- GET /mobile/standings ---

def test_mobile_standings_no_active_tournament(client: TestClient):
    from app.auth import create_mobile_token
    from app.models.player import Player

    async def seed():
        async with client._session_factory() as db:
            db.add(Player(name="Lars", pin="1234"))
            await db.commit()

    client._event_loop.run_until_complete(seed())

    token = create_mobile_token(player_id=1, name="Lars")
    resp = client.get("/mobile/standings", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["tournament_id"] is None
    assert body["entries"] == []
    assert body["phase"] == "none"


def _seed_tournament(client: TestClient, players: list[dict], matches: list[dict]):
    """Seed a KO-phase tournament. Players get the names P1, P2, … (IDs 1, 2, …)."""
    from app.models.match import Match, MatchStatus
    from app.models.player import Player
    from app.models.tournament import Tournament, TournamentPlayer, TournamentStatus

    async def seed():
        async with client._session_factory() as db:
            db.add(Tournament(player_count=len(players), status=TournamentStatus.ko))
            db.add_all([Player(name=f"P{i}") for i in range(1, len(players) + 1)])
            await db.flush()
            for pid, fields in enumerate(players, start=1):
                db.add(TournamentPlayer(tournament_id=1, player_id=pid, **fields))
            for fields in matches:
                done = fields.get("winner_id") is not None
                db.add(
                    Match(
                        tournament_id=1,
                        starting_score_p1=301,
                        starting_score_p2=301,
                        status=MatchStatus.finished if done else MatchStatus.pending,
                        **fields,
                    )
                )
            await db.commit()

    client._event_loop.run_until_complete(seed())


def _get_as_p1(client: TestClient, path: str) -> dict:
    from app.auth import create_mobile_token

    token = create_mobile_token(player_id=1, name="P1")
    resp = client.get(path, headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200
    return resp.json()


def _match(round_type: str, round_number: int, p1: int, p2: int, winner=None) -> dict:
    from app.models.match import RoundType

    return {
        "round_type": RoundType(round_type),
        "round_number": round_number,
        "player1_id": p1,
        "player2_id": p2,
        "winner_id": winner,
    }


def test_mobile_standings_match_main_screen(client: TestClient):
    """Same ranking and numbers as the referee's standings table."""
    players = [
        {"reg_points": 3.0, "avg_score": 40.0, "bonus_points": 0},
        {"reg_points": 3.0, "avg_score": 60.0, "bonus_points": 0},  # avg decides
        *[{"reg_points": 2.0, "avg_score": 50.0 - i} for i in range(4)],
        {"reg_points": 1.0, "avg_score": 50.0, "bonus_points": 10},
        {"reg_points": 0.0, "avg_score": 30.0, "bonus_points": 500},  # bonus decides
        {"reg_points": 0.0, "avg_score": 20.0, "bonus_points": 5},
    ]
    matches = [
        _match("vorrunde", 1, 1, 2, winner=1),
        _match("ko", 1, 1, 2, winner=2),  # must not count towards W/L
    ]
    _seed_tournament(client, players, matches)

    entries = _get_as_p1(client, "/mobile/standings")["entries"]
    main = client.get("/tournaments/1/standings").json()

    assert [e["player_id"] for e in entries] == [2, 1, 3, 4, 5, 6, 8, 7, 9]
    for mobile_entry, main_entry in zip(entries, main, strict=True):
        assert mobile_entry["rank"] == main_entry["rank"]
        assert mobile_entry["player_id"] == main_entry["player_id"]
        assert mobile_entry["total_points"] == main_entry["total_points"]
        assert mobile_entry["wins"] == main_entry["wins"]
    assert [e["ko_qualified"] for e in entries] == [True] * 8 + [False]
    p1 = entries[1]
    assert (p1["name"], p1["wins"], p1["losses"]) == ("P1", 1, 0)
    assert p1["total_points"] == pytest.approx(3.4)


# --- GET /mobile/bracket ---

def test_mobile_bracket_empty_before_ko(client: TestClient):
    _seed_tournament(client, [{}] * 2, [_match("vorrunde", 1, 1, 2)])
    assert _get_as_p1(client, "/mobile/bracket")["ko_rounds"] == []


def test_mobile_bracket_shows_open_slots_for_later_rounds(client: TestClient):
    quarter_finals = [
        _match("ko", 1, 1, 8, winner=1),
        *[_match("ko", 1, n, 9 - n) for n in (2, 3, 4)],
    ]
    _seed_tournament(client, [{}] * 8, quarter_finals)

    rounds = _get_as_p1(client, "/mobile/bracket")["ko_rounds"]
    assert [(r["label"], len(r["matches"])) for r in rounds] == [
        ("Viertelfinale", 4),
        ("Halbfinale", 2),
        ("Finale", 1),
    ]
    assert rounds[0]["matches"][0]["winner_name"] == "P1"
    open_slot = rounds[1]["matches"][0]
    assert open_slot["match_id"] is None
    assert open_slot["player1_name"] is None
    assert open_slot["is_completed"] is False


def test_final_is_labelled_correctly(client: TestClient):
    """The Rumble is no match, so the final is the only match of round 3."""
    matches = [_match("ko", 1, 1, 2), _match("ko", 3, 1, 2, winner=2)]
    _seed_tournament(client, [{}] * 4, matches)
    rounds = _get_as_p1(client, "/mobile/bracket")["ko_rounds"]
    assert [r["label"] for r in rounds] == ["Viertelfinale", "Halbfinale", "Finale"]
    main = client.get("/tournaments/1/ko/bracket").json()
    assert main["third_place"] is None
    assert rounds[-1]["matches"][0]["match_id"] == main["final"]["match_id"]
    assert rounds[-1]["matches"][0]["winner_name"] == "P2"


def test_mobile_bracket_final_matches_main_screen(client: TestClient):
    """In older tournaments, the third-place match comes before the final."""
    _seed_tournament(
        client,
        [{}] * 4,
        [
            _match("ko", 1, 1, 2),
            _match("ko", 3, 3, 4, winner=3),
            _match("ko", 3, 1, 2, winner=2),
        ],
    )
    rounds = {
        r["label"]: r["matches"][0]
        for r in _get_as_p1(client, "/mobile/bracket")["ko_rounds"]
    }
    main = client.get("/tournaments/1/ko/bracket").json()
    assert rounds["Finale"]["match_id"] == main["final"]["match_id"]
    assert rounds["Finale"]["winner_name"] == "P2"
    assert rounds["Spiel um Platz 3"]["match_id"] == main["third_place"]["match_id"]


def test_mobile_bracket_no_active_tournament(client: TestClient):
    from app.auth import create_mobile_token
    from app.models.player import Player

    async def seed():
        async with client._session_factory() as db:
            db.add(Player(name="Lars", pin="1234"))
            await db.commit()

    client._event_loop.run_until_complete(seed())

    token = create_mobile_token(player_id=1, name="Lars")
    resp = client.get("/mobile/bracket", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["tournament_id"] is None
    assert body["ko_rounds"] == []
    assert body["nebenrunde"] == []


# --- GET /mobile/stats ---

def test_mobile_stats_no_active_tournament(client: TestClient):
    from app.auth import create_mobile_token
    from app.models.player import Player

    async def seed():
        async with client._session_factory() as db:
            db.add(Player(name="Lars", pin="1234"))
            await db.commit()

    client._event_loop.run_until_complete(seed())

    token = create_mobile_token(player_id=1, name="Lars")
    resp = client.get("/mobile/stats", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["tournament_id"] is None
    assert body["players"] == []
    assert body["totals"] == {}


# --- GET /mobile/me ---

def test_mobile_me_returns_player_data(client: TestClient):
    from app.auth import create_mobile_token
    from app.models.player import Player as PlayerModel

    async def seed():
        async with client._session_factory() as db:
            db.add(PlayerModel(name="Lars", pin="1234"))
            await db.commit()

    client._event_loop.run_until_complete(seed())

    token = create_mobile_token(player_id=1, name="Lars")
    resp = client.get("/mobile/me", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["name"] == "Lars"
    assert body["player_id"] == 1
    assert body["rank"] is None  # no active tournament


# --- Statistics and profile with a running tournament ---

def _seed_statistics(client: TestClient) -> None:
    """9 players; a doubles Vorrunde match, a KO match and one that still runs."""
    from app.models.match import Match, MatchStatus, Visit
    from app.models.special_event import EventType, SpecialEvent

    # P1 has the best average, but P2 more points; P9 profits from bonus points.
    players = [
        {"reg_points": 1.0, "avg_score": 90.0, "bonus_points": 5},
        {"reg_points": 2.0, "avg_score": 40.0, "bonus_points": 0},
        {"reg_points": 1.0, "avg_score": 80.0, "bonus_points": 0},
        *[{"reg_points": 1.0, "avg_score": 70.0 - i} for i in range(5)],
        {"reg_points": 0.0, "avg_score": 10.0, "bonus_points": 99},
    ]
    doubles = _match("vorrunde", 1, 3, 2, winner=3) | {"player3_id": 1, "player4_id": 4}
    _seed_tournament(client, players, [doubles, _match("ko", 1, 1, 2, winner=2)])

    async def seed():
        async with client._session_factory() as db:
            running = Match(
                tournament_id=1,
                starting_score_p1=501,
                starting_score_p2=501,
                status=MatchStatus.in_progress,
                **_match("ko", 1, 1, 3),
            )
            db.add(running)
            await db.flush()
            # (match, player, total, bust, events)
            for number, (match_id, player_id, total, bust, events) in enumerate(
                [
                    (1, 1, 100, False, {EventType.TRIPEL_20: 2}),
                    (1, 1, 60, False, {EventType.TRIPEL_20: 1}),
                    (2, 1, 20, False, {EventType.GEWORFEN_180: 1}),
                    (2, 1, 0, True, {EventType.BUST: 1}),
                    (2, 2, 45, False, {EventType.TRIPEL_20: 1}),
                    (running.id, 1, 180, False, {EventType.GEWORFEN_180: 1}),
                ],
                start=1,
            ):
                visit = Visit(
                    match_id=match_id,
                    player_id=player_id,
                    visit_number=number,
                    dart1=0,
                    dart2=0,
                    dart3=0,
                    total=total,
                    is_bust=bust,
                )
                db.add(visit)
                await db.flush()
                for event_type, count in events.items():
                    db.add(
                        SpecialEvent(
                            visit_id=visit.id,
                            player_id=player_id,
                            event_type=event_type,
                            count=count,
                        )
                    )
            await db.commit()

    client._event_loop.run_until_complete(seed())


def test_mobile_stats_cover_the_whole_tournament(client: TestClient):
    _seed_statistics(client)
    body = _get_as_p1(client, "/mobile/stats")

    assert body["tournament_id"] == 1
    # The count column holds several hits of one visit.
    assert body["totals"] == {"tripel_20": 4, "180_geworfen": 2, "bust": 1}
    stats = {p["name"]: p for p in body["players"]}
    assert len(stats) == 9
    assert stats["P1"]["event_counts"] == {
        "tripel_20": 3, "180_geworfen": 2, "bust": 1,
    }
    assert stats["P2"]["event_counts"] == {"tripel_20": 1}
    # Average as in the standings (no busts), over all finished matches.
    assert stats["P1"]["avg_score"] == pytest.approx(60)
    assert stats["P2"]["avg_score"] == pytest.approx(45)
    assert stats["P5"]["avg_score"] == 0
    assert [p["name"] for p in body["players"]][:2] == ["P1", "P2"]


def test_mobile_me_matches_standings_and_statistics(client: TestClient):
    _seed_statistics(client)
    me = _get_as_p1(client, "/mobile/me")
    main = {e["player_id"]: e for e in client.get("/tournaments/1/standings").json()}
    stats = {p["name"]: p for p in _get_as_p1(client, "/mobile/stats")["players"]}["P1"]

    assert me["tournament_id"] == 1
    assert me["rank"] == main[1]["rank"] == 2
    assert me["total_points"] == pytest.approx(main[1]["total_points"])
    assert me["bonus_points"] == 5
    # One doubles win (winner_id is the partner), one lost KO match.
    assert (me["wins"], me["losses"]) == (1, 1) == (stats["wins"], stats["losses"])
    assert me["avg_score"] == pytest.approx(stats["avg_score"]) == pytest.approx(60)
    assert me["count_180"] == 2


def test_mobile_me_without_participation(client: TestClient):
    from app.auth import create_mobile_token
    from app.models.player import Player

    _seed_statistics(client)

    async def seed():
        async with client._session_factory() as db:
            db.add(Player(name="Guest"))
            await db.commit()

    client._event_loop.run_until_complete(seed())
    token = create_mobile_token(player_id=10, name="Guest")
    resp = client.get("/mobile/me", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200
    body = resp.json()
    assert (body["tournament_id"], body["rank"], body["wins"]) == (1, None, 0)


# --- POST /mobile/auth/register ---


def _register(client: TestClient, name: str, pin: str = "4711"):
    return client.post("/mobile/auth/register", json={"name": name, "pin": pin})


def test_register_creates_spectator_who_can_log_in(client: TestClient):
    resp = _register(client, "  Anna ")
    assert resp.status_code == 201
    body = resp.json()
    assert body["name"] == "Anna"

    me = client.get("/mobile/me", headers={"Authorization": f"Bearer {body['token']}"})
    assert me.json()["name"] == "Anna"

    login = {"player_id": body["player_id"], "pin": "4711"}
    assert client.post("/mobile/auth/login", json=login).status_code == 200

    players = client.get("/players").json()
    assert [(p["name"], p["is_spectator"]) for p in players] == [("Anna", True)]


def test_register_rejects_taken_name(client: TestClient):
    client.post("/players", json={"name": "Jörg"})
    resp = _register(client, " JÖRG ")
    assert resp.status_code == 409
    assert resp.json()["code"] == "name_taken"


@pytest.mark.parametrize(
    ("name", "pin"), [("Anna", "123"), ("Anna", "12a4"), ("   ", "1234")]
)
def test_register_validates_input(client: TestClient, name: str, pin: str):
    assert _register(client, name, pin).status_code == 422


def test_regular_players_are_no_spectators(client: TestClient):
    created = client.post("/players", json={"name": "Lars"}).json()
    assert created["is_spectator"] is False
