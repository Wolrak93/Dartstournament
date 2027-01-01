"""Tests for the field labels, the calibration and the lines of the darts."""

from types import SimpleNamespace

import numpy as np
import pytest
from camera_simulation import calibrated

from app.camera.calibration import CLICK_ANGLES, fit
from app.camera.fields import field_label, neighbours, polar, wire_distance
from app.camera.lines import FINE, Axis, difference, find_axes, locate, mask, region
from app.services.dartboard import SEGMENTS


@pytest.fixture(scope="module")
def simulated():
    sim, cams = calibrated()
    return SimpleNamespace(cams=cams, pictures=sim.read())


def test_labels():
    points = ((0, 0), (10, 0), (0, 103), (0, 166), (0, 130), (0, 171))
    labels = [field_label(p) for p in points]
    assert labels == ["BE", "B", "T20", "D20", "20", "0"]


def test_wire_distance():
    assert wire_distance((0, 100)) == pytest.approx(1)  # inner wire of the triple
    assert wire_distance(polar(8, 130)) == pytest.approx(130 * np.radians(1))


def test_neighbours_are_sorted_by_distance():
    assert neighbours(polar(8, 130))[0] == "1"  # 20, close to the wire of the 1
    assert neighbours(polar(0, 161))[0] == "D20"
    assert neighbours(polar(0, 130)) == []  # middle of a large field


def test_neighbours_outside_the_board_and_at_the_bull():
    assert neighbours(polar(0, 171)) == ["D20"]
    assert neighbours(polar(0, 169)) == ["0", "20"]  # 1 mm and 7 mm
    assert neighbours((0.0, 7.0))[0] == "BE"
    assert neighbours((0.0, 0.0)) == ["B"]


def test_neighbours_are_limited_by_reach_and_count():
    corner = polar(8.5, 106)  # triple 20 next to its outer wire and the 1
    assert neighbours(corner) == ["T1", "20", "1"]
    assert neighbours(corner, count=1) == ["T1"]
    assert neighbours(corner, reach=0.5) == []


def test_click_order_matches_the_board():
    for name, angle in CLICK_ANGLES.items():
        a, b = (int(n) for n in name.split(" und "))
        i = SEGMENTS.index(a)
        assert SEGMENTS[(i + 1) % 20] == b or SEGMENTS[i - 1] == b
        near = {field_label(polar(angle + d, 130)) for d in (-2, 2)}
        assert near == {str(a), str(b)}


def test_fit_tells_the_cameras_apart(simulated):
    for i, picture in enumerate(simulated.pictures):
        for j, cam in enumerate(simulated.cams):
            points, error = fit(picture, cam)
            assert (points >= 150 and error < 1) == (i == j)


def test_fit_of_a_picture_without_a_board(simulated):
    black = np.zeros((720, 1280, 3), np.uint8)
    points, error = fit(black, simulated.cams[0])
    assert points < 30 and error == float("inf")


def test_line_runs_through_the_middle_of_a_dark_barrel(simulated):
    """On a black field only one edge of a black barrel is clearly visible."""
    cam = simulated.cams[0]
    empty = np.full((720, 1280, 3), 30, np.uint8)
    dart = empty.copy()
    x, y = cam.to_px(np.array([0.0, 60.0])).round().astype(int)
    dart[y - 120 : y, x - 6 : x - 2] = 60  # edge in the light
    dart[y - 120 : y, x - 2 : x + 7] = 34  # the rest: hardly brighter than the board
    diff = difference(empty, dart, region(cam))
    assert not mask(diff)[y - 60, x + 4]
    axis = find_axes(mask(diff, FINE, 30), np.zeros((720, 1280), bool), cam)[0]
    middle = [cam.to_board(np.array([x, y - d])) for d in (20, 60, 100)]
    assert max(axis.distance(m) for m in middle) < 1.2


def line(angle, through, score=60.0):
    """Line of a dart that sticks in "through", seen from the given direction."""
    away = polar(angle, 1.0)
    normal = np.array([-away[1], away[0]])
    point = np.array(through, float)
    return Axis(point, normal, float(normal @ point), away, 200.0, score)


def test_second_line_of_a_camera_is_used_if_the_others_agree():
    """The longest line can be a mixture of two darts."""
    tip = (0.0, 60.0)
    others = [[line(0, tip)], [line(120, tip)]]
    wrong, right = line(240, (15.0, 60.0)), line(240, tip, 50.0)
    alone = locate([*others, [wrong]])
    assert alone.views == 2 and not alone.sure
    both = locate([*others, [wrong, right]])
    assert both.views == 3 and both.sure and np.allclose(both.pos, tip)
