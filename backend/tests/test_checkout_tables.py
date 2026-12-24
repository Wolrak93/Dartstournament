"""Checks every entry of the checkout tables by calculation."""

from __future__ import annotations

from pathlib import Path

import pytest

from app.services.match import _double_out_suggestion, _single_out_suggestion

BACKEND_DATA = Path(__file__).parent.parent / "app" / "data"
FRONTEND_DATA = Path(__file__).parents[2] / "frontend" / "src" / "data"

DOUBLES = {2 * n for n in range(1, 21)} | {50}
FIELDS = {n * factor for n in range(1, 21) for factor in (1, 2, 3)} | {25, 50}


def _value(label: str) -> int:
    if label in ("Bull", "Bullseye"):
        return {"Bull": 25, "Bullseye": 50}[label]
    number = int(label[1:])
    assert 1 <= number <= 20, label
    return number * {"S": 1, "D": 2, "T": 3}[label[0]]


def _can_finish(remaining: int, darts: int, last_fields: set[int]) -> bool:
    if remaining in last_fields:
        return True
    return darts > 1 and any(
        _can_finish(remaining - value, darts - 1, last_fields)
        for value in FIELDS
        if value < remaining
    )


@pytest.mark.parametrize("darts", [1, 2, 3])
@pytest.mark.parametrize("double_out", [True, False])
def test_every_suggestion_is_correct(double_out: bool, darts: int):
    suggest = _double_out_suggestion if double_out else _single_out_suggestion
    last_fields = DOUBLES if double_out else FIELDS
    lowest = 2 if double_out else 1

    for remaining in range(lowest, 231):
        suggestion = suggest(remaining, darts)
        assert suggestion is not None, remaining
        possible = _can_finish(remaining, darts, last_fields)
        assert suggestion.is_finish == possible, suggestion
        left = remaining - sum(_value(label) for label in suggestion.darts)
        if suggestion.is_finish:
            assert left == 0, suggestion
            assert len(suggestion.darts) <= darts, suggestion
            if double_out:
                assert suggestion.darts[-1][0] == "D" or (
                    suggestion.darts[-1] == "Bullseye"
                ), suggestion
        elif suggestion.darts:
            assert left == suggestion.leave >= lowest, suggestion


@pytest.mark.parametrize("name", ["double_out_checkouts", "single_out_checkouts"])
def test_frontend_uses_the_same_table(name: str):
    backend = (BACKEND_DATA / f"{name}.json").read_text(encoding="utf-8")
    assert (FRONTEND_DATA / f"{name}.json").read_text(encoding="utf-8") == backend
