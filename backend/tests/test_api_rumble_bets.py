"""API tests for bets on the Rumble."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from test_api_betting import _bet, _betting, _guest
from test_api_referee import _assert_error, _auth, _match, _of_type
from test_api_rumble import (
    _order,
    _play_to_the_end,
    _rumble,
    _start_rumble,
    _throw,
    _undo,
    _with_db,
)

from app.models.rumble import RumbleBet

# --- Helpers ---


def _url(rumble_id: int) -> str:
    return f"/mobile/rumbles/{rumble_id}/bet"


def _bet_rumble(
    client: TestClient, auth: dict, rumble_id: int, pick_id: int, amount: int
):
    body = {"pick_id": pick_id, "amount": amount}
    return client.put(_url(rumble_id), json=body, headers=auth)


def _total(data: dict, player_id: int) -> float:
    return next(e for e in data["leaderboard"] if e["player_id"] == player_id)["total"]


# --- Placing bets ---


def test_everybody_may_bet(client: TestClient):
    rumble_id, players, _ = _rumble(client)
    first, second, *_ = _order(client, rumble_id)
    bettors = [
        (_auth(first), second),
        (_auth(second), second),  # on themselves
        (_auth(players["Mike"]), first),  # a finalist
        (_guest(client, "Anna"), first),
    ]
    for auth, pick_id in bettors:
        assert _bet_rumble(client, auth, rumble_id, pick_id, 10).status_code == 204
        assert _betting(client, auth)["my_rumble_bet"] == {
            "pick_id": pick_id,
            "amount": 10,
            "payout": None,
        }


def test_pick_must_take_part(client: TestClient):
    rumble_id, players, _ = _rumble(client)
    anna = _guest(client, "Anna")
    response = _bet_rumble(client, anna, rumble_id, players["Mike"], 5)
    _assert_error(response, 400, "unknown_pick")


def test_bet_needs_a_login_and_the_active_tournament(client: TestClient):
    rumble_id, players, _ = _rumble(client)
    pick_id = _order(client, rumble_id)[0]
    assert client.put(_url(rumble_id)).status_code in (401, 403)
    anna = _guest(client, "Anna")
    assert _bet_rumble(client, anna, 99, pick_id, 5).status_code == 404
    assert _bet_rumble(client, anna, rumble_id, pick_id, 0).status_code == 422

    body = {"player_ids": list(players.values()), "mode": "fixed"}
    assert client.post("/tournaments", json=body).status_code == 201
    assert _bet_rumble(client, anna, rumble_id, pick_id, 5).status_code == 404


def test_bet_can_be_changed_and_withdrawn(client: TestClient):
    rumble_id, _, _ = _rumble(client)
    first, second, *_ = _order(client, rumble_id)
    anna = _guest(client, "Anna")
    _bet_rumble(client, anna, rumble_id, first, 100)
    # The old stake is available again when a bet is changed.
    assert _bet_rumble(client, anna, rumble_id, second, 1000).status_code == 204
    data = _betting(client, anna)
    assert (data["available"], data["open_stakes"]) == (0.0, 1000)
    assert data["my_rumble_bet"]["pick_id"] == second
    assert data["rumble"]["bet_count"] == 1

    assert client.delete(_url(rumble_id), headers=anna).status_code == 204
    data = _betting(client, anna)
    assert (data["available"], data["my_rumble_bet"]) == (1000.0, None)


def test_balance_is_shared_with_matches(client: TestClient):
    rumble_id, _, matches = _rumble(client)
    pick_id, match_id = _order(client, rumble_id)[0], matches[0]["id"]
    anna, ben = _guest(client, "Anna"), _guest(client, "Ben")

    assert _bet(client, anna, match_id, 1, 1000).status_code == 204
    response = _bet_rumble(client, anna, rumble_id, pick_id, 1)
    _assert_error(response, 400, "insufficient_balance")
    # Changing the bet on the match does not free the stake on the Rumble.
    assert _bet_rumble(client, ben, rumble_id, pick_id, 400).status_code == 204
    assert _bet(client, ben, match_id, 1, 600).status_code == 204
    _assert_error(
        _bet(client, ben, match_id, 1, 601), 400, "insufficient_balance"
    )
    response = _bet_rumble(client, ben, rumble_id, pick_id, 401)
    _assert_error(response, 400, "insufficient_balance")


def test_own_matches_stay_forbidden(client: TestClient):
    _, players, matches = _rumble(client)
    match = _match(matches, players["Lars"], takes_part=True)
    response = _bet(client, _auth(players["Lars"]), match["id"], 1, 5)
    _assert_error(response, 403, "own_match")


# --- Closing and result ---


def test_split_is_hidden_until_the_start(client: TestClient):
    rumble_id, _, _ = _rumble(client)
    order = _order(client, rumble_id)
    anna = _guest(client, "Anna")
    _bet_rumble(client, anna, rumble_id, order[0], 100)

    view = _betting(client, anna)["rumble"]
    assert (view["is_open"], view["pot"], view["bet_count"]) == (True, 170, 1)
    assert [p["player_id"] for p in view["participants"]] == order
    assert {p["odds"] for p in view["participants"]} == {None}
    assert view["stakes"] == []

    _start_rumble(client, rumble_id)
    view = _betting(client, anna)["rumble"]
    assert (view["is_open"], view["winner_id"]) == (False, None)
    odds = {p["player_id"]: p["odds"] for p in view["participants"]}
    assert odds == pytest.approx({order[0]: 170 / 110} | dict.fromkeys(order[1:], 17.0))
    assert [(s["name"], s["pick_id"], s["amount"]) for s in view["stakes"]][0] == (
        "Anna",
        order[0],
        100,
    )
    assert [s["pick_id"] for s in view["stakes"] if s["is_system"]] == order


def test_start_closes_betting(client: TestClient, events: list):
    rumble_id, _, _ = _rumble(client)
    pick_id = _order(client, rumble_id)[0]
    anna = _guest(client, "Anna")
    _bet_rumble(client, anna, rumble_id, pick_id, 5)
    assert len(_of_type(events, "tournament", "betting_update")) == 1
    events.clear()
    _start_rumble(client, rumble_id)
    assert len(_of_type(events, "tournament", "betting_update")) == 1

    # Also after all visits were taken back
    _throw(client, rumble_id, "D20")
    assert _undo(client, rumble_id).status_code == 204
    response = _bet_rumble(client, anna, rumble_id, pick_id, 5)
    _assert_error(response, 409, "betting_closed")
    response = client.delete(_url(rumble_id), headers=anna)
    _assert_error(response, 409, "betting_closed")


def test_result_reaches_the_leaderboard(client: TestClient, events: list):
    rumble_id, _, _ = _rumble(client)
    winner, loser, *_ = _order(client, rumble_id)
    _bet_rumble(client, _auth(winner), rumble_id, winner, 100)
    _bet_rumble(client, _auth(loser), rumble_id, loser, 100)
    events.clear()
    _play_to_the_end(client, rumble_id)
    # One for the start and one for the result
    assert len(_of_type(events, "tournament", "betting_update")) == 2

    # Pot 270, of which 110 are on the winner
    data = _betting(client, _auth(winner))
    assert data["rumble"]["winner_id"] == winner
    assert data["my_rumble_bet"]["payout"] == 245.45
    assert data["my_rumble_winnings"] == 24.55
    assert data["available"] == _total(data, winner) == 1170.0
    assert _total(data, loser) == 900.0
    data = _betting(client, _auth(loser))
    assert data["my_rumble_bet"]["payout"] == 0
    assert data["my_rumble_winnings"] is None

    events.clear()
    _undo(client, rumble_id)
    assert _of_type(events, "tournament", "betting_update")
    data = _betting(client, _auth(winner))
    assert data["my_rumble_bet"]["payout"] is None
    assert data["my_rumble_winnings"] is None
    assert (data["available"], _total(data, winner)) == (900.0, 1000.0)


def test_main_screen_shows_the_pot(client: TestClient):
    rumble_id, _, matches = _rumble(client)
    tournament_id = matches[0]["tournament_id"]
    view = client.get(f"/tournaments/{tournament_id}/betting").json()["rumble"]
    assert (view["rumble_id"], view["pot"], view["bet_count"]) == (rumble_id, 70, 0)


def test_clone_and_deletion_leave_no_bets(client: TestClient):
    rumble_id, _, matches = _rumble(client)
    anna = _guest(client, "Anna")
    _bet_rumble(client, anna, rumble_id, _order(client, rumble_id)[0], 5)
    tournament_id = matches[0]["tournament_id"]

    copy_id = client.post(f"/tournaments/{tournament_id}/clone").json()["id"]
    data = _betting(client, anna)
    assert (data["rumble"]["bet_count"], data["my_rumble_bet"]) == (0, None)

    # Deleting a tournament removes its bets.
    for deleted in (copy_id, tournament_id):
        assert client.delete(f"/tournaments/{deleted}").status_code == 204
    count = _with_db(lambda db: db.scalar(select(func.count()).select_from(RumbleBet)))
    assert count == 0
    assert _betting(client, anna)["rumble"] is None
