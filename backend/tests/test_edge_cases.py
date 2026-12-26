"""Rare situations of the tournament day, played through the API."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from test_api_betting import _bet, _betting, _finish, _guest, _start_match
from test_api_referee import _assert_error, _auth
from test_api_rumble import _body, _rumble, _rumble_state, _start_rumble, _throw

# --- Helpers ---


def _tournament(client: TestClient, titles: list[int]) -> tuple[int, list[dict]]:
    """Start a tournament with a fixed draw; returns its ID and the matches."""
    ids = [
        client.post(
            "/players", json={"name": f"P{i}", "championship_count": count}
        ).json()["id"]
        for i, count in enumerate(titles)
    ]
    body = {"player_ids": ids, "mode": "fixed"}
    tournament_id = client.post("/tournaments", json=body).json()["id"]
    matches = client.post(f"/tournaments/{tournament_id}/start").json()
    return tournament_id, matches


def _state(client: TestClient, match: dict) -> dict:
    return client.get(f"/matches/{match['id']}/state").json()


def _visit(client: TestClient, match: dict, *darts: str) -> dict:
    """Visit of the player whose turn it is; without darts all three miss."""
    body = _body(_state(client, match)["current_player_id"], *darts)
    response = client.post(f"/matches/{match['id']}/visits", json=body)
    assert response.status_code == 201, response.text
    return response.json()


def _miss(client: TestClient, match: dict, visits: int) -> None:
    for _ in range(visits):
        _visit(client, match)


# --- All bets on one side ---


@pytest.mark.parametrize("winning_side", [1, 2])
def test_everybody_bets_everything_on_the_same_side(
    memory_client: TestClient, winning_side: int
):
    client = memory_client
    _, matches = _tournament(client, [0] * 9)
    match, other = matches[0], matches[1]
    sides = {1: match["player1_id"], 2: match["player2_id"]}
    players = {m[key] for m in matches for key in ("player1_id", "player2_id")}
    bettors = [_auth(pid) for pid in players - set(sides.values())]
    bettors += [_guest(client, "Anna"), _guest(client, "Ben")]
    for auth in bettors:
        assert _bet(client, auth, match["id"], 1, 1000).status_code == 204
        # Nothing is left for another match.
        refused = _bet(client, auth, other["id"], 1, 1)
        assert refused.status_code in (400, 403)  # 403: the own match

    _start_match(client, match)
    view = _betting(client, bettors[0])["matches"][0]
    pot = 1000 * len(bettors) + 20
    assert view["pot"] == pot
    assert (view["odds1"], view["odds2"]) == pytest.approx((pot / (pot - 10), pot / 10))
    _finish(client, match, sides[winning_side])

    balances = [_betting(client, auth)["available"] for auth in bettors]
    winner = _betting(client, _auth(sides[winning_side]))["available"]
    loser = _betting(client, _auth(sides[3 - winning_side]))["available"]
    assert loser == 1000
    if winning_side == 1:
        # Only the 10 ¥$ of the loser are left to win, but nobody makes a loss.
        assert all(1000 < balance < 1002 for balance in balances)
        assert 1010 < winner < 1011
    else:
        assert balances == [0] * len(bettors)
        assert winner == 1000 + pot
    # No cent gets lost.
    total = sum(balances) + winner + loser
    assert round(total * 100) == (1000 * (len(bettors) + 2) + 20) * 100


def test_broke_people_play_on_and_earn_again(memory_client: TestClient):
    client = memory_client
    _, matches = _tournament(client, [0] * 9)
    first = matches[0]
    own = next(
        m
        for m in matches[1:]
        if not {m["player1_id"], m["player2_id"]}
        & {first["player1_id"], first["player2_id"]}
    )
    broke = _auth(own["player1_id"])
    _bet(client, broke, first["id"], 1, 1000)
    _start_match(client, first)
    _finish(client, first, first["player2_id"])
    assert _betting(client, broke)["available"] == 0
    third = next(
        m
        for m in matches
        if m["id"] != first["id"]
        and own["player1_id"] not in (m["player1_id"], m["player2_id"])
    )
    _assert_error(
        _bet(client, broke, third["id"], 1, 1), 400, "insufficient_balance"
    )

    # The system stake for the own win is a new start.
    _start_match(client, own)
    _finish(client, own, own["player1_id"])
    assert _betting(client, broke)["available"] == 20
    assert _bet(client, broke, third["id"], 1, 20).status_code == 204


# --- Extreme handicaps ---


def test_extreme_handicap_in_singles_and_ko(memory_client: TestClient):
    """Ten titles against none: 100 + 7 * 40 = 380 extra points."""
    client = memory_client
    tournament_id, matches = _tournament(client, [10] + [0] * 8)
    champion = client.get("/players").json()[0]["id"]
    match = next(m for m in matches if champion in (m["player1_id"], m["player2_id"]))
    side = 1 if match["player1_id"] == champion else 2
    assert match[f"starting_score_p{side}"] == 681
    assert match[f"starting_score_p{3 - side}"] == 301

    _start_match(client, match)
    if side == 2:
        _visit(client, match)
    # 3 * 180 leaves 141, which is a checkout.
    for _ in range(3):
        _visit(client, match, "T20", "T20", "T20")
        _visit(client, match)
    assert _state(client, match)[f"remaining_p{side}"] == 141
    result = _visit(client, match, "T20", "T19", "D12")
    assert (result["match_finished"], result["winner_id"]) == (True, champion)

    bracket = client.post(f"/tournaments/{tournament_id}/ko/start").json()
    quarter = next(
        m
        for m in bracket["quarter_finals"]
        if champion in (m["player1_id"], m["player2_id"])
    )
    scores = {quarter["starting_score_p1"], quarter["starting_score_p2"]}
    assert scores == {881, 501}


def test_extreme_handicap_in_doubles(memory_client: TestClient):
    """One champion: two of the four comparisons count, 2 * 380 / 4 = 190."""
    client = memory_client
    _, matches = _tournament(client, [10] + [0] * 9)
    champion = client.get("/players").json()[0]["id"]
    for match in matches:
        team1 = (match["player1_id"], match["player3_id"])
        team2 = (match["player2_id"], match["player4_id"])
        expected = (301 + 190 * (champion in team1), 301 + 190 * (champion in team2))
        assert (match["starting_score_p1"], match["starting_score_p2"]) == expected


# --- Bust in the last Double-Out visit ---


def test_bust_in_the_last_double_out_visit(memory_client: TestClient):
    client = memory_client
    match = _tournament(client, [0] * 9)[1][0]
    _start_match(client, match)
    # 301 - 180 - 101 = 20 after two visits
    _visit(client, match, "T20", "T20", "T20")
    _visit(client, match)
    _visit(client, match, "T20", "S1", "D20")
    _visit(client, match)
    _miss(client, match, 24)  # visits 3 to 14 of both players

    # Visit 15 is the last one with Double-Out: a single 20 is a bust.
    assert _state(client, match)["single_out_mode"] is False
    bust = _visit(client, match, "S20")
    assert (bust["is_bust"], bust["remaining_after"]) == (True, 20)
    assert [e["event_type"] for e in bust["special_events"]] == ["bust"]
    _visit(client, match)

    # The bust has used up the visit. Now the same dart wins.
    assert _state(client, match)["single_out_mode"] is True
    won = _visit(client, match, "S20")
    assert (won["match_finished"], won["winner_id"]) == (True, match["player1_id"])


def test_one_left_is_playable_with_single_out(memory_client: TestClient):
    client = memory_client
    match = _tournament(client, [0] * 9)[1][0]
    _start_match(client, match)
    _visit(client, match, "T20", "T20", "T20")
    _visit(client, match)
    _visit(client, match, "T20", "S18", "D20")  # leaves 3
    _visit(client, match)
    _miss(client, match, 24)
    assert _visit(client, match, "S2")["is_bust"] is True  # visit 15
    _visit(client, match)

    result = _visit(client, match, "S2")  # visit 16
    assert (result["is_bust"], result["remaining_after"]) == (False, 1)
    _visit(client, match)
    state = _state(client, match)
    assert state["checkout_suggestion"]["is_finish"] is True
    # Too much is still a bust.
    assert _visit(client, match, "S2")["is_bust"] is True
    _visit(client, match)
    assert _visit(client, match, "S1")["match_finished"] is True


def test_partners_share_the_double_out_visits(memory_client: TestClient):
    """In doubles, the 15 visits belong to the team."""
    client = memory_client
    match = _tournament(client, [0] * 10)[1][0]
    _start_match(client, match)
    _miss(client, match, 28)  # 14 visits per team
    assert _state(client, match)["single_out_mode"] is False
    _miss(client, match, 1)  # team 1 is through, team 2 has one left
    assert _state(client, match)["single_out_mode"] is False
    _miss(client, match, 1)
    assert _state(client, match)["single_out_mode"] is True


def test_bust_in_the_last_double_out_visit_of_the_ko(memory_client: TestClient):
    client = memory_client
    tournament_id, _ = _tournament(client, [0] * 9)
    bracket = client.post(f"/tournaments/{tournament_id}/ko/start").json()
    match = bracket["quarter_finals"][0]
    match["id"] = match["match_id"]
    _start_match(client, match)
    for _ in range(2):
        _visit(client, match, "T20", "T20", "T20")
        _visit(client, match)
    _visit(client, match, "T20", "S1", "T20")  # 501 - 360 - 121 = 20
    _visit(client, match)
    _miss(client, match, 42)  # visits 4 to 24 of both players
    assert _visit(client, match, "S20")["is_bust"] is True  # visit 25
    _visit(client, match)
    assert _visit(client, match, "S20")["match_finished"] is True


def test_bust_in_the_last_visit_of_the_rumble(client: TestClient):
    """The Rumble knows no Single-Out: the number is gone."""
    rumble_id, _, _ = _rumble(client)
    _start_rumble(client, rumble_id)
    _throw(client, rumble_id, "D20")
    others = len(_rumble_state(client, rumble_id)["players"]) - 1
    for _ in range(3 * others + 2):
        _throw(client, rumble_id)
    state = _rumble_state(client, rumble_id)
    first = state["players"][0]
    assert state["current_player_id"] == first["player_id"]
    assert (first["target"], first["visits_left"]) == (40, 1)

    result = _throw(client, rumble_id, "S20", "S20")
    assert (result["is_bust"], result["has_failed"]) == (True, True)
    assert result["eliminated_ids"] == []
    state = _rumble_state(client, rumble_id)
    assert state["players"][0]["target"] is None
    assert state["hurdle"] == 26
