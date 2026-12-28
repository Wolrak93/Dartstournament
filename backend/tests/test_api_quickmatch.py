"""API tests for the quickmatch endpoints."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.auth import create_mobile_token

SUGGESTIONS = "/quickmatch/suggestions"
COMPUTER = "/quickmatch/computer-visit"


def _suggest(client: TestClient, player_id: int | None, remaining: int = 100, **body):
    request = {"player_id": player_id, "remaining": remaining, "single_out": False}
    response = client.post(SUGGESTIONS, json=request | body)
    assert response.status_code == 200, response.text
    return response.json()


def _create_player(client: TestClient) -> int:
    return client.post("/players", json={"name": "Lars"}).json()["id"]


def test_guest_gets_the_suggestions_of_a_player_without_a_profile(memory_client):
    player_id = _create_player(memory_client)
    guest = _suggest(memory_client, None)
    assert guest == _suggest(memory_client, player_id)
    assert guest["checkout_suggestion"]["text"]
    assert guest["checkout_plan"]["2"]["40"]
    assert "finish_plan" in guest


def test_suggestions_follow_the_throw_profile(memory_client):
    player_id = _create_player(memory_client)
    token = create_mobile_token(player_id=player_id, name="Lars")
    saved = memory_client.put(
        "/mobile/throw-profile",
        json={"sigma": 10, "strong_sigma": 10, "strong_fields": []},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert saved.is_success
    own = _suggest(memory_client, player_id)
    assert own["checkout_suggestion"]["text"] == "T20 D20"
    assert own != _suggest(memory_client, None)


def test_suggestions_differ_in_single_out(memory_client):
    assert _suggest(memory_client, None, 20) != _suggest(
        memory_client, None, 20, single_out=True
    )


@pytest.mark.parametrize("remaining", [1001, 230, 40, 2])
def test_computer_throws_one_to_three_darts(memory_client, remaining):
    response = memory_client.post(
        COMPUTER, json={"average": 40, "remaining": remaining, "single_out": False}
    )
    assert response.status_code == 200
    darts = response.json()["darts"]
    assert 1 <= len(darts) <= 3
    assert all(0 <= dart["value"] <= 60 and dart["band"] for dart in darts)


@pytest.mark.parametrize("average", [9, 101])
def test_average_out_of_range(memory_client, average):
    response = memory_client.post(
        COMPUTER, json={"average": average, "remaining": 501, "single_out": False}
    )
    assert response.status_code == 422


@pytest.mark.parametrize("path", [SUGGESTIONS, COMPUTER])
@pytest.mark.parametrize(
    ("remaining", "single_out"), [(0, True), (1002, False), (1, False)]
)
def test_impossible_remaining_points(memory_client, path, remaining, single_out):
    body = {"average": 40, "remaining": remaining, "single_out": single_out}
    assert memory_client.post(path, json=body).status_code == 422


def test_nothing_is_saved(memory_client):
    """The player list and the tournaments stay as they were."""
    _suggest(memory_client, None)
    memory_client.post(
        COMPUTER, json={"average": 40, "remaining": 501, "single_out": False}
    )
    assert memory_client.get("/players").json() == []
    assert memory_client.get("/tournaments").json() == []
