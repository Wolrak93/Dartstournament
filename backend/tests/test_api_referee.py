"""API tests for the referee role on phones."""

from __future__ import annotations

import asyncio

import httpx
import pytest
from fastapi.testclient import TestClient

from app.auth import create_mobile_token
from app.main import app

PLAYER_NAMES = [
    "Philipp", "Mike", "Henrik", "Lars", "Joachim", "Jonas", "Janni", "Jens", "Elina",
]


# --- Helpers ---


def _create_player(client: TestClient, name: str) -> int:
    return client.post("/players", json={"name": name}).json()["id"]


def _start(client: TestClient, player_ids: list[int]) -> tuple[int, list[dict]]:
    body = {"player_ids": player_ids, "mode": "fixed"}
    tournament_id = client.post("/tournaments", json=body).json()["id"]
    response = client.post(f"/tournaments/{tournament_id}/start")
    assert response.status_code == 201
    return tournament_id, response.json()


def _setup(client: TestClient) -> tuple[int, list[dict], dict[str, int]]:
    """Start a tournament of nine; returns its ID, the matches and the player IDs."""
    players = {name: _create_player(client, name) for name in PLAYER_NAMES}
    tournament_id, matches = _start(client, list(players.values()))
    return tournament_id, matches, players


def _auth(player_id: int) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_mobile_token(player_id, 'x')}"}


def _sides(match: dict) -> set[int]:
    return {match["player1_id"], match["player2_id"]}


def _match(matches: list[dict], player_id: int, takes_part: bool = False) -> dict:
    return next(m for m in matches if (player_id in _sides(m)) == takes_part)


def _outsiders(match: dict, players: dict[str, int]) -> list[int]:
    """Players who are not in the match, without Joachim."""
    return [
        pid
        for name, pid in players.items()
        if name != "Joachim" and pid not in _sides(match)
    ]


def _open(client: TestClient, match: dict) -> None:
    """The main screen shows the bull throw of the match."""
    assert client.post(f"/matches/{match['id']}/open").status_code == 204


def _volunteer(client: TestClient, match: dict, player_id: int) -> httpx.Response:
    url = f"/mobile/matches/{match['id']}/referee"
    return client.put(url, headers=_auth(player_id))


def _claim(client: TestClient, match: dict, player_id: int) -> httpx.Response:
    """Volunteer for a match that is open on the main screen."""
    _open(client, match)
    return _volunteer(client, match, player_id)


def _hand_back(client: TestClient, match: dict, player_id: int) -> httpx.Response:
    return client.delete(
        f"/mobile/matches/{match['id']}/referee", headers=_auth(player_id)
    )


def _state(client: TestClient, match: dict) -> dict:
    return client.get(f"/matches/{match['id']}/state").json()


def _assert_error(response: httpx.Response, status: int, code: str) -> None:
    assert (response.status_code, response.json().get("code")) == (status, code)


def _referee_match(client: TestClient) -> tuple[dict, int, dict[str, int]]:
    """A match without Joachim that has a referee, who is returned as well."""
    _, matches, players = _setup(client)
    match = _match(matches, players["Joachim"])
    referee = _outsiders(match, players)[0]
    assert _claim(client, match, referee).status_code == 204
    return match, referee, players


def _bull_throw(client: TestClient, match: dict, headers: dict | None = None):
    return client.post(
        f"/matches/{match['id']}/bull-throw",
        json={"winner_id": match["player1_id"]},
        headers=headers,
    )


def _begin(client: TestClient, match: dict, headers: dict | None = None) -> None:
    assert _bull_throw(client, match, headers).status_code == 200
    url = f"/matches/{match['id']}/start"
    assert client.post(url, headers=headers).status_code == 200


def _visit(
    client: TestClient,
    match: dict,
    player_id: int,
    headers: dict | None = None,
    known_visits: int | None = None,
):
    body = {
        "player_id": player_id,
        "dart1": 20,
        "dart2": 20,
        "dart3": 20,
        "dart_bands": ["single"] * 3,
        "known_visits": known_visits,
    }
    return client.post(f"/matches/{match['id']}/visits", json=body, headers=headers)


def _darts(client: TestClient, match: dict, headers: dict, known_visits: int):
    body = {"known_visits": known_visits, "darts": [{"label": "T20", "value": 60}]}
    url = f"/mobile/matches/{match['id']}/darts"
    return client.post(url, json=body, headers=headers)


def _finish(client: TestClient, match: dict) -> None:
    body = {"winner_id": match["player1_id"]}
    response = client.post(f"/matches/{match['id']}/finish", json=body)
    assert response.status_code == 200


def _of_type(events: list, channel: str, event_type: str) -> list[dict]:
    return [data for ch, kind, data in events if (ch, kind) == (channel, event_type)]


# --- Only after the start on the main screen ---


@pytest.mark.parametrize("name", ["Joachim", "somebody else"])
def test_match_has_to_be_opened_on_the_main_screen(client: TestClient, name: str):
    _, matches, players = _setup(client)
    match = _match(matches, players["Joachim"])
    volunteer = players.get(name, _outsiders(match, players)[0])

    def flag() -> bool:
        return _mobile_match(client, match, volunteer, "upcoming")["can_referee"]

    assert flag() is False
    _assert_error(_volunteer(client, match, volunteer), 409, "not_opened")
    assert _state(client, match)["referee_id"] is None

    _open(client, match)
    assert flag() is True
    assert _volunteer(client, match, volunteer).status_code == 204


def test_opening_one_match_does_not_open_the_others(client: TestClient):
    _, matches, players = _setup(client)
    _open(client, matches[0])
    joachim = _auth(players["Joachim"])
    upcoming = client.get("/mobile/matches", headers=joachim).json()["upcoming"]
    assert [m["match_id"] for m in upcoming if m["can_referee"]] == [matches[0]["id"]]


def test_opening_is_announced_once(client: TestClient, events: list):
    _, matches, _ = _setup(client)
    events.clear()
    _open(client, matches[0])
    _open(client, matches[0])
    # The phones load the list again and show the button.
    update = {"tournament_id": matches[0]["tournament_id"]}
    assert events == [("tournament", "matches_update", update)]
    assert _state(client, matches[0])["status"] == "pending"
    assert _state(client, matches[0])["betting_closed"] is False


def test_unknown_match_cannot_be_opened(client: TestClient):
    assert client.post("/matches/999/open").status_code == 404


def test_running_match_needs_no_opening(client: TestClient):
    """E.g. a match of a copied tournament."""
    _, matches, players = _setup(client)
    match = _match(matches, players["Joachim"])
    assert _bull_throw(client, match).status_code == 200
    volunteer = _outsiders(match, players)[0]
    assert _volunteer(client, match, volunteer).status_code == 204


# --- Taking the role ---


def test_first_volunteer_gets_the_role(client: TestClient):
    match, referee, players = _referee_match(client)
    _assert_error(
        _claim(client, match, _outsiders(match, players)[1]), 409, "referee_taken"
    )
    state = _state(client, match)
    name = next(n for n, pid in players.items() if pid == referee)
    assert (state["referee_id"], state["referee_name"]) == (referee, name)
    assert client.get(f"/matches/{match['id']}").json()["referee_id"] == referee


def test_volunteering_twice_is_harmless(client: TestClient):
    match, referee, _ = _referee_match(client)
    assert _claim(client, match, referee).status_code == 204


def test_guest_is_rejected(client: TestClient):
    _, matches, _ = _setup(client)
    body = {"name": "Oma", "pin": "1234"}
    guest = client.post("/mobile/auth/register", json=body).json()["player_id"]
    _assert_error(_claim(client, matches[0], guest), 403, "guest")


def test_player_outside_the_tournament_is_a_guest(client: TestClient):
    _, matches, _ = _setup(client)
    absent = _create_player(client, "Lena")
    _assert_error(_claim(client, matches[0], absent), 403, "guest")


def test_joachim_may_referee_without_taking_part(client: TestClient):
    names = [name for name in PLAYER_NAMES if name != "Joachim"] + ["Lena"]
    _, matches = _start(client, [_create_player(client, name) for name in names])
    joachim = _create_player(client, "Joachim")
    assert _claim(client, matches[0], joachim).status_code == 204


def test_registered_guest_named_joachim_has_no_special_role(client: TestClient):
    names = [name for name in PLAYER_NAMES if name != "Joachim"] + ["Lena"]
    _, matches = _start(client, [_create_player(client, name) for name in names])
    body = {"name": "Joachim", "pin": "1234"}
    guest = client.post("/mobile/auth/register", json=body).json()["player_id"]
    _assert_error(_claim(client, matches[0], guest), 403, "guest")


def test_own_match_is_rejected(client: TestClient):
    _, matches, players = _setup(client)
    match = _match(matches, players["Joachim"])
    _assert_error(_claim(client, match, match["player2_id"]), 403, "own_match")


def test_joachim_may_referee_his_own_match(client: TestClient):
    _, matches, players = _setup(client)
    match = _match(matches, players["Joachim"], takes_part=True)
    assert _claim(client, match, players["Joachim"]).status_code == 204


def test_joachim_takes_over(client: TestClient):
    match, referee, players = _referee_match(client)
    _begin(client, match, _auth(referee))
    assert _claim(client, match, players["Joachim"]).status_code == 204

    p1 = match["player1_id"]
    _assert_error(_visit(client, match, p1, _auth(referee)), 409, "not_referee")
    assert _visit(client, match, p1, _auth(players["Joachim"])).status_code == 201


def test_nobody_takes_over_from_joachim(client: TestClient):
    _, matches, players = _setup(client)
    match = _match(matches, players["Joachim"])
    assert _claim(client, match, players["Joachim"]).status_code == 204
    other = _outsiders(match, players)[0]
    _assert_error(_claim(client, match, other), 409, "referee_taken")


def test_finished_match_needs_no_referee(client: TestClient):
    _, matches, players = _setup(client)
    match = _match(matches, players["Joachim"])
    _begin(client, match)
    _finish(client, match)
    response = _claim(client, match, _outsiders(match, players)[0])
    _assert_error(response, 409, "invalid_match_status")


def test_only_the_active_tournament_counts(client: TestClient):
    _, matches, players = _setup(client)
    _start(client, list(players.values()))
    old = _match(matches, players["Joachim"])
    assert _claim(client, old, players["Joachim"]).status_code == 404


def _second_match(client: TestClient, first: dict, referee: int) -> dict:
    url = f"/tournaments/{first['tournament_id']}/matches"
    return next(
        m
        for m in client.get(url).json()
        if m["id"] != first["id"] and referee not in _sides(m)
    )


def test_only_one_unfinished_match(client: TestClient):
    match, referee, _ = _referee_match(client)
    second = _second_match(client, match, referee)
    _assert_error(_claim(client, second, referee), 409, "other_match")


def test_joachims_previous_match_becomes_free(client: TestClient):
    _, matches, players = _setup(client)
    joachim = players["Joachim"]
    assert _claim(client, matches[0], joachim).status_code == 204
    assert _claim(client, matches[1], joachim).status_code == 204
    assert _state(client, matches[0])["referee_id"] is None
    assert _state(client, matches[1])["referee_id"] == joachim


def test_new_role_ends_the_one_of_a_finished_match(client: TestClient):
    match, referee, _ = _referee_match(client)
    _begin(client, match, _auth(referee))
    _finish(client, match)
    second = _second_match(client, match, referee)
    assert _claim(client, second, referee).status_code == 204
    assert _state(client, match)["referee_id"] is None


# --- Giving the role back ---


def test_hand_back(client: TestClient):
    match, referee, players = _referee_match(client)
    other = _outsiders(match, players)[1]
    _assert_error(_hand_back(client, match, other), 409, "not_referee")
    assert _hand_back(client, match, referee).status_code == 204
    assert _claim(client, match, other).status_code == 204


def test_laptop_takes_over(client: TestClient):
    match, referee, _ = _referee_match(client)
    _begin(client, match, _auth(referee))
    url = f"/matches/{match['id']}/referee"
    assert client.delete(url).status_code == 204
    assert client.delete(url).status_code == 204
    assert _visit(client, match, match["player1_id"]).status_code == 201


def test_laptop_takes_over_unknown_match(client: TestClient):
    assert client.delete("/matches/999/referee").status_code == 404


# --- Who may enter ---


def _entry_attempts(client: TestClient, match: dict, headers: dict | None):
    """Try all four entries; the match has to be in progress with one visit."""
    url = f"/matches/{match['id']}"
    return [
        _bull_throw(client, match, headers),
        client.post(f"{url}/start", headers=headers),
        _visit(client, match, match["player2_id"], headers),
        client.delete(f"{url}/visits/last", headers=headers),
    ]


def test_laptop_is_locked_while_there_is_a_referee(client: TestClient):
    match, referee, _ = _referee_match(client)
    _begin(client, match, _auth(referee))
    _visit(client, match, match["player1_id"], _auth(referee))
    for response in _entry_attempts(client, match, None):
        _assert_error(response, 409, "referee_active")
    assert _state(client, match)["total_visits"] == 1


def test_phone_without_role_is_rejected(client: TestClient):
    _, matches, players = _setup(client)
    match = _match(matches, players["Joachim"])
    _begin(client, match)
    _visit(client, match, match["player1_id"])
    headers = _auth(_outsiders(match, players)[0])
    for response in _entry_attempts(client, match, headers):
        _assert_error(response, 409, "not_referee")
    _assert_error(_darts(client, match, headers, 1), 409, "not_referee")
    assert _state(client, match)["total_visits"] == 1


def test_invalid_token_is_not_treated_as_the_laptop(client: TestClient):
    _, matches, _ = _setup(client)
    response = _bull_throw(client, matches[0], {"Authorization": "Bearer nonsense"})
    assert response.status_code == 401


# --- Unreliable Wi-Fi ---


def test_repeated_visit_counts_once(client: TestClient):
    match, referee, _ = _referee_match(client)
    _begin(client, match, _auth(referee))
    p1 = match["player1_id"]
    assert _visit(client, match, p1, _auth(referee), 0).status_code == 201
    _assert_error(_visit(client, match, p1, _auth(referee), 0), 409, "stale_visit")
    assert _state(client, match)["total_visits"] == 1


def test_repeated_undo_removes_one_visit(client: TestClient):
    match, referee, _ = _referee_match(client)
    headers = _auth(referee)
    _begin(client, match, headers)
    _visit(client, match, match["player1_id"], headers, 0)
    _visit(client, match, match["player2_id"], headers, 1)
    url = f"/matches/{match['id']}/visits/last?known_visits=2"
    assert client.delete(url, headers=headers).status_code == 200
    _assert_error(client.delete(url, headers=headers), 409, "stale_visit")
    assert _state(client, match)["total_visits"] == 1


def test_late_darts_are_rejected(client: TestClient, events: list):
    match, referee, _ = _referee_match(client)
    headers = _auth(referee)
    _begin(client, match, headers)
    _visit(client, match, match["player1_id"], headers, 0)
    _assert_error(_darts(client, match, headers, 0), 409, "stale_visit")
    assert _of_type(events, "match", "darts_pending") == []


def _parallel(*requests: tuple[str, str, dict, dict | None]) -> list[int]:
    """Send requests at the same time; returns the sorted status codes."""

    async def run() -> list[int]:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://t") as c:
            responses = await asyncio.gather(
                *(
                    c.request(method, url, headers=headers, json=body)
                    for method, url, headers, body in requests
                )
            )
        return sorted(r.status_code for r in responses)

    return asyncio.run(run())


def test_only_one_of_several_simultaneous_volunteers_wins(client: TestClient):
    _, matches, players = _setup(client)
    match = _match(matches, players["Joachim"])
    url = f"/mobile/matches/{match['id']}/referee"
    _open(client, match)
    volunteers = _outsiders(match, players)[:4]
    codes = _parallel(*(("PUT", url, _auth(pid), None) for pid in volunteers))
    assert codes == [204, 409, 409, 409]


def test_simultaneous_double_tap_counts_once(client: TestClient):
    match, referee, _ = _referee_match(client)
    _begin(client, match, _auth(referee))
    body = {
        "player_id": match["player1_id"],
        "dart1": 20,
        "dart2": 20,
        "dart3": 20,
        "known_visits": 0,
    }
    request = ("POST", f"/matches/{match['id']}/visits", _auth(referee), body)
    assert _parallel(request, request) == [201, 409]
    assert _state(client, match)["total_visits"] == 1


# --- KO: walk-on first ---


def test_ko_bull_throw_waits_for_the_walk_on(client: TestClient, events: list):
    tournament_id, matches, players = _setup(client)
    for match in matches:
        _begin(client, match)
        _finish(client, match)
    assert client.post(f"/tournaments/{tournament_id}/ko/start").status_code == 201
    all_matches = client.get(f"/tournaments/{tournament_id}/matches").json()
    match = next(m for m in all_matches if m["round_type"] == "ko")
    headers = _auth(players["Joachim"])
    assert _claim(client, match, players["Joachim"]).status_code == 204
    assert _state(client, match)["betting_closed"] is False

    _assert_error(_bull_throw(client, match, headers), 409, "walk_on_pending")
    selection = _select(client, match, headers, match["player1_id"])
    _assert_error(selection, 409, "walk_on_pending")
    events.clear()
    client.post(f"/matches/{match['id']}/close-betting")
    assert _of_type(events, "match", "match_state") == [
        {"match_id": match["id"], "status": "pending"}
    ]
    assert _state(client, match)["betting_closed"] is True
    assert _bull_throw(client, match, headers).status_code == 200


# --- Matches on the phone ---


def _mobile_match(client: TestClient, match: dict, player_id: int, group: str) -> dict:
    data = client.get("/mobile/matches", headers=_auth(player_id)).json()
    return next(m for m in data[group] if m["match_id"] == match["id"])


@pytest.mark.parametrize("group", ["upcoming", "live"])
def test_can_referee_flag(client: TestClient, group: str):
    _, matches, players = _setup(client)
    match = _match(matches, players["Joachim"])
    _open(client, match)
    if group == "live":
        _begin(client, match)
    first, second = _outsiders(match, players)[:2]
    absent = _create_player(client, "Lena")

    def flag(player_id: int) -> bool:
        return _mobile_match(client, match, player_id, group)["can_referee"]

    assert [flag(first), flag(match["player1_id"]), flag(absent)] == [
        True, False, False,
    ]
    _claim(client, match, first)
    view = _mobile_match(client, match, second, group)
    name = next(n for n, pid in players.items() if pid == first)
    assert (view["referee_id"], view["referee_name"]) == (first, name)
    assert [flag(first), flag(second), flag(players["Joachim"])] == [
        False, False, True,
    ]


def test_can_referee_flag_with_another_match(client: TestClient):
    match, referee, _ = _referee_match(client)
    second = _second_match(client, match, referee)
    _open(client, second)
    assert not _mobile_match(client, second, referee, "upcoming")["can_referee"]


# --- Live updates ---


def test_role_changes_are_announced(client: TestClient, events: list):
    match, referee, players = _referee_match(client)
    name = next(n for n, pid in players.items() if pid == referee)
    _hand_back(client, match, referee)
    _claim(client, match, referee)
    client.delete(f"/matches/{match['id']}/referee")

    taken = {
        "match_id": match["id"],
        "referee_id": referee,
        "referee_name": name,
        "released_by": None,
    }
    free = taken | {"referee_id": None, "referee_name": None}
    assert _of_type(events, "match", "referee_update") == [
        taken,
        free | {"released_by": "phone"},
        taken,
        free | {"released_by": "laptop"},
    ]
    assert _of_type(events, "tournament", "referee_update") == [
        {"tournament_id": match["tournament_id"], "match_id": match["id"]}
    ] * 4


def test_ended_previous_role_is_announced(client: TestClient, events: list):
    _, matches, players = _setup(client)
    _claim(client, matches[0], players["Joachim"])
    events.clear()
    _claim(client, matches[1], players["Joachim"])
    changes = _of_type(events, "match", "referee_update")
    assert [(c["match_id"], c["referee_id"], c["released_by"]) for c in changes] == [
        (matches[0]["id"], None, "phone"),
        (matches[1]["id"], players["Joachim"], None),
    ]


def test_only_the_phone_opens_the_match_on_the_laptop(client: TestClient, events: list):
    match, referee, _ = _referee_match(client)
    _bull_throw(client, _second_match(client, match, referee))
    assert _of_type(events, "tournament", "match_opened") == []
    _bull_throw(client, match, _auth(referee))
    assert _of_type(events, "tournament", "match_opened") == [
        {"tournament_id": match["tournament_id"], "match_id": match["id"]}
    ]


def _select(
    client: TestClient,
    match: dict,
    headers: dict,
    best: int | None,
    opponent: int | None = None,
) -> httpx.Response:
    body = {"best_player_id": best, "best_opponent_id": opponent}
    url = f"/mobile/matches/{match['id']}/bull-throw"
    return client.post(url, json=body, headers=headers)


def test_bull_throw_selection_is_shown_live(client: TestClient, events: list):
    match, referee, _ = _referee_match(client)
    headers = _auth(referee)
    p1, p2 = match["player1_id"], match["player2_id"]
    for selection in [(None, None), (p1, None), (p1, p2), (None, None)]:
        assert _select(client, match, headers, *selection).status_code == 204

    assert _of_type(events, "match", "bull_throw_pending") == [
        {"match_id": match["id"], "best_player_id": best, "best_opponent_id": opponent}
        for best, opponent in [(None, None), (p1, None), (p1, p2), (None, None)]
    ]
    # Nothing is decided yet.
    state = _state(client, match)
    assert (state["status"], state["starting_player_id"]) == ("pending", None)
    assert state["betting_closed"] is False


def test_first_selection_opens_the_match_on_the_laptop(
    client: TestClient, events: list
):
    match, referee, _ = _referee_match(client)
    headers = _auth(referee)
    p1, p2 = match["player1_id"], match["player2_id"]
    opened = {"tournament_id": match["tournament_id"], "match_id": match["id"]}

    _select(client, match, headers, None)
    assert _of_type(events, "tournament", "match_opened") == []
    _select(client, match, headers, p1)
    assert _of_type(events, "tournament", "match_opened") == [opened]
    # Whoever leaves the page now is not brought back by every tap.
    _select(client, match, headers, p1, p2)
    assert _of_type(events, "tournament", "match_opened") == [opened]


def test_who_may_send_a_bull_throw_selection(client: TestClient, events: list):
    match, referee, players = _referee_match(client)
    p1 = match["player1_id"]
    other = _auth(_outsiders(match, players)[1])
    _assert_error(_select(client, match, other, p1), 409, "not_referee")
    _begin(client, match, _auth(referee))
    late = _select(client, match, _auth(referee), p1)
    _assert_error(late, 409, "invalid_match_status")
    assert _of_type(events, "match", "bull_throw_pending") == []


def test_laptop_opened_later_gets_the_bull_throw_selection(client: TestClient):
    match, referee, _ = _referee_match(client)
    p1 = match["player1_id"]
    url = f"/ws/match/{match['id']}"

    def selection() -> dict:
        with client.websocket_connect(url) as ws:
            assert ws.receive_json()["type"] == "match_state"
            message = ws.receive_json()
            assert message["type"] == "bull_throw_pending"
            return message["data"]

    empty = {
        "match_id": match["id"],
        "best_player_id": None,
        "best_opponent_id": None,
    }
    assert selection() == empty
    _select(client, match, _auth(referee), p1)
    assert selection() == empty | {"best_player_id": p1}

    # A new referee starts over.
    _hand_back(client, match, referee)
    _claim(client, match, referee)
    assert selection() == empty


def test_visits_name_their_source_and_the_event_totals(
    client: TestClient, events: list
):
    match, referee, _ = _referee_match(client)
    _begin(client, match, _auth(referee))
    _visit(client, match, match["player1_id"], _auth(referee))
    client.delete(f"/matches/{match['id']}/referee")
    _visit(client, match, match["player2_id"])

    updates = _of_type(events, "match", "score_update")
    assert [u["source"] for u in updates] == ["phone", "laptop"]
    # Three times 20: "Gleiche Zahl" once per visit
    totals = [
        [e["tournament_count"] for e in u["special_events"]] for u in updates
    ]
    assert totals == [[1], [2]]


def test_pending_darts_are_forwarded(client: TestClient, events: list):
    match, referee, _ = _referee_match(client)
    _begin(client, match, _auth(referee))
    assert _darts(client, match, _auth(referee), 0).status_code == 204
    assert _of_type(events, "match", "darts_pending") == [
        {"match_id": match["id"], "darts": [{"label": "T20", "value": 60}]}
    ]


@pytest.mark.parametrize(
    "darts",
    [
        [{"label": "T20", "value": 60}] * 4,
        [{"label": "T20", "value": 61}],
        [{"label": "zu lang", "value": 1}],
    ],
)
def test_invalid_pending_darts(client: TestClient, darts: list):
    match, referee, _ = _referee_match(client)
    response = client.post(
        f"/mobile/matches/{match['id']}/darts",
        json={"known_visits": 0, "darts": darts},
        headers=_auth(referee),
    )
    assert response.status_code == 422
