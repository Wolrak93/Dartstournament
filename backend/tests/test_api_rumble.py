"""API tests for the Rumble."""

from __future__ import annotations

import asyncio
import random

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from test_api_referee import (
    _assert_error,
    _auth,
    _begin,
    _claim,
    _create_player,
    _finish,
    _match,
    _of_type,
    _outsiders,
    _setup,
    _state,
)

from app.database import get_db
from app.main import app
from app.models.rumble import Rumble, RumbleParticipant, RumbleVisit
from app.repositories.rumble_repo import create_rumble

FINALISTS = ("Philipp", "Mike")

# --- Helpers ---


def _with_db(action):
    """Run an async function with a session of the test database."""

    async def run():
        async for db in app.dependency_overrides[get_db]():
            result = await action(db)
            await db.commit()
            return result

    return asyncio.run(run())


def _add_rumble(tournament_id: int, player_ids: list[int]) -> int:
    async def create(db) -> int:
        return (await create_rumble(db, tournament_id, player_ids)).id

    return _with_db(create)


def _rumble(client: TestClient) -> tuple[int, dict[str, int], list[dict]]:
    """Rumble of a tournament of nine: its ID, the player IDs and the matches."""
    tournament_id, matches, players = _setup(client)
    participants = [pid for name, pid in players.items() if name not in FINALISTS]
    return _add_rumble(tournament_id, participants), players, matches


def _rumble_state(client: TestClient, rumble_id: int) -> dict:
    response = client.get(f"/rumbles/{rumble_id}/state")
    assert response.status_code == 200
    return response.json()


def _order(client: TestClient, rumble_id: int) -> list[int]:
    return [p["player_id"] for p in _rumble_state(client, rumble_id)["players"]]


def _start_rumble(client: TestClient, rumble_id: int, headers: dict | None = None):
    return client.post(f"/rumbles/{rumble_id}/start", headers=headers)


_BANDS = {"S": ("single", 1), "D": ("double", 2), "T": ("triple", 3)}


def _body(player_id: int, *darts: str, known_visits: int | None = None) -> dict:
    """Request for darts like "T20" or "B"; the rest are misses."""
    scores, bands = [], []
    for dart in darts:
        if dart == "B":
            scores.append(25)
            bands.append("bull")
        else:
            band, factor = _BANDS[dart[0]]
            scores.append(int(dart[1:]) * factor)
            bands.append(band)
    scores += [0] * (3 - len(darts))
    bands += ["miss"] * (3 - len(darts))
    return {
        "player_id": player_id,
        "dart1": scores[0],
        "dart2": scores[1],
        "dart3": scores[2],
        "dart_bands": bands,
        "known_visits": known_visits,
    }


def _post_visit(
    client: TestClient, rumble_id: int, body: dict, headers: dict | None = None
) -> httpx.Response:
    return client.post(f"/rumbles/{rumble_id}/visits", json=body, headers=headers)


def _throw(
    client: TestClient, rumble_id: int, *darts: str, headers: dict | None = None
) -> dict:
    """Visit of the player whose turn it is."""
    player_id = _rumble_state(client, rumble_id)["current_player_id"]
    response = _post_visit(client, rumble_id, _body(player_id, *darts), headers)
    assert response.status_code == 201, response.json()
    return response.json()


def _undo(client: TestClient, rumble_id: int, headers: dict | None = None):
    return client.delete(f"/rumbles/{rumble_id}/visits/last", headers=headers)


def _play_until_checkout(client: TestClient, rumble_id: int) -> list[int]:
    """The first player gets 40, all others miss; returns the order."""
    order = _order(client, rumble_id)
    assert _start_rumble(client, rumble_id).status_code == 200
    _throw(client, rumble_id, "D20")
    for _ in order[1:]:
        _throw(client, rumble_id)
    return order


def _play_to_the_end(client: TestClient, rumble_id: int) -> list[int]:
    order = _play_until_checkout(client, rumble_id)
    assert _throw(client, rumble_id, "D20")["winner_id"] == order[0]
    return order


def _volunteer(client: TestClient, rumble_id: int, player_id: int):
    url = f"/mobile/rumbles/{rumble_id}/referee"
    return client.put(url, headers=_auth(player_id))


def _open_rumble(client: TestClient, rumble_id: int) -> None:
    assert client.post(f"/rumbles/{rumble_id}/open").status_code == 204


def _claim_rumble(client: TestClient, rumble_id: int, player_id: int):
    """Volunteer for a Rumble that is open on the main screen."""
    _open_rumble(client, rumble_id)
    return _volunteer(client, rumble_id, player_id)


# --- Creation and start ---


def test_order_is_drawn_and_kept(client: TestClient, monkeypatch):
    monkeypatch.setattr(random, "shuffle", lambda ids: ids.reverse())
    rumble_id, players, _ = _rumble(client)
    drawn = list(reversed(list(players.values())[2:]))
    assert _order(client, rumble_id) == drawn
    assert _order(client, rumble_id) == drawn


def test_state_before_the_start(client: TestClient):
    rumble_id, players, matches = _rumble(client)
    state = _rumble_state(client, rumble_id)
    assert (state["status"], state["hurdle"]) == ("pending", 26)
    assert state["total_visits"] == 0
    names = {p["player_id"]: p["name"] for p in state["players"]}
    assert names == {
        pid: name for name, pid in players.items() if name not in FINALISTS
    }
    url = f"/tournaments/{matches[0]['tournament_id']}/rumble"
    assert client.get(url).json() == state


def test_tournament_without_a_rumble(client: TestClient):
    tournament_id, _, _ = _setup(client)
    response = client.get(f"/tournaments/{tournament_id}/rumble")
    assert (response.status_code, response.json()) == (200, None)
    assert client.get("/tournaments/999/rumble").status_code == 404
    assert client.get("/rumbles/999/state").status_code == 404


def test_start_needs_no_bull_throw(client: TestClient):
    rumble_id, _, _ = _rumble(client)
    first = _order(client, rumble_id)[0]
    response = _post_visit(client, rumble_id, _body(first, "D20"))
    _assert_error(response, 409, "invalid_rumble_status")
    _assert_error(_undo(client, rumble_id), 409, "invalid_rumble_status")

    response = _start_rumble(client, rumble_id)
    assert response.status_code == 200
    assert response.json()["status"] == "in_progress"
    assert response.json()["current_player_id"] == first
    _assert_error(_start_rumble(client, rumble_id), 409, "invalid_rumble_status")


# --- Visits ---


def test_visit_sets_the_hurdle(client: TestClient):
    rumble_id, _, _ = _rumble(client)
    order = _order(client, rumble_id)
    _start_rumble(client, rumble_id)
    visit = _throw(client, rumble_id, "D20")
    assert (visit["player_id"], visit["new_target"]) == (order[0], 40)
    assert (visit["is_checkout"], visit["eliminated_ids"]) == (False, [])

    state = _rumble_state(client, rumble_id)
    assert (state["hurdle"], state["current_player_id"]) == (40, order[1])
    assert state["total_visits"] == 1
    first = state["players"][0]
    assert (first["target"], first["remaining"], first["visits_left"]) == (40, 40, 3)


def test_wrong_player_is_rejected(client: TestClient):
    rumble_id, _, _ = _rumble(client)
    _start_rumble(client, rumble_id)
    second = _order(client, rumble_id)[1]
    response = _post_visit(client, rumble_id, _body(second, "D20"))
    _assert_error(response, 400, "not_current_player")
    assert _rumble_state(client, rumble_id)["total_visits"] == 0


@pytest.mark.parametrize("band", ["triple", ""])
def test_impossible_darts_are_rejected(client: TestClient, band: str):
    rumble_id, _, _ = _rumble(client)
    _start_rumble(client, rumble_id)
    body = _body(_order(client, rumble_id)[0])
    body |= {"dart1": 59, "dart_bands": [band, "miss", "miss"]}
    response = _post_visit(client, rumble_id, body)
    _assert_error(response, 400, "invalid_darts")
    assert _rumble_state(client, rumble_id)["total_visits"] == 0


def test_checkout_eliminates(client: TestClient):
    rumble_id, _, _ = _rumble(client)
    order = _play_until_checkout(client, rumble_id)
    visit = _throw(client, rumble_id, "D20")
    assert visit["is_checkout"]
    assert visit["eliminated_ids"] == order[1:]
    assert visit["winner_id"] == order[0]

    state = _rumble_state(client, rumble_id)
    assert (state["status"], state["winner_id"]) == ("finished", order[0])
    assert state["current_player_id"] is None
    assert [p["out_position"] for p in state["players"]] == [None] + [1] * 6


def test_last_checkout_of_a_safe_player(client: TestClient):
    rumble_id, _, _ = _rumble(client)
    order = _order(client, rumble_id)
    _start_rumble(client, rumble_id)
    _throw(client, rumble_id, "D20")
    _throw(client, rumble_id, "T20")  # stays in with a number of their own
    for _ in order[2:]:
        assert _rumble_state(client, rumble_id)["at_risk_ids"] == []
        _throw(client, rumble_id)
    assert _rumble_state(client, rumble_id)["at_risk_ids"] == order[2:]
    _throw(client, rumble_id, "D20")

    first, second, *_ = _rumble_state(client, rumble_id)["players"]
    assert (first["is_safe"], first["last_checkout"]) == (True, 40)
    assert (second["is_safe"], second["last_checkout"]) == (False, 0)


def test_repeated_checkout_counts_once(client: TestClient):
    rumble_id, _, _ = _rumble(client)
    order = _play_until_checkout(client, rumble_id)
    body = _body(order[0], "D20", known_visits=7)
    assert _post_visit(client, rumble_id, body).status_code == 201
    _assert_error(_post_visit(client, rumble_id, body), 409, "stale_visit")
    assert _rumble_state(client, rumble_id)["total_visits"] == 8


def test_undo_of_the_last_checkout(client: TestClient):
    rumble_id, _, _ = _rumble(client)
    order = _play_to_the_end(client, rumble_id)
    assert _undo(client, rumble_id).status_code == 204
    state = _rumble_state(client, rumble_id)
    assert (state["status"], state["winner_id"]) == ("in_progress", None)
    assert state["current_player_id"] == order[0]
    assert all(p["out_position"] is None for p in state["players"])


def test_repeated_undo_removes_one_visit(client: TestClient):
    rumble_id, _, _ = _rumble(client)
    _play_until_checkout(client, rumble_id)
    url = f"/rumbles/{rumble_id}/visits/last?known_visits=7"
    assert client.delete(url).status_code == 204
    _assert_error(client.delete(url), 409, "stale_visit")
    assert _rumble_state(client, rumble_id)["total_visits"] == 6


def test_undo_can_be_repeated_to_the_start(client: TestClient):
    rumble_id, _, _ = _rumble(client)
    _start_rumble(client, rumble_id)
    _throw(client, rumble_id, "D20")
    _throw(client, rumble_id)
    for _ in range(2):
        assert _undo(client, rumble_id).status_code == 204
    state = _rumble_state(client, rumble_id)
    assert (state["status"], state["hurdle"]) == ("in_progress", 26)
    _assert_error(_undo(client, rumble_id), 400, "no_visits")


# --- Checkout suggestions ---


def test_suggestion_only_in_finish_mode(client: TestClient):
    rumble_id, _, _ = _rumble(client)
    _start_rumble(client, rumble_id)
    assert _rumble_state(client, rumble_id)["checkout_suggestion"] is None
    _undo(client, rumble_id)
    _throw(client, rumble_id, "D20")
    assert _rumble_state(client, rumble_id)["checkout_suggestion"] is None
    for _ in range(6):
        _throw(client, rumble_id)
    state = _rumble_state(client, rumble_id)
    assert "D20" in state["checkout_suggestion"]["text"]
    assert state["checkout_plan"] is not None
    assert state["single_out_mode"] is False


def _save_profile(client: TestClient, player_id: int, sigma: int = 30) -> None:
    body = {"sigma": sigma, "strong_sigma": 20, "strong_fields": []}
    response = client.put("/mobile/throw-profile", json=body, headers=_auth(player_id))
    assert response.status_code == 204


def test_personal_suggestion_is_used(client: TestClient):
    rumble_id, _, _ = _rumble(client)
    order = _play_until_checkout(client, rumble_id)
    standard = _rumble_state(client, rumble_id)["checkout_plan"]
    _save_profile(client, order[0], sigma=60)
    assert _rumble_state(client, rumble_id)["checkout_plan"] != standard


@pytest.mark.parametrize("has_profile", [True, False])
def test_last_visit_always_goes_for_the_finish(client: TestClient, has_profile: bool):
    """A lay-up would be good advice in a match, but here it means failing."""
    rumble_id, _, _ = _rumble(client)
    order = _order(client, rumble_id)
    if has_profile:
        _save_profile(client, order[0], sigma=40)
    _start_rumble(client, rumble_id)
    _throw(client, rumble_id, "T20", "T20")
    for _ in range(2 * len(order) - 1):
        _throw(client, rumble_id)
    state = _rumble_state(client, rumble_id)
    assert state["players"][0]["visits_left"] == 2
    assert not state["checkout_suggestion"]["is_finish"]

    for _ in order:
        _throw(client, rumble_id)
    state = _rumble_state(client, rumble_id)
    assert state["players"][0]["visits_left"] == 1
    assert state["checkout_suggestion"]["is_finish"]
    # Also between the darts; a second suggestion would have the same aim.
    assert state["checkout_plan"]["2"]["60"] == "20 D20"
    assert not any("Rest" in t for t in state["checkout_plan"]["1"].values())
    assert state["finish_plan"] == {}


def test_new_profile_updates_a_running_rumble(client: TestClient, events: list):
    rumble_id, players, _ = _rumble(client)
    player_id = _order(client, rumble_id)[0]
    _save_profile(client, player_id)
    assert _of_type(events, "rumble", "checkout_update") == []
    _start_rumble(client, rumble_id)
    _save_profile(client, players["Mike"])
    assert _of_type(events, "rumble", "checkout_update") == []
    _save_profile(client, player_id)
    assert _of_type(events, "rumble", "checkout_update") == [{"rumble_id": rumble_id}]


# --- Statistics ---


def _bull_in_a_match(client: TestClient, match: dict) -> int:
    """Finished match with a bull; returns the player who hit it."""
    _begin(client, match)
    body = _body(match["player1_id"], "B")
    assert client.post(f"/matches/{match['id']}/visits", json=body).status_code == 201
    _finish(client, match)
    return match["player1_id"]


def _stats(client: TestClient, player_id: int) -> dict:
    return client.get("/mobile/stats", headers=_auth(player_id)).json()


def test_events_count_in_the_tournament(client: TestClient):
    rumble_id, _, matches = _rumble(client)
    viewer = _bull_in_a_match(client, matches[0])
    _start_rumble(client, rumble_id)
    thrower = _rumble_state(client, rumble_id)["current_player_id"]
    before = _stats(client, viewer)
    visit = _throw(client, rumble_id, "B")
    assert visit["special_events"] == [
        {"event_type": "bull", "bonus_value": 0, "count": 1, "tournament_count": 2}
    ]

    after = _stats(client, viewer)
    assert (before["totals"]["bull"], after["totals"]["bull"]) == (1, 2)

    def bulls(stats: dict) -> int:
        player = next(p for p in stats["players"] if p["player_id"] == thrower)
        return player["event_counts"].get("bull", 0)

    assert bulls(after) == bulls(before) + 1


def test_rumble_does_not_change_averages_and_wins(client: TestClient):
    rumble_id, _, matches = _rumble(client)
    viewer = _bull_in_a_match(client, matches[0])

    def results() -> dict:
        return {
            p["player_id"]: (p["avg_score"], p["wins"], p["losses"], p["bonus_points"])
            for p in _stats(client, viewer)["players"]
        }

    before = results()
    _play_to_the_end(client, rumble_id)
    assert results() == before


# --- Referee ---


def test_referee_rules(client: TestClient):
    rumble_id, players, _ = _rumble(client)
    _assert_error(_claim_rumble(client, rumble_id, players["Lars"]), 403, "own_match")
    absent = _create_player(client, "Lena")
    _assert_error(_claim_rumble(client, rumble_id, absent), 403, "guest")

    assert _claim_rumble(client, rumble_id, players["Mike"]).status_code == 204
    state = _rumble_state(client, rumble_id)
    assert (state["referee_id"], state["referee_name"]) == (players["Mike"], "Mike")
    response = _claim_rumble(client, rumble_id, players["Philipp"])
    _assert_error(response, 409, "referee_taken")

    # Joachim takes part in this Rumble and may take over all the same.
    assert _claim_rumble(client, rumble_id, players["Joachim"]).status_code == 204
    assert _rumble_state(client, rumble_id)["referee_id"] == players["Joachim"]


def test_finished_rumble_needs_no_referee(client: TestClient):
    rumble_id, players, _ = _rumble(client)
    _play_to_the_end(client, rumble_id)
    response = _claim_rumble(client, rumble_id, players["Mike"])
    _assert_error(response, 409, "invalid_match_status")


def test_only_the_active_tournament_counts(client: TestClient):
    rumble_id, players, _ = _rumble(client)
    body = {"player_ids": list(players.values()), "mode": "fixed"}
    assert client.post("/tournaments", json=body).status_code == 201
    assert _claim_rumble(client, rumble_id, players["Mike"]).status_code == 404


def test_rumble_has_to_be_opened_on_the_main_screen(client: TestClient, events: list):
    rumble_id, players, matches = _rumble(client)
    mike = players["Mike"]

    def flag() -> bool:
        data = client.get("/mobile/matches", headers=_auth(mike)).json()
        return data["rumble"]["can_referee"]

    assert flag() is False
    for name in ("Mike", "Joachim"):
        response = _volunteer(client, rumble_id, players[name])
        _assert_error(response, 409, "not_opened")

    events.clear()
    _open_rumble(client, rumble_id)
    _open_rumble(client, rumble_id)
    assert _of_type(events, "tournament", "rumble_update") == [
        {"tournament_id": matches[0]["tournament_id"], "rumble_id": rumble_id}
    ]
    assert _rumble_state(client, rumble_id)["status"] == "pending"
    assert flag() is True
    assert _volunteer(client, rumble_id, mike).status_code == 204
    assert client.post("/rumbles/999/open").status_code == 404


def test_running_rumble_needs_no_opening(client: TestClient):
    rumble_id, players, _ = _rumble(client)
    assert _start_rumble(client, rumble_id).status_code == 200
    assert _volunteer(client, rumble_id, players["Mike"]).status_code == 204


def test_one_game_per_referee(client: TestClient):
    rumble_id, players, matches = _rumble(client)
    mike = players["Mike"]
    match = _match(matches, mike)
    assert _claim(client, match, mike).status_code == 204
    _assert_error(_claim_rumble(client, rumble_id, mike), 409, "other_match")

    client.delete(f"/matches/{match['id']}/referee")
    assert _claim_rumble(client, rumble_id, mike).status_code == 204
    _assert_error(_claim(client, match, mike), 409, "other_match")
    upcoming = client.get("/mobile/matches", headers=_auth(mike)).json()["upcoming"]
    assert not any(m["can_referee"] for m in upcoming)


def test_finished_rumble_does_not_block_the_referee(client: TestClient):
    rumble_id, players, matches = _rumble(client)
    mike = players["Mike"]
    _play_until_checkout(client, rumble_id)
    assert _claim_rumble(client, rumble_id, mike).status_code == 204
    _throw(client, rumble_id, "D20", headers=_auth(mike))
    assert _claim(client, _match(matches, mike), mike).status_code == 204
    assert _rumble_state(client, rumble_id)["referee_id"] is None


def test_joachim_switches_games(client: TestClient, events: list):
    rumble_id, players, matches = _rumble(client)
    joachim = players["Joachim"]
    assert _claim(client, matches[0], joachim).status_code == 204
    events.clear()
    assert _claim_rumble(client, rumble_id, joachim).status_code == 204
    assert _state(client, matches[0])["referee_id"] is None
    assert [e["released_by"] for e in _of_type(events, "match", "referee_update")] == [
        "phone"
    ]

    assert _claim(client, matches[0], joachim).status_code == 204
    assert _rumble_state(client, rumble_id)["referee_id"] is None


def test_entry_belongs_to_the_referee(client: TestClient):
    rumble_id, players, _ = _rumble(client)
    referee, other = _auth(players["Mike"]), _auth(players["Philipp"])
    _claim_rumble(client, rumble_id, players["Mike"])
    _assert_error(_start_rumble(client, rumble_id), 409, "referee_active")
    _assert_error(_start_rumble(client, rumble_id, other), 409, "not_referee")
    assert _start_rumble(client, rumble_id, referee).status_code == 200

    body = _body(_order(client, rumble_id)[0], "D20")
    _assert_error(_post_visit(client, rumble_id, body), 409, "referee_active")
    _assert_error(_post_visit(client, rumble_id, body, other), 409, "not_referee")
    assert _post_visit(client, rumble_id, body, referee).status_code == 201
    _assert_error(_undo(client, rumble_id), 409, "referee_active")
    _assert_error(_undo(client, rumble_id, other), 409, "not_referee")

    # The laptop takes over; a second tap changes nothing.
    for _ in range(2):
        assert client.delete(f"/rumbles/{rumble_id}/referee").status_code == 204
    assert _undo(client, rumble_id).status_code == 204
    assert _post_visit(client, rumble_id, body).status_code == 201
    assert client.delete("/rumbles/999/referee").status_code == 404


def test_hand_back(client: TestClient):
    rumble_id, players, _ = _rumble(client)
    url = f"/mobile/rumbles/{rumble_id}/referee"
    _claim_rumble(client, rumble_id, players["Mike"])
    response = client.delete(url, headers=_auth(players["Philipp"]))
    _assert_error(response, 409, "not_referee")
    assert client.delete(url, headers=_auth(players["Mike"])).status_code == 204
    assert _rumble_state(client, rumble_id)["referee_id"] is None


def test_pending_darts_are_forwarded(client: TestClient, events: list):
    rumble_id, players, _ = _rumble(client)
    headers = _auth(players["Mike"])
    url = f"/mobile/rumbles/{rumble_id}/darts"
    darts = [{"label": "T20", "value": 60}]
    body = {"known_visits": 0, "darts": darts}
    _assert_error(client.post(url, json=body, headers=headers), 409, "not_referee")
    _claim_rumble(client, rumble_id, players["Mike"])
    assert client.post(url, json=body, headers=headers).status_code == 204
    late = body | {"known_visits": 1}
    _assert_error(client.post(url, json=late, headers=headers), 409, "stale_visit")
    assert _of_type(events, "rumble", "darts_pending") == [
        {"rumble_id": rumble_id, "darts": darts}
    ]


# --- Copy and delete ---


def test_clone_copies_the_rumble(client: TestClient):
    rumble_id, players, matches = _rumble(client)
    _play_until_checkout(client, rumble_id)
    _claim_rumble(client, rumble_id, players["Mike"])
    original = _rumble_state(client, rumble_id)

    url = f"/tournaments/{matches[0]['tournament_id']}/clone"
    clone_id = client.post(url).json()["id"]
    copy = client.get(f"/tournaments/{clone_id}/rumble").json()
    assert copy["rumble_id"] != rumble_id
    own = {
        "rumble_id": copy["rumble_id"],
        "tournament_id": clone_id,
        "referee_id": None,
        "referee_name": None,
    }
    assert copy == original | own

    _throw(client, copy["rumble_id"], "D20")
    assert _rumble_state(client, rumble_id) == original


def test_delete_removes_the_rumble(client: TestClient):
    rumble_id, _, matches = _rumble(client)
    _play_until_checkout(client, rumble_id)
    url = f"/tournaments/{matches[0]['tournament_id']}"
    assert client.delete(url).status_code == 204

    async def count(db) -> list[int]:
        return [
            await db.scalar(select(func.count()).select_from(table))
            for table in (Rumble, RumbleParticipant, RumbleVisit)
        ]

    assert _with_db(count) == [0, 0, 0]


# --- End of the tournament ---


def _status(client: TestClient, tournament_id: int) -> str:
    return client.get(f"/tournaments/{tournament_id}").json()["status"]


def _last_round(client: TestClient) -> tuple[int, int, list[dict]]:
    """Tournament with an open last KO round and a Rumble."""
    tournament_id, matches, players = _setup(client)

    def finish_open_matches() -> None:
        for match in client.get(f"/tournaments/{tournament_id}/matches").json():
            if match["status"] != "finished":
                _begin(client, match)
                _finish(client, match)

    finish_open_matches()
    assert client.post(f"/tournaments/{tournament_id}/ko/start").status_code == 201
    for _ in range(2):
        finish_open_matches()
        url = f"/tournaments/{tournament_id}/ko/next-round"
        assert client.post(url).status_code == 201

    matches = client.get(f"/tournaments/{tournament_id}/matches").json()
    last = [m for m in matches if m["round_type"] == "ko" and m["round_number"] == 3]
    if (existing := client.get(f"/tournaments/{tournament_id}/rumble").json()) is None:
        rumble_id = _add_rumble(tournament_id, _outsiders(last[-1], players))
    else:
        rumble_id = existing["rumble_id"]
    return tournament_id, rumble_id, last


@pytest.mark.parametrize("final_first", [True, False])
def test_tournament_finishes_with_final_and_rumble(
    client: TestClient, final_first: bool
):
    tournament_id, rumble_id, last_round = _last_round(client)

    def play_final() -> None:
        for match in last_round:
            _begin(client, match)
            _finish(client, match)

    def play_rumble() -> None:
        _play_to_the_end(client, rumble_id)

    games = [play_final, play_rumble]
    first, second = games if final_first else reversed(games)
    first()
    assert _status(client, tournament_id) == "ko"
    second()
    assert _status(client, tournament_id) == "finished"


def test_undo_reopens_the_tournament(client: TestClient):
    tournament_id, rumble_id, last_round = _last_round(client)
    for match in last_round:
        _begin(client, match)
        _finish(client, match)
    _play_to_the_end(client, rumble_id)
    assert _status(client, tournament_id) == "finished"
    assert _undo(client, rumble_id).status_code == 204
    assert _status(client, tournament_id) == "ko"


# --- Live updates ---


def test_events_are_broadcast(client: TestClient, events: list):
    rumble_id, players, matches = _rumble(client)
    headers = _auth(players["Mike"])
    overview = {"tournament_id": matches[0]["tournament_id"], "rumble_id": rumble_id}
    _open_rumble(client, rumble_id)
    events.clear()
    _volunteer(client, rumble_id, players["Mike"])
    assert _of_type(events, "rumble", "referee_update") == [
        {
            "rumble_id": rumble_id,
            "referee_id": players["Mike"],
            "referee_name": "Mike",
            "released_by": None,
        }
    ]
    assert _of_type(events, "tournament", "referee_update") == [overview]

    _start_rumble(client, rumble_id, headers)
    assert _of_type(events, "rumble", "rumble_state") == [{"rumble_id": rumble_id}]
    assert _of_type(events, "tournament", "rumble_opened") == [overview]
    assert _of_type(events, "tournament", "rumble_update") == [overview]

    visit = _throw(client, rumble_id, "D20", headers=headers)
    client.delete(f"/rumbles/{rumble_id}/referee")
    for _ in range(6):
        _throw(client, rumble_id)
    visits = _of_type(events, "rumble", "rumble_visit")
    assert visits[0] == visit | {"rumble_id": rumble_id, "source": "phone"}
    assert visits[1]["source"] == "laptop"
    assert len(_of_type(events, "tournament", "rumble_update")) == 1

    _throw(client, rumble_id, "D20")
    assert len(_of_type(events, "tournament", "rumble_update")) == 2
    _undo(client, rumble_id)
    assert _of_type(events, "rumble", "visit_undone") == [{"rumble_id": rumble_id}]
    assert len(_of_type(events, "tournament", "rumble_update")) == 3


def test_start_on_the_laptop_opens_nothing(client: TestClient, events: list):
    rumble_id, _, _ = _rumble(client)
    _start_rumble(client, rumble_id)
    assert _of_type(events, "tournament", "rumble_opened") == []


# --- Overviews on the phone ---


def _mobile(client: TestClient, page: str, player_id: int) -> dict:
    return client.get(f"/mobile/{page}", headers=_auth(player_id)).json()


def test_phone_shows_the_rumble(client: TestClient):
    rumble_id, players, _ = _rumble(client)
    _play_until_checkout(client, rumble_id)
    state = _rumble_state(client, rumble_id)
    assert state["checkout_suggestion"] is not None
    assert _mobile(client, "matches", players["Mike"])["rumble"]["state"] == state
    assert _mobile(client, "bracket", players["Mike"])["rumble"] == state


def test_phone_without_a_rumble(client: TestClient):
    _, _, players = _setup(client)
    assert _mobile(client, "matches", players["Mike"])["rumble"] is None
    assert _mobile(client, "bracket", players["Mike"])["rumble"] is None


def test_phone_offers_the_role_to_finalists(client: TestClient):
    rumble_id, players, matches = _rumble(client)
    guest = _create_player(client, "Lena")
    _open_rumble(client, rumble_id)

    def can_referee(player_id: int) -> bool:
        return _mobile(client, "matches", player_id)["rumble"]["can_referee"]

    assert can_referee(players["Mike"])
    assert can_referee(players["Joachim"])  # although Joachim takes part
    assert not can_referee(players["Lars"])
    assert not can_referee(guest)

    # Not to the referee themselves, nor to somebody else but Joachim
    _claim_rumble(client, rumble_id, players["Mike"])
    assert not can_referee(players["Mike"])
    assert not can_referee(players["Philipp"])
    assert can_referee(players["Joachim"])

    # The referee of another open game has to finish it first.
    client.delete(f"/rumbles/{rumble_id}/referee")
    _claim(client, _match(matches, players["Mike"]), players["Mike"])
    assert not can_referee(players["Mike"])


def test_phone_offers_no_role_after_the_end(client: TestClient):
    rumble_id, players, _ = _rumble(client)
    _play_to_the_end(client, rumble_id)
    assert not _mobile(client, "matches", players["Mike"])["rumble"]["can_referee"]
