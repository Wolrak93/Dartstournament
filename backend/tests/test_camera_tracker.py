"""Tests for the decision when a dart landed and when the board was emptied."""

import cv2
import numpy as np
import pytest
from camera_simulation import calibrated

from app.camera.tracker import Tracker

T20, D19, D14, D6 = (0, 103), (-50, -110), (-80, 20), (130, 0)


@pytest.fixture(scope="module")
def simulated():
    return calibrated()


@pytest.fixture
def sim(simulated):
    """The simulation with an empty board, the same for every test."""
    scene, _ = simulated
    normal = scene.backgrounds
    scene.rng = np.random.default_rng(7)
    scene.pull()
    yield scene
    scene.backgrounds = normal
    scene.refresh()


@pytest.fixture
def tracker(simulated, sim):
    found = Tracker(simulated[1])
    assert ticks(found, sim) == ["empty"]
    return found


def ticks(tracker, sim, n=5):
    """Feed n pictures and collect the events."""
    events = (tracker.feed(sim.read()) for _ in range(n))
    return [e for e in events if e]


def throw(tracker, sim, *tip):
    sim.throw(tip)
    return ticks(tracker, sim)


def pull(tracker, sim, count=99):
    sim.pull(count)
    return ticks(tracker, sim)


def fields(tracker):
    return [h.field for h in tracker.hits]


def reflection(sim, cams, *cameras):
    """Backgrounds with a bright spot next to the board in some cameras."""
    changed = [b.copy() for b in sim.backgrounds]
    for i in cameras:
        x, y = cams[i].to_px(np.array([0.0, 185.0])).ravel().astype(int)
        colour = (190, 190, 190)
        cv2.ellipse(changed[i], (int(x), int(y)), (45, 9), 0, 0, 360, colour, -1)
    return changed


def show(tracker, sim, backgrounds):
    sim.backgrounds = backgrounds
    sim.refresh()
    return ticks(tracker, sim)


def test_a_visit(tracker, sim):
    assert throw(tracker, sim, *T20) == ["dart"]
    assert throw(tracker, sim, *D19) == ["dart"]
    assert fields(tracker) == ["T20", "19"]
    assert pull(tracker, sim) == ["empty"]
    assert tracker.hits == []


def test_fourth_dart_after_a_false_alarm(tracker, sim):
    for tip in (T20, D19, D14, D6):
        assert throw(tracker, sim, *tip) == ["dart"]
    assert fields(tracker) == ["T20", "19", "14", "6"]


@pytest.mark.parametrize("moment", ["empty board", "darts in the board"])
def test_reflection_in_one_camera_does_not_block_the_next_visit(
    simulated, tracker, sim, moment
):
    """A lasting change in one camera is no dart and not a reason to wait."""
    normal = sim.backgrounds
    changed = reflection(sim, simulated[1], 2)
    if moment == "empty board":
        assert show(tracker, sim, changed) == []
    throw(tracker, sim, *T20)
    throw(tracker, sim, *D19)
    show(tracker, sim, changed)
    assert fields(tracker)[:2] == ["T20", "19"]
    assert pull(tracker, sim) == ["empty"]
    assert tracker.hits == []

    assert show(tracker, sim, normal) == []


def test_start_with_the_stored_empty_board(simulated, sim):
    tracker = Tracker(simulated[1])
    tracker.start(sim.read())
    assert ticks(tracker, sim) == ["empty"]
    assert throw(tracker, sim, *T20) == ["dart"]


def test_start_with_darts_in_the_board_waits(simulated, sim):
    reference = sim.read()
    sim.throw(T20)
    tracker = Tracker(simulated[1])
    tracker.start(reference)
    assert ticks(tracker, sim) == [] and tracker.empty is None
    assert throw(tracker, sim, *D19) == []  # no dart while it is waiting
    assert pull(tracker, sim) == ["empty"]
    assert throw(tracker, sim, *D14) == ["dart"]
    assert fields(tracker) == ["14"]


def test_start_in_other_light_waits_for_set_empty(simulated, sim):
    reference = sim.read()
    sim.backgrounds = reflection(sim, simulated[1], 0, 2)
    sim.refresh()
    tracker = Tracker(simulated[1])
    tracker.start(reference)
    assert ticks(tracker, sim) == [] and tracker.empty is None
    tracker.set_empty()
    assert ticks(tracker, sim) == ["empty"]
    assert throw(tracker, sim, *T20) == ["dart"]


def test_after_hold_only_the_next_visit_counts(tracker, sim):
    events = throw(tracker, sim, *T20)
    assert not tracker.held
    tracker.hold()
    events += throw(tracker, sim, *D19)
    assert tracker.held
    events += pull(tracker, sim)
    assert not tracker.held
    events += throw(tracker, sim, *D14)
    assert events == ["dart", "empty", "dart"]
    assert fields(tracker) == ["14"]


def test_hold_on_an_empty_board_ends_at_once(tracker, sim):
    tracker.hold()
    assert ticks(tracker, sim) == ["empty"]
    assert throw(tracker, sim, *T20) == ["dart"]


def test_hold_forgets_the_pictures_before_it(tracker, sim):
    """They must not be averaged with those after the fault."""
    ticks(tracker, sim, 3)
    tracker.hold()
    assert ticks(tracker, sim, 4) == []
    assert ticks(tracker, sim, 1) == ["empty"]


def test_set_empty_waits_for_a_picture_that_passes_the_check(tracker, sim):
    checked = []

    def check(pictures):
        checked.append(pictures)
        return len(checked) == 3

    tracker.set_empty(check)
    assert ticks(tracker, sim, 9) == [] and tracker.empty is None
    assert len(checked) == 2
    assert ticks(tracker, sim, 4) == ["empty"]
    assert tracker.empty is checked[-1]
    assert throw(tracker, sim, *T20) == ["dart"]


def test_set_empty_ends_a_hold(tracker, sim):
    """After a bumped camera the board never matches the old picture again."""
    throw(tracker, sim, *T20)
    tracker.hold()
    tracker.set_empty()
    assert ticks(tracker, sim) == ["empty"]
    assert throw(tracker, sim, *D19) == ["dart"]
    assert fields(tracker) == ["19"]


def test_a_picture_that_never_gets_quiet_holds(tracker, sim):
    rng = np.random.default_rng(1)
    throw(tracker, sim, *T20)
    clean = sim.clean
    for _ in range(tracker.RESTLESS + 1):
        sim.clean = [np.roll(c, rng.integers(200), 1) for c in clean]
        assert tracker.feed(sim.read()) is None
    assert tracker.restless
    sim.clean = clean
    assert ticks(tracker, sim, 8) == []
    assert not tracker.restless
    assert throw(tracker, sim, *D19) == []  # until the board was emptied
    assert pull(tracker, sim) == ["empty"]
    assert throw(tracker, sim, *D14) == ["dart"]
