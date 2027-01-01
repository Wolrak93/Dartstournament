"""Assignment of the camera darts to the visits. Numbers as the entry sends them."""

from __future__ import annotations

import pytest

from app.services.camera_visits import MAX_DARTS, MAX_WAITING, CameraDart, CameraVisits


@pytest.fixture
def v() -> CameraVisits:
    return CameraVisits()


def fields(v: CameraVisits) -> list[str]:
    return [dart.field for dart in v.shown]


def throw(v: CameraVisits, *thrown: str) -> None:
    for field in thrown:
        v.dart(field, True, ["20"])


def enter(
    v: CameraVisits,
    visit: int,
    leg: int = 1,
    game: str = "match:1",
    may_skip: bool = False,
) -> None:
    v.enter(game, leg, visit, may_skip=may_skip)


# ---- visits in order ----


def test_darts_appear_in_the_order_of_landing(v):
    enter(v, 0)
    v.dart("T20", True, ["20"])
    v.dart("5", False, ["20", "D5"])
    assert v.shown == [
        CameraDart(1, "T20", True, ("20",)),
        CameraDart(2, "5", False, ("20", "D5")),
    ]


def test_ids_begin_where_they_are_told_to():
    v = CameraVisits(first_id=500)
    enter(v, 0)
    throw(v, "T20", "T20")
    assert [dart.id for dart in v.shown] == [500, 501]


def test_darts_of_the_next_player_wait(v):
    enter(v, 0)
    throw(v, "T20")
    v.emptied()
    throw(v, "5")
    assert fields(v) == ["T20"]
    enter(v, 1)
    assert fields(v) == ["5"]


def test_several_visits_wait(v):
    enter(v, 0)
    for field in ("1", "2", "3"):
        throw(v, field)
        v.emptied()
    shown = []
    for visit in range(4):
        enter(v, visit)
        shown.append(fields(v))
    assert shown == [["1"], ["2"], ["3"], []]


def test_confirmed_before_the_board_is_emptied(v):
    """A dart that was recognised too late, or a finish or bust with fewer darts."""
    enter(v, 0)
    throw(v, "D20")
    enter(v, 1)
    throw(v, "1")
    assert fields(v) == []
    v.emptied()
    throw(v, "19")
    assert fields(v) == ["19"]
    enter(v, 0)
    assert fields(v) == ["D20"]


def test_finish_or_bust_with_one_dart_then_pulled_then_confirmed(v):
    enter(v, 0)
    throw(v, "D20")
    v.emptied()
    enter(v, 1)
    assert fields(v) == []
    throw(v, "19")
    assert fields(v) == ["19"]


def test_board_emptied_twice(v):
    enter(v, 0)
    throw(v, "T20")
    v.emptied()
    v.emptied()
    assert fields(v) == ["T20"]
    throw(v, "5")
    enter(v, 1)
    assert fields(v) == ["5"]


def test_visit_by_hand_while_the_next_player_throws_already(v):
    """Non-goal of the spec: the darts come one visit too early, but only once."""
    enter(v, 0)
    throw(v, "5")
    v.remove(v.shown[0].id)
    enter(v, 1)
    throw(v, "1")
    assert fields(v) == []
    v.emptied()
    enter(v, 2)
    throw(v, "19")
    assert fields(v) == ["19"]


# ---- the table of the spec ----


def test_same_number_changes_nothing(v):
    enter(v, 0)
    throw(v, "T20")
    enter(v, 0)
    throw(v, "5")
    before = v.shown
    enter(v, 0)
    assert v.shown == before
    assert fields(v) == ["T20", "5"]


def test_correction_brings_the_darts_back_and_forth(v):
    enter(v, 0)
    throw(v, "T20")
    v.emptied()
    enter(v, 1)
    throw(v, "5")
    enter(v, 0)
    assert fields(v) == ["T20"]
    throw(v, "1")  # the next player goes on
    assert fields(v) == ["T20"]
    enter(v, 1)
    assert fields(v) == ["5", "1"]
    enter(v, 0)
    enter(v, 1)
    assert fields(v) == ["5", "1"]


def test_correction_of_a_visit_without_camera_darts(v):
    enter(v, 0)
    enter(v, 1)
    throw(v, "5")
    enter(v, 0)
    assert fields(v) == []
    enter(v, 1)
    assert fields(v) == ["5"]


def test_correction_of_a_visit_without_camera_darts_before_the_next_dart(v):
    enter(v, 0)
    enter(v, 1)
    enter(v, 0)
    throw(v, "5")
    assert fields(v) == []
    enter(v, 1)
    assert fields(v) == ["5"]


def test_two_corrections_in_a_row(v):
    for visit, field in enumerate(("1", "2", "3")):
        enter(v, visit)
        throw(v, field)
        v.emptied()
    shown = []
    for visit in (1, 0, 1, 2):
        enter(v, visit)
        shown.append(fields(v))
    assert shown == [["2"], ["1"], ["2"], ["3"]]


def test_numbers_jump_against_the_computer(v):
    enter(v, 0)
    throw(v, "T20")
    v.emptied()
    shown = []
    enter(v, 2, may_skip=True)
    throw(v, "5")
    for visit in (2, 0, 2):
        enter(v, visit, may_skip=True)
        shown.append(fields(v))
    assert shown == [["5"], ["T20"], ["5"]]


def test_several_visits_confirmed_during_an_outage(v):
    """Otherwise all later darts of the leg would appear one visit late."""
    enter(v, 0)
    throw(v, "1")
    v.emptied()
    enter(v, 1)
    for field in ("2", "3"):
        throw(v, field)
        v.emptied()
    throw(v, "4")
    enter(v, 3)
    assert fields(v) == []
    throw(v, "5")  # still the same visit in the board
    assert fields(v) == []
    v.emptied()
    throw(v, "6")
    shown = [fields(v)]
    for visit in (2, 1, 0, 3):
        enter(v, visit)
        shown.append(fields(v))
    assert shown == [["6"], [], [], ["1"], ["6"]]


def test_several_visits_confirmed_while_the_board_is_empty(v):
    enter(v, 0)
    for field in ("1", "2"):
        throw(v, field)
        v.emptied()
    enter(v, 2)
    assert fields(v) == []
    throw(v, "3")
    assert fields(v) == ["3"]


def test_jump_over_known_visits_only(v):
    """After a correction, or with an outdated number, nothing is missing."""
    for visit, field in enumerate(("1", "2", "3", "4")):
        enter(v, visit)
        throw(v, field)
        if visit < 3:
            v.emptied()
    enter(v, 1)
    enter(v, 3)
    throw(v, "5")
    assert fields(v) == ["4", "5"]
    enter(v, 1)
    enter(v, 4)  # from a known visit over an unknown one
    assert fields(v) == []
    shown = []
    for visit in (3, 2, 1):
        enter(v, visit)
        shown.append(fields(v))
    assert shown == [[], ["3"], ["2"]]


def test_outdated_number_of_a_phone_that_wakes_up(v):
    enter(v, 0)
    throw(v, "1")
    v.emptied()
    enter(v, 1)
    throw(v, "2")
    v.emptied()
    enter(v, 2)
    throw(v, "3")
    enter(v, 1)
    throw(v, "4")
    enter(v, 2)
    assert fields(v) == ["3", "4"]


def test_correction_of_a_visit_from_before_the_restart_of_the_backend(v):
    enter(v, 5)
    throw(v, "T20")
    enter(v, 4)
    assert fields(v) == []
    enter(v, 5)
    assert fields(v) == ["T20"]


def test_every_visit_from_before_the_restart_has_no_camera_darts(v):
    enter(v, 5)
    throw(v, "1")
    shown = []
    for visit in (3, 4, 5):
        enter(v, visit)
        shown.append(fields(v))
    assert shown == [[], [], ["1"]]


# ---- another game or leg, warm-up ----


@pytest.mark.parametrize("new", [("match:1", 2), ("match:2", 1)])
def test_new_game_or_leg_ignores_the_board_until_it_is_empty(v, new):
    game, leg = new
    enter(v, 0)
    throw(v, "D20")
    enter(v, 0, leg, game)
    assert fields(v) == []
    throw(v, "1")
    assert fields(v) == []
    v.emptied()
    throw(v, "19")
    assert fields(v) == ["19"]


def test_new_leg_after_the_board_was_emptied(v):
    enter(v, 0)
    throw(v, "D20")
    v.emptied()
    enter(v, 0, leg=2)
    throw(v, "19")
    assert fields(v) == ["19"]


def test_new_leg_forgets_waiting_visits_and_the_table(v):
    enter(v, 0)
    throw(v, "1")
    v.emptied()
    enter(v, 1)
    for field in ("2", "3"):
        throw(v, field)
        v.emptied()
    enter(v, 0, leg=2)
    assert fields(v) == []
    enter(v, 1, leg=2)
    assert fields(v) == []


def test_closed_visit_stays_closed_in_a_new_leg(v):
    enter(v, 0)
    throw(v, "D20")
    enter(v, 1)
    enter(v, 0, leg=2)
    throw(v, "1")
    assert fields(v) == []


def test_warm_up_does_not_count(v):
    throw(v, "1")
    v.emptied()
    throw(v, "2")
    assert fields(v) == []
    enter(v, 0)
    throw(v, "3")
    assert fields(v) == []
    v.emptied()
    throw(v, "T20")
    assert fields(v) == ["T20"]


# ---- removed darts ----


def test_removed_dart_stays_away(v):
    enter(v, 0)
    throw(v, "1", "T20")
    v.remove(v.shown[0].id)
    assert fields(v) == ["T20"]
    throw(v, "5")
    enter(v, 0)
    assert fields(v) == ["T20", "5"]
    enter(v, 1)
    enter(v, 0)
    assert fields(v) == ["T20", "5"]


def test_remove_after_going_back(v):
    enter(v, 0)
    throw(v, "1", "T20")
    enter(v, 1)
    enter(v, 0)
    v.remove(v.shown[0].id)
    enter(v, 1)
    enter(v, 0)
    assert fields(v) == ["T20"]


def test_ids_are_not_used_again(v):
    enter(v, 0)
    throw(v, "1")
    removed = v.shown[0].id
    v.remove(removed)
    throw(v, "T20")
    v.remove(removed)
    assert fields(v) == ["T20"]


def test_visit_goes_on_after_its_only_dart_was_removed(v):
    enter(v, 0)
    throw(v, "1")
    v.remove(v.shown[0].id)
    throw(v, "T20")
    assert fields(v) == ["T20"]
    enter(v, 1)
    throw(v, "5")
    assert fields(v) == []


@pytest.mark.parametrize("removed_first", [True, False])
def test_false_alarm_before_the_throw_does_not_hide_the_darts(v, removed_first):
    """Otherwise every later visit of the leg would show the darts of the last one."""
    enter(v, 0)
    throw(v, "1")
    false_alarm = v.shown[0].id
    if removed_first:
        v.remove(false_alarm)
        v.emptied()
    else:
        v.emptied()
        v.remove(false_alarm)
    throw(v, "T20")
    assert fields(v) == ["T20"]


def test_all_darts_of_a_visit_deleted_after_the_next_player_has_thrown(v):
    """The known cost: the darts of the next player come early, the rest is missing."""
    enter(v, 0)
    throw(v, "1")
    v.emptied()
    throw(v, "5")
    v.remove(v.shown[0].id)
    assert fields(v) == ["5"]
    throw(v, "20")
    assert fields(v) == ["5", "20"]
    enter(v, 1)
    throw(v, "19")
    assert fields(v) == []
    v.emptied()
    throw(v, "T20")
    assert fields(v) == ["T20"]


# ---- interruption and limits ----


def test_interrupted_visit_gets_no_more_darts(v):
    enter(v, 0)
    throw(v, "T20")
    v.interrupted()
    throw(v, "1")
    assert fields(v) == ["T20"]
    v.emptied()
    throw(v, "5")
    assert fields(v) == ["T20"]
    enter(v, 1)
    assert fields(v) == ["5"]


def test_interrupted_between_two_visits(v):
    enter(v, 0)
    v.interrupted()
    throw(v, "1")
    assert fields(v) == []
    v.emptied()
    throw(v, "5")
    assert fields(v) == ["5"]


def test_game_goes_on_while_the_cameras_are_off(v):
    enter(v, 0)
    throw(v, "T20")
    v.emptied()
    throw(v, "5")
    v.interrupted()
    shown = []
    for visit in (1, 2, 3):
        enter(v, visit)
        shown.append(fields(v))
    v.emptied()
    throw(v, "19")
    shown.append(fields(v))
    enter(v, 2)
    shown.append(fields(v))
    enter(v, 1)
    shown.append(fields(v))
    assert shown == [["5"], [], [], ["19"], [], ["5"]]


def test_waiting_visits_are_limited(v):
    enter(v, 0)
    for number in range(MAX_WAITING + 3):
        throw(v, str(number))
        v.emptied()
    throw(v, "25")
    enter(v, 1)
    throw(v, "1")  # its first dart was ignored
    v.emptied()
    throw(v, "T20")
    shown = []
    for visit in range(MAX_WAITING + 2):
        enter(v, visit)
        shown.append(fields(v))
    assert shown == [[str(n)] for n in range(MAX_WAITING)] + [["T20"], []]


def test_darts_of_a_visit_are_limited(v):
    enter(v, 0)
    throw(v, *["1"] * (MAX_DARTS + 1))
    assert len(v.shown) == MAX_DARTS
    v.emptied()
    throw(v, "5")
    enter(v, 1)
    assert fields(v) == ["5"]
