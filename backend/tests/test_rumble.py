"""Tests for the rules of the Rumble."""

import random

import pytest

from app.services.events import EventType
from app.services.match import Dart, DartBand
from app.services.rumble import (
    BASE_HURDLE,
    FINISH_VISITS,
    RumblePlayer,
    RumbleState,
    play_rumble,
    players_at_risk,
)

MISS = Dart(score=0, band=DartBand.MISS)


def S(n: int) -> Dart:  # noqa: N802
    return Dart(score=n, band=DartBand.SINGLE, number=n)


def D(n: int) -> Dart:  # noqa: N802
    return Dart(score=n * 2, band=DartBand.DOUBLE, number=n)


def T(n: int) -> Dart:  # noqa: N802
    return Dart(score=n * 3, band=DartBand.TRIPLE, number=n)


# Scores in setup mode
NOTHING: list[Dart] = []
SCORE_26 = [S(20), S(5), S(1)]
SCORE_40 = [D(20)]
SCORE_60 = [T(20)]
SCORE_80 = [T(20), S(20)]
SCORE_100 = [T(20), D(20)]
SCORE_120 = [T(20), T(20)]

# Checkouts in finish mode
OUT_40 = [D(20)]
OUT_60 = [S(20), D(20)]
OUT_80 = [T(20), D(10)]
OUT_120 = [T(20), S(20), D(20)]

A, B, C, DORA = 1, 2, 3, 4
SPEC_EXAMPLE = [SCORE_40, SCORE_40, SCORE_60, SCORE_26, OUT_40, OUT_60]


def pad(visit: list[Dart]) -> list[Dart]:
    return visit + [MISS] * (3 - len(visit))


def play(order: list[int], *visits: list[Dart]) -> RumbleState:
    return play_rumble(order, [pad(visit) for visit in visits])


def player(state: RumbleState, player_id: int) -> RumblePlayer:
    return next(p for p in state.players if p.player_id == player_id)


# --- Hurdle and modes ---


def test_start():
    state = play([1, 2, 3])
    assert (state.hurdle, state.current_player_id, state.winner_id) == (26, 1, None)
    assert [p.player_id for p in state.players] == [1, 2, 3]
    assert state.outcomes == []


def test_26_is_not_enough():
    state = play([1, 2], SCORE_26)
    assert player(state, 1).target is None
    assert state.outcomes[-1].new_target is None
    assert (state.hurdle, state.current_player_id) == (26, 2)


def test_27_leads_into_finish_mode():
    state = play([1, 2], [S(20), S(7)])
    assert (player(state, 1).target, player(state, 1).remaining) == (27, 27)
    assert player(state, 1).visits_left == 3
    assert state.hurdle == 27
    assert state.outcomes[-1].new_target == 27
    assert state.outcomes[-1].remaining_after is None


def test_equal_score_does_not_beat_the_hurdle():
    state = play([1, 2], SCORE_40, SCORE_40)
    assert player(state, 2).target is None
    assert state.hurdle == 40


def test_failure_lowers_the_hurdle_to_the_next_highest():
    visits = [SCORE_40, SCORE_60] + [NOTHING] * 5
    state = play([1, 2], *visits)
    assert state.outcomes[-1].has_failed
    assert state.hurdle == 60

    state = play([1, 2], *visits, NOTHING)
    assert state.outcomes[-1].has_failed
    assert state.hurdle == 26


def test_highest_player_fails_first():
    state = play(
        [1, 2],
        NOTHING, SCORE_60,
        NOTHING, NOTHING,
        SCORE_80, NOTHING,
        NOTHING, NOTHING,
    )
    assert state.outcomes[-1].player_id == 2
    assert state.outcomes[-1].has_failed
    assert state.hurdle == 80


def test_checkout_of_the_highest_lowers_the_hurdle():
    state = play(
        [1, 2, 3], SCORE_40, SCORE_60, SCORE_80, NOTHING, NOTHING, OUT_80
    )
    assert state.outcomes[-1].eliminated_ids == (1,)
    assert state.hurdle == 60


# --- Finish mode ---


def test_remaining_score_carries_over():
    state = play([1, 2], SCORE_60, NOTHING, [S(20)])
    assert (player(state, 1).remaining, player(state, 1).visits_left) == (40, 2)
    assert player(state, 1).target == 60


def test_bust_costs_a_visit():
    state = play([1, 2], SCORE_40, NOTHING, [T(20)])
    outcome = state.outcomes[-1]
    assert (outcome.is_bust, outcome.total, outcome.remaining_after) == (True, 0, 40)
    assert (player(state, 1).remaining, player(state, 1).visits_left) == (40, 2)


def test_finish_needs_a_double():
    state = play([1, 2], SCORE_40, NOTHING, [S(20), S(20)])
    assert state.outcomes[-1].is_bust
    assert not state.outcomes[-1].is_checkout
    assert player(state, 1).target == 40


def test_checkout_in_the_third_visit():
    state = play(
        [1, 2], SCORE_40, NOTHING, NOTHING, NOTHING, NOTHING, NOTHING, OUT_40
    )
    assert state.outcomes[-1].is_checkout
    assert not state.outcomes[-1].has_failed
    assert state.winner_id == 1


def test_failed_player_is_not_safe():
    state = play([1, 2], SCORE_40, *[NOTHING] * 6)
    assert state.outcomes[-1].has_failed
    assert not player(state, 1).is_safe
    assert player(state, 1).target is None
    assert player(state, 1).remaining is None
    assert player(state, 1).visits_left == 0


# --- Checkout and elimination ---


def test_example_of_the_spec():
    order = [A, B, C, DORA]
    state = play(order, *SPEC_EXAMPLE[:5])
    assert state.outcomes[-1].eliminated_ids == (B, DORA)
    assert (state.hurdle, state.current_player_id) == (60, C)
    assert player(state, A).is_safe

    state = play(order, *SPEC_EXAMPLE)
    assert state.outcomes[-1].eliminated_ids == (A,)
    assert (state.winner_id, state.current_player_id) == (C, None)


def test_only_the_lowest_number_is_out_if_all_are_in_finish_mode():
    state = play([1, 2, 3], SCORE_40, SCORE_60, SCORE_80, OUT_40)
    assert state.outcomes[-1].eliminated_ids == (2,)


def test_a_safe_player_survives_a_finish_player():
    state = play(
        [1, 2, 3, 4], SCORE_40, SCORE_60, SCORE_80, SCORE_100, OUT_40, OUT_80
    )
    assert [o.eliminated_ids for o in state.outcomes[-2:]] == [(2,), (4,)]


def test_lowest_checkout_is_out_among_safe_players():
    state = play(
        [1, 2, 3, 4, 5],
        SCORE_40, SCORE_60, SCORE_80, SCORE_100, SCORE_120,
        OUT_40, OUT_80, OUT_120,
    )
    assert [o.eliminated_ids for o in state.outcomes[-3:]] == [(2,), (4,), (1,)]
    assert state.winner_id is None
    assert state.current_player_id == 3


def test_safety_ends_with_the_next_turn():
    visits = [SCORE_40, SCORE_60, SCORE_80, OUT_40]
    state = play([1, 2, 3], *visits)
    assert player(state, 1).is_safe

    state = play([1, 2, 3], *visits, NOTHING)
    assert state.current_player_id == 1
    assert not player(state, 1).is_safe

    state = play([1, 2, 3], *visits, NOTHING, NOTHING, OUT_80)
    assert state.outcomes[-1].eliminated_ids == (1,)
    assert state.winner_id == 3


def test_eliminated_players_are_skipped():
    state = play([1, 2, 3], SCORE_40, SCORE_60, SCORE_80, OUT_40)
    assert state.current_player_id == 3


def test_players_who_are_out_together_share_the_position():
    state = play([A, B, C, DORA], *SPEC_EXAMPLE)
    assert [p.out_position for p in state.players] == [2, 1, None, 1]


def test_no_visit_after_the_end():
    with pytest.raises(ValueError):
        play([A, B, C, DORA], *SPEC_EXAMPLE, NOTHING)


# --- Events ---


def test_no_remaining_score_events_in_setup_mode():
    state = play([1, 2], [T(20), T(20), T(20)])
    types = {e.event_type for e in state.outcomes[-1].events}
    assert EventType.GEWORFEN_180 in types
    assert not types & {
        EventType.BOGEY, EventType.REST_170, EventType.KACK_REST, EventType.BUST,
    }


def test_a_double_in_setup_mode_is_no_finish():
    state = play([1, 2], [S(20), S(7), D(1)])
    types = {e.event_type for e in state.outcomes[-1].events}
    assert EventType.DOPPEL_TREFFER in types
    assert not types & {EventType.MAD_HOUSE, EventType.ODD_FINISH}


def test_events_in_finish_mode_have_no_bonus():
    state = play([1, 2], SCORE_40, NOTHING, OUT_40)
    events = state.outcomes[-1].events
    assert EventType.DOPPEL_TREFFER in {e.event_type for e in events}
    assert all(e.bonus_value == 0 for o in state.outcomes for e in o.events)


def test_remaining_score_events_in_finish_mode():
    state = play([1, 2], SCORE_40, NOTHING, [S(19), S(18)])
    assert EventType.KACK_REST in {e.event_type for e in state.outcomes[-1].events}


# --- Replay ---


def test_undo_restores_everybody():
    order = [A, B, C, DORA]
    before = play(order, *SPEC_EXAMPLE[:4])
    play(order, *SPEC_EXAMPLE[:5])
    assert play(order, *SPEC_EXAMPLE[:4]) == before
    assert all(p.out_position is None for p in before.players)
    assert (before.hurdle, before.current_player_id) == (60, A)


def random_dart(rng: random.Random) -> Dart:
    return rng.choice([S, S, S, D, T])(rng.randint(1, 20))


def test_random_games_keep_the_rules():
    rng = random.Random(26)
    for _ in range(200):
        order = list(range(1, rng.randint(7, 11) + 1))
        rng.shuffle(order)
        visits: list[list[Dart]] = []
        state = play_rumble(order, visits)
        while state.winner_id is None:
            assert len(visits) < 5000
            thrower = player(state, state.current_player_id)
            rest = thrower.remaining
            if rest and rest <= 40 and rest % 2 == 0 and rng.random() < 0.7:
                visits.append(pad([D(rest // 2)]))
            else:
                visits.append([random_dart(rng) for _ in range(3)])
            at_risk = players_at_risk(state)
            assert bool(at_risk) == (thrower.target is not None)
            state = play_rumble(order, visits)
            if state.outcomes[-1].is_checkout:
                assert list(state.outcomes[-1].eliminated_ids) == at_risk

            targets = [p.target for p in state.players if p.target is not None]
            assert len(targets) == len(set(targets))
            assert state.hurdle == max(targets, default=BASE_HURDLE)
            assert all(
                1 <= p.visits_left <= FINISH_VISITS
                for p in state.players
                if p.target is not None
            )
            safe = [
                p.last_checkout
                for p in state.players
                if p.is_safe and p.out_position is None
            ]
            assert len(safe) == len(set(safe))
            outcome = state.outcomes[-1]
            assert outcome.player_id not in outcome.eliminated_ids
            assert bool(outcome.eliminated_ids) == outcome.is_checkout

        still_in = [p for p in state.players if p.out_position is None]
        assert [p.player_id for p in still_in] == [state.winner_id]
