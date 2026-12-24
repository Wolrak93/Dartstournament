"""Requests at the wrong time or with wrong content are refused and change nothing."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from test_api_referee import _assert_error, _auth
from test_api_rumble import _body


def _create(client: TestClient, count: int = 9, mode: str = "fixed") -> int:
    ids = [
        client.post("/players", json={"name": f"P{i}"}).json()["id"]
        for i in range(count)
    ]
    body = {"player_ids": ids, "mode": mode}
    return client.post("/tournaments", json=body).json()["id"]


def _started(client: TestClient, count: int = 9, mode: str = "fixed") -> list[dict]:
    tournament_id = _create(client, count, mode)
    return client.post(f"/tournaments/{tournament_id}/start").json()


def _running(client: TestClient) -> tuple[str, dict]:
    match = _started(client)[0]
    url = f"/matches/{match['id']}"
    client.post(f"{url}/bull-throw", json={"winner_id": match["player1_id"]})
    assert client.post(f"{url}/start").status_code == 200
    return url, match


# --- Bull throw ---


def test_singles_bull_throw_needs_the_winner(memory_client: TestClient):
    match = _started(memory_client)[0]
    url = f"/matches/{match['id']}/bull-throw"
    _assert_error(memory_client.post(url, json={}), 400, "missing_winner_id")
    # Still open for the correct request
    body = {"winner_id": match["player1_id"]}
    assert memory_client.post(url, json=body).status_code == 200


def test_doubles_bull_throw_needs_the_best_of_both_teams(memory_client: TestClient):
    match = _started(memory_client, 12)[0]
    url = f"/matches/{match['id']}/bull-throw"
    best = {"best_player_id": match["player1_id"]}
    _assert_error(memory_client.post(url, json=best), 400, "missing_doubles_fields")

    partner = best | {"best_opponent_id": match["player3_id"]}
    assert memory_client.post(url, json=partner).status_code == 400

    opponent = best | {"best_opponent_id": match["player4_id"]}
    response = memory_client.post(url, json=opponent)
    assert response.json()["play_order"] == [
        match["player1_id"],
        match["player4_id"],
        match["player3_id"],
        match["player2_id"],
    ]


def test_second_bull_throw_is_refused(memory_client: TestClient):
    url, match = _running(memory_client)
    body = {"winner_id": match["player2_id"]}
    response = memory_client.post(f"{url}/bull-throw", json=body)
    _assert_error(response, 409, "invalid_match_status")
    state = memory_client.get(f"{url}/state").json()
    assert state["starting_player_id"] == match["player1_id"]


# --- Visits ---


@pytest.mark.parametrize("flags", ["bounce_flags", "robin_hood_flags"])
def test_visit_needs_a_flag_for_every_dart(memory_client: TestClient, flags: str):
    url, match = _running(memory_client)
    body = _body(match["player1_id"], "T20") | {flags: [False]}
    response = memory_client.post(f"{url}/visits", json=body)
    _assert_error(response, 400, "invalid_flags_length")
    assert memory_client.get(f"{url}/visits").json() == []


def test_history_lists_the_newest_visit_first(memory_client: TestClient):
    url, match = _running(memory_client)
    for player, dart in (("player1_id", "T20"), ("player2_id", "T19")):
        body = _body(match[player], dart)
        assert memory_client.post(f"{url}/visits", json=body).status_code == 201

    history = memory_client.get(f"{url}/visits").json()
    assert [(visit["player_id"], visit["total"]) for visit in history] == [
        (match["player2_id"], 57),
        (match["player1_id"], 60),
    ]


def test_undo_needs_a_visit(memory_client: TestClient):
    url, _ = _running(memory_client)
    _assert_error(memory_client.delete(f"{url}/visits/last"), 400, "no_visits")


def test_undo_needs_a_started_match(memory_client: TestClient):
    match = _started(memory_client)[0]
    response = memory_client.delete(f"/matches/{match['id']}/visits/last")
    _assert_error(response, 409, "invalid_match_status")


# --- Tournament ---


def test_tournament_list_contains_every_status(memory_client: TestClient):
    first = _create(memory_client)
    second = memory_client.post(f"/tournaments/{first}/clone").json()["id"]
    memory_client.post(f"/tournaments/{second}/start")
    tournaments = memory_client.get("/tournaments").json()
    statuses = {entry["id"]: entry["status"] for entry in tournaments}
    assert statuses == {first: "pending", second: "vorrunde"}


def test_nothing_of_the_ko_phase_works_before_the_start(memory_client: TestClient):
    url = f"/tournaments/{_create(memory_client, mode='swiss')}"
    assert memory_client.get(f"{url}/matches/next").json() == []
    next_round = memory_client.post(f"{url}/next-round")
    _assert_error(next_round, 409, "invalid_tournament_status")
    ko_start = memory_client.post(f"{url}/ko/start")
    _assert_error(ko_start, 409, "invalid_tournament_status")
    _assert_error(memory_client.get(f"{url}/ko/bracket"), 409, "ko_not_started")


def test_fixed_draw_has_no_next_round(memory_client: TestClient):
    match = _started(memory_client)[0]
    response = memory_client.post(f"/tournaments/{match['tournament_id']}/next-round")
    _assert_error(response, 409, "not_swiss_mode")


# --- Login ---


def test_token_of_an_unknown_person_is_refused(memory_client: TestClient):
    """E.g. a phone that is still logged in from an earlier database."""
    response = memory_client.get("/mobile/me", headers=_auth(9999))
    assert response.status_code == 401
