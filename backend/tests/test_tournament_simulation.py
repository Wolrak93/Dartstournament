"""Whole tournaments from the draw to the last payout, for every player count."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

# Shows the compared values when a check in the simulation fails.
pytest.register_assert_rewrite("simulation")
from simulation import Simulation  # noqa: E402


@pytest.mark.parametrize("mode", ["swiss", "fixed"])
@pytest.mark.parametrize("player_count", range(9, 14))
def test_whole_tournament(memory_client: TestClient, player_count: int, mode: str):
    Simulation(memory_client, player_count, mode, seed=player_count).run()


@pytest.mark.parametrize("player_count", [9, 12])  # singles and doubles
def test_whole_tournament_without_lightning(
    memory_client: TestClient, player_count: int
):
    Simulation(
        memory_client, player_count, "swiss", seed=player_count, has_lightning=False
    ).run()
