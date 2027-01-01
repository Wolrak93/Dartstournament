"""Tests for the camera program, with fake devices that show the simulated board."""

import base64
import json
import subprocess
import sys
import time
from pathlib import Path

import cv2
import numpy as np
import pytest
from camera_simulation import calibrated

from app.camera import detection, devices
from app.camera.devices import DeviceInfo
from app.camera.tracker import Tracker
from app.camera.worker import FEEDS_PER_SECOND, Worker

BACKEND = Path(__file__).parent.parent
BOARD, WEBCAM = "0BDA:5844", "1BCF:28C4"
T20, D19, D14 = (0, 103), (-50, -110), (-80, 20)
START, CHANGE = 8, 6  # rounds until the detection is ready, or has seen a dart


class FakeDevice:
    def __init__(self, hardware, info):
        self.hardware, self.info = hardware, info
        self.exposure = None  # automatic

    def read(self):
        return self.hardware.picture(self.info.index)

    def lock_exposure(self):
        self.exposure = -4.0 - self.info.index
        return self.exposure

    def set_exposure(self, value):
        self.exposure = value

    def close(self):
        self.hardware.open.remove(self)


class Hardware:
    """The laptop: a webcam at index 0 and three cameras behind it."""

    def __init__(self, read):
        self.read = read  # one picture per camera at the board
        self.infos = [DeviceInfo(0, "Webcam", WEBCAM)]
        self.infos += [DeviceInfo(i, f"USB {i}", BOARD) for i in (1, 2, 3)]
        self.views = {1: 0, 2: 1, 3: 2}  # which camera Windows shows at an index
        self.lost, self.blocked = set(), set()
        self.search_fails = False
        self.open, self.opened = [], []
        self.next_round()

    def next_round(self):
        self.frames = self.read()

    def picture(self, index):
        if index in self.lost:
            return None
        if index not in self.views:
            return np.zeros((720, 1280, 3), np.uint8)
        return self.frames[self.views[index]]

    def list_devices(self):
        if self.search_fails:
            raise RuntimeError(f"DirectShow failed: {self.search_fails}")
        return list(self.infos)

    def open_device(self, info):
        if info.index in self.blocked:
            raise OSError("busy")
        assert info.index not in [d.info.index for d in self.open], "still open"
        device = FakeDevice(self, info)
        self.open.append(device)
        self.opened.append(info)
        return device


class Bench:
    """A worker with fake hardware and a fake clock."""

    def __init__(self, read, data_dir, calibrations=None):
        self.now = 100.0
        self.board = read
        self.hardware = Hardware(read)
        self.sent = []
        self.data_dir = data_dir
        self.calibrations = calibrations
        self.worker = Worker(
            self.hardware.list_devices,
            self.hardware.open_device,
            lambda message: self.sent.append(json.loads(json.dumps(message))),
            data_dir,
            clock=lambda: self.now,
        )

    def run(self, rounds):
        for _ in range(rounds):
            self.now += 1.01 / FEEDS_PER_SECOND
            self.hardware.next_round()
            self.worker.step()

    def command(self, cmd, **values):
        self.worker.handle({"cmd": cmd, **values})

    def detect(self, rounds=START):
        self.command(
            "detect",
            kinds=[BOARD] * 3,
            exposures=[-5.0, -6.0, -7.0],
            calibrations=self.calibrations,
        )
        self.run(rounds)

    def messages(self, kind):
        return [m for m in self.sent if m["type"] == kind]

    @property
    def states(self):
        return [m["state"] for m in self.messages("state")]

    @property
    def errors(self):
        return [m["text"] for m in self.messages("error")]

    @property
    def fields(self):
        return [m["field"] for m in self.messages("dart")]

    @property
    def events(self):
        return [m["type"] for m in self.sent if m["type"] in ("dart", "empty")]


def store_reference(folder, pictures):
    for i, picture in enumerate(pictures):
        data = cv2.imencode(".png", picture)[1].tobytes()
        (folder / f"empty_{i}.png").write_bytes(data)


def two_readings(sim):
    """Read every scene only twice, because that takes most of the time."""
    known = []  # scene and its pictures

    def read():
        if not known or known[0] is not sim.clean:
            known[:] = [sim.clean, sim.read(), sim.read()]
        known[1:] = known[:0:-1]
        return [picture.copy() for picture in known[1]]

    return read


def cover(picture):
    """Somebody stands in front of the camera."""
    return np.full_like(picture, 60)


def decode(jpeg):
    data = np.frombuffer(base64.b64decode(jpeg), np.uint8)
    return cv2.imdecode(data, cv2.IMREAD_COLOR)


@pytest.fixture(scope="module")
def simulated():
    return calibrated()


@pytest.fixture
def sim(simulated):
    """The simulation with an empty board, the same for every test."""
    scene, _ = simulated
    scene.rng = np.random.default_rng(7)
    scene.pull()
    return scene


@pytest.fixture
def new_bench(simulated, sim, tmp_path):
    """The cameras at the board, without a stored picture of the empty board."""
    views = [{"size": list(c.size), "params": c.p.tolist()} for c in simulated[1]]
    return Bench(two_readings(sim), tmp_path, views)


@pytest.fixture
def bench(new_bench):
    store_reference(new_bench.data_dir, new_bench.board())
    return new_bench


@pytest.fixture
def plain(tmp_path):
    """Cameras that do not show a board: cheap, for everything but the detection."""
    grey = np.random.default_rng(1).integers(90, 110, (720, 1280, 3), np.uint8)
    return Bench(lambda: [grey.copy() for _ in range(3)], tmp_path)


def throw(bench, sim, tip, rounds=CHANGE):
    sim.throw(tip)
    bench.run(rounds)


def pull(bench, sim, rounds=CHANGE):
    sim.pull()
    bench.run(rounds)


# ---- detection ----


def test_detects_a_visit(bench, sim):
    bench.detect()
    assert bench.states == ["starting", "ready"]
    throw(bench, sim, T20)
    throw(bench, sim, D19)
    pull(bench, sim)
    dart = {"type": "dart", "field": "T20", "sure": True, "neighbours": ["20"]}
    assert bench.messages("dart")[0] == dart
    assert bench.fields == ["T20", "19"]
    assert bench.events == ["empty", "dart", "dart", "empty"]
    assert bench.states == ["starting", "ready"]
    cameras = [
        {"index": i, "name": f"USB {i}", "number": i, "ok": True} for i in (1, 2, 3)
    ]
    assert bench.messages("state")[-1]["cameras"] == cameras


def test_webcam_is_never_opened_for_the_detection(bench):
    bench.detect()
    assert [info.kind for info in bench.hardware.opened] == [BOARD] * 3


def test_swapped_cameras_give_the_same_fields(bench, sim):
    bench.hardware.views = {1: 2, 2: 0, 3: 1}
    bench.detect()
    throw(bench, sim, T20)
    throw(bench, sim, D19)
    assert bench.states == ["starting", "ready"]
    assert bench.fields == ["T20", "19"]
    # The exposures belong to the calibrations
    exposures = {d.info.index: d.exposure for d in bench.hardware.open}
    assert exposures == {1: -7.0, 2: -5.0, 3: -6.0}


def test_moved_camera_asks_for_a_new_calibration(bench, sim):
    turn = cv2.getRotationMatrix2D((640, 360), 5, 1)

    def moved():
        first, *others = bench.board()
        return [cv2.warpAffine(first, turn, (1280, 720)), *others]

    bench.hardware.read = moved
    bench.detect()
    assert bench.states == ["starting"]  # a hand could be in front of the camera
    bench.now += 10
    bench.run(1)
    sim.throw(T20)
    bench.now += 5
    bench.run(CHANGE)
    assert bench.states[-1] == "recalibrate" and bench.events == []

    # Moved back: it goes on by itself, but not with the dart in the board
    bench.hardware.read = bench.board
    bench.run(2)
    assert bench.states[-1] == "recalibrate"
    bench.now += 5
    bench.run(START)
    assert bench.states[-1] == "board_unknown" and bench.events == []
    pull(bench, sim)
    assert bench.states[-1] == "ready" and bench.events == ["empty"]


def test_without_a_reference_it_waits_for_the_button(new_bench, sim):
    bench = new_bench
    bench.detect()
    assert bench.states == ["starting", "board_unknown"] and bench.events == []
    bench.command("board_empty")
    bench.run(CHANGE)
    assert bench.states == ["starting", "board_unknown", "ready"]
    assert bench.events == ["empty"]
    names = sorted(p.name for p in bench.data_dir.iterdir())
    assert names == ["empty_0.png", "empty_1.png", "empty_2.png"]
    # The next start knows the empty board
    bench.sent.clear()
    bench.detect()
    assert bench.states == ["starting", "ready"]


@pytest.mark.parametrize("camera", [0, 1, 2])
def test_the_button_waits_until_all_cameras_see_the_board(new_bench, sim, camera):
    bench = new_bench
    bench.detect()

    def covered():
        pictures = bench.board()
        pictures[camera] = cover(pictures[camera])
        return pictures

    bench.hardware.read = covered
    bench.command("board_empty")
    bench.run(3 * CHANGE)
    assert bench.states == ["starting", "board_unknown"] and bench.events == []
    assert list(bench.data_dir.iterdir()) == []
    bench.hardware.read = bench.board
    bench.run(2 * CHANGE)
    assert bench.states[-1] == "ready" and bench.events == ["empty"]
    assert len(list(bench.data_dir.iterdir())) == 3
    throw(bench, sim, T20)
    assert bench.fields == ["T20"]


def test_the_picture_for_the_button_is_checked_once_a_second(bench, monkeypatch):
    bench.detect()
    checks = []
    monkeypatch.setattr(detection, "shows_board", lambda *_: checks.append(bench.now))
    bench.command("board_empty")
    bench.run(5 * FEEDS_PER_SECOND)
    assert 3 <= len(checks) <= 5
    assert min(b - a for a, b in zip(checks, checks[1:])) >= 1


def test_the_button_cannot_find_the_board_of_a_bumped_camera(new_bench, sim):
    bench = new_bench
    bench.detect()

    def bumped():
        first, *others = bench.board()
        return [np.roll(first, 4, 1), *others]

    bench.hardware.read = bumped
    bench.command("board_empty")
    bench.run(9 * FEEDS_PER_SECOND)
    assert bench.states[-1] == "board_unknown"
    bench.run(3 * FEEDS_PER_SECOND)
    assert bench.states[-1] == "recalibrate" and bench.events == []
    assert list(bench.data_dir.iterdir()) == []
    bench.hardware.read = bench.board
    bench.run(2 * CHANGE)
    assert bench.states[-1] == "ready" and bench.events == ["empty"]
    throw(bench, sim, T20)
    assert bench.fields == ["T20"]


def test_a_short_cover_after_the_button_needs_no_calibration(bench):
    bench.detect()
    for _ in range(2):  # the second time starts from the beginning
        bench.hardware.read = lambda: [cover(p) for p in bench.board()]
        bench.command("board_empty")
        bench.run(8 * FEEDS_PER_SECOND)
        assert bench.states[-1] == "board_unknown"
        bench.hardware.read = bench.board
        bench.run(2 * CHANGE)
        assert bench.states[-1] == "ready"
    assert "recalibrate" not in bench.states


def test_found_again_after_a_loss_it_waits_for_the_empty_board(bench, sim):
    """The time without a fitting picture is over when the cameras are assigned."""
    sim.throw(T20)
    bench.detect()
    bench.hardware.lost = {2}
    bench.run(1)
    bench.now += 5
    bench.run(2)
    bench.hardware.lost = set()
    bench.hardware.read = lambda: [cover(p) for p in bench.board()]
    bench.run(3)
    bench.now += 10
    bench.run(1)
    assert bench.states[-1] == "recalibrate"
    bench.hardware.read = bench.board
    bench.now += 5
    bench.run(START)
    assert bench.states[-1] == "board_unknown"
    pull(bench, sim)
    assert bench.states[-1] == "ready"


@pytest.mark.parametrize("damage", ["half", "nothing in it", "other size"])
def test_unreadable_reference_counts_as_missing(bench, damage):
    path = bench.data_dir / "empty_1.png"
    data = path.read_bytes()
    small = cv2.imencode(".png", np.zeros((480, 640, 3), np.uint8))[1].tobytes()
    broken = {"half": data[: len(data) // 2], "nothing in it": b"", "other size": small}
    path.write_bytes(broken[damage])
    bench.detect()
    assert bench.states == ["starting", "board_unknown"] and bench.events == []


def test_start_with_darts_in_the_board(bench, sim):
    sim.throw(T20)
    bench.detect()
    assert bench.states == ["starting", "board_unknown"]
    pull(bench, sim)
    throw(bench, sim, D19)
    assert bench.states[-1] == "ready"
    assert bench.events == ["empty", "dart"] and bench.fields == ["19"]


def test_reference_is_stored_at_most_once_a_minute(bench, sim):
    path = bench.data_dir / "empty_0.png"

    def stored():
        written = path.read_bytes() != b"old"
        path.write_bytes(b"old")
        return written

    bench.detect()
    assert stored()
    throw(bench, sim, T20)
    pull(bench, sim)
    assert bench.events[-1] == "empty" and not stored()
    bench.command("board_empty")
    bench.run(CHANGE)
    assert stored()
    bench.now += 60
    throw(bench, sim, T20)
    pull(bench, sim)
    assert stored()


# ---- faults ----


def test_lost_picture_and_recovery(bench, sim):
    bench.detect()
    throw(bench, sim, T20)
    bench.hardware.lost = {2}
    bench.run(1)
    assert [c["ok"] for c in bench.messages("state")[-1]["cameras"]] == [1, 0, 1]
    throw(bench, sim, D19)
    bench.hardware.lost = set()
    bench.run(CHANGE)
    assert bench.states[-2:] == ["no_picture", "board_unknown"]
    pull(bench, sim)
    throw(bench, sim, D14)
    assert bench.states[-3:] == ["no_picture", "board_unknown", "ready"]
    assert bench.fields == ["T20", "14"]
    assert bench.events == ["empty", "dart", "empty", "dart"]
    assert len(bench.hardware.opened) == 3


def test_replugged_cameras_are_opened_and_assigned_again(bench, sim):
    def numbers():
        cameras = bench.messages("state")[-1]["cameras"]
        return {c["index"]: c["number"] for c in cameras}

    bench.detect()
    throw(bench, sim, T20)
    bench.hardware.lost = {2}
    unplugged = bench.hardware.infos.pop(2)
    bench.run(1)
    assert numbers() == {1: 1, 2: 2, 3: 3}
    bench.now += 5
    bench.run(2)
    assert numbers() == {1: None, 3: None}  # Windows may have numbered them anew
    assert bench.states[-1] == "no_picture" and bench.hardware.open == []
    sim.throw(D19)
    bench.hardware.lost = set()
    bench.hardware.infos.append(unplugged)
    bench.hardware.views = {1: 1, 2: 2, 3: 0}
    bench.now += 5
    bench.run(START)
    assert bench.states[-1] == "board_unknown"
    assert numbers() == {3: 1, 1: 2, 2: 3}
    pull(bench, sim)
    assert bench.states[-1] == "ready"
    throw(bench, sim, D14)
    assert bench.fields == ["T20", "14"]
    assert bench.events == ["empty", "dart", "empty", "dart"]


def test_too_much_movement(bench, sim, monkeypatch):
    monkeypatch.setattr(Tracker, "RESTLESS", 5)
    bench.detect()
    throw(bench, sim, T20)
    shifts = iter(range(40, 1000, 40))

    def shaking():
        shift = next(shifts)
        return [np.roll(picture, shift, 1) for picture in bench.board()]

    bench.hardware.read = shaking
    bench.run(6)
    assert bench.states[-1] == "restless"
    bench.hardware.read = bench.board
    throw(bench, sim, D19)
    assert bench.states[-2:] == ["restless", "board_unknown"]
    pull(bench, sim)
    assert bench.states[-1] == "ready"
    throw(bench, sim, D14)
    assert bench.fields == ["T20", "14"]
    assert bench.events == ["empty", "dart", "empty", "dart"]


def test_the_button_ends_the_waiting_after_a_fault(bench, sim):
    bench.detect()
    bench.hardware.lost = {2}
    bench.run(1)
    bench.hardware.lost = set()
    throw(bench, sim, T20)
    assert bench.states[-1] == "board_unknown"
    bench.command("board_empty")
    pull(bench, sim)
    assert bench.states[-1] == "ready"
    throw(bench, sim, D14)
    assert bench.fields == ["14"]


@pytest.mark.parametrize("fault", ["no picture", "movement"])
def test_the_button_does_not_count_after_a_fault(bench, sim, monkeypatch, fault):
    """Darts that land during the fault must not become the empty board."""
    monkeypatch.setattr(Tracker, "RESTLESS", 3)
    bench.detect()
    bench.command("board_empty")
    if fault == "no picture":
        bench.hardware.lost = {1}
        bench.run(2)
    else:
        for shift in (100, 200, 300, 400):
            bench.hardware.read = lambda: [np.roll(p, shift, 1) for p in bench.board()]
            bench.run(1)
        assert bench.states[-1] == "restless"
    bench.hardware.lost, bench.hardware.read = set(), bench.board
    throw(bench, sim, T20, START)
    assert bench.states[-1] == "board_unknown" and bench.events == ["empty"]
    pull(bench, sim)
    assert bench.states[-1] == "ready" and bench.events == ["empty", "empty"]


def test_an_exception_in_the_detection(bench, sim, monkeypatch):
    bench.detect()
    throw(bench, sim, T20)
    with monkeypatch.context() as broken:
        broken.setattr(Tracker, "feed", lambda *_: 1 / 0)
        bench.run(3)
    assert bench.states[-1] == "no_picture" and bench.hardware.open == []
    sim.throw(D19)
    bench.now += 5
    bench.run(START)
    assert bench.states[-1] == "board_unknown"
    pull(bench, sim)
    throw(bench, sim, D14)
    assert bench.states[-1] == "ready"
    assert bench.fields == ["T20", "14"]


def test_the_same_picture_does_not_count_twice(bench, sim):
    """A camera that hangs for a second must not look like a quiet one."""
    bench.detect()
    bench.run(2)
    sim.throw(T20)
    hanging = bench.hardware.frames[1]

    def read():
        first, _, third = bench.board()
        return [first, hanging, third]

    bench.hardware.read = read
    bench.run(CHANGE)
    assert bench.fields == []
    bench.hardware.read = bench.board
    bench.run(CHANGE)
    assert bench.fields == ["T20"]


def test_feeds_at_most_seven_pictures_per_second(bench, monkeypatch):
    bench.detect()
    fed = []
    monkeypatch.setattr(Tracker, "feed", lambda self, frames: fed.append(frames))
    for _ in range(100):
        bench.now += 0.02
        bench.hardware.frames = [f.copy() for f in bench.hardware.frames]
        bench.worker.step()
    assert 10 <= len(fed) <= 2 * FEEDS_PER_SECOND


def test_pictures_of_the_darts_are_stored_on_request(bench, sim, monkeypatch):
    folder = bench.data_dir / "Würfe" / "today"
    monkeypatch.setenv("DARTS_CAMERA_PICTURES", str(folder))
    bench.detect()
    assert not folder.exists()
    throw(bench, sim, T20)
    names = [p.name.split("_", 3)[3] for p in sorted(folder.iterdir())]
    expected = [
        f"{i}_{moment}.jpg" for i in (1, 2, 3) for moment in ("after", "before")
    ]
    assert names == expected


# ---- opening ----


def start_plain(bench, rounds=1):
    view = {"size": [1280, 720], "params": [1, 0, 0, 0, 1, 0, 0, 0, 0, 0]}
    bench.calibrations = [view] * 3
    bench.detect(rounds)


def test_missing_camera_is_tried_again(plain):
    third = plain.hardware.infos.pop()
    start_plain(plain, 5)
    assert plain.states == ["starting", "no_picture"]
    assert plain.hardware.opened == []
    assert plain.errors == ["Nur 2 von 3 Kameras gefunden."]
    found = plain.messages("state")[-1]["cameras"]
    assert [(c["name"], c["ok"]) for c in found] == [("USB 1", True), ("USB 2", True)]
    plain.hardware.infos.append(third)
    plain.now += 4
    plain.run(1)
    assert plain.hardware.opened == []
    plain.now += 1
    plain.run(1)
    assert len(plain.hardware.open) == 3
    assert plain.errors[1:] == [None]  # solved


def test_number_of_found_cameras_is_reported_after_every_change(plain):
    webcam, *cameras = plain.hardware.infos

    def find(*infos):
        plain.hardware.infos = [webcam, *infos]
        plain.now += 5
        plain.run(1)

    plain.hardware.infos = [webcam]
    start_plain(plain)
    find()
    find(cameras[0])
    find(cameras[0])
    find(*cameras[:2])
    one, two = "Nur 1 von 3 Kameras gefunden.", "Nur 2 von 3 Kameras gefunden."
    assert plain.errors == ["Keine Kamera gefunden.", one, two]

    # A camera that cannot be opened is another reason, which has to be told again
    plain.sent.clear()
    plain.hardware.blocked = {3}
    blocked = "Kamera USB 3 lässt sich nicht öffnen. Benutzt sie ein anderes Programm?"
    find(*cameras)
    find(*cameras)
    find(*cameras[:2])
    find(*cameras)
    assert plain.errors == [None, blocked, two, None, blocked]


def test_blocked_camera_is_reported_once_and_tried_again(plain):
    plain.hardware.blocked = {2}
    start_plain(plain)
    text = "Kamera USB 2 lässt sich nicht öffnen. Benutzt sie ein anderes Programm?"
    assert plain.messages("error") == [{"type": "error", "text": text}]
    assert plain.states == ["starting", "no_picture"]
    assert [c["ok"] for c in plain.messages("state")[-1]["cameras"]] == [1, 0, 1]
    assert plain.hardware.open == []
    plain.now += 5
    plain.run(1)
    assert len(plain.messages("error")) == 1
    plain.hardware.blocked = set()
    plain.now += 5
    plain.run(1)
    assert len(plain.hardware.open) == 3


NO_SEARCH = "Die Kameras lassen sich nicht suchen."


def test_failed_search_is_reported_once_and_tried_again(plain):
    plain.hardware.search_fails = True
    start_plain(plain)
    for _ in range(2):
        plain.now += 5
        plain.run(1)
    assert plain.states == ["starting", "no_picture"]
    assert plain.errors == [NO_SEARCH]
    plain.hardware.search_fails = False
    third = plain.hardware.infos.pop()
    plain.now += 5
    plain.run(1)
    assert plain.errors[1:] == ["Nur 2 von 3 Kameras gefunden."]
    plain.hardware.search_fails = True
    plain.now += 5
    plain.run(1)
    plain.hardware.search_fails = False
    plain.hardware.infos.append(third)
    plain.now += 5
    plain.run(1)
    assert plain.errors[2:] == [NO_SEARCH, None]
    assert len(plain.hardware.open) == 3


def test_failed_search_is_logged_once(plain, caplog):
    def tracebacks() -> int:
        return sum(record.exc_info is not None for record in caplog.records)

    def try_again(times: int = 1) -> None:
        for _ in range(times):
            plain.now += 5
            plain.run(1)

    plain.hardware.search_fails = True
    start_plain(plain)
    try_again(3)
    assert tracebacks() == 1
    plain.hardware.search_fails = "another reason"
    try_again(2)
    assert tracebacks() == 2
    plain.hardware.search_fails = False
    plain.hardware.infos.pop()
    try_again()
    plain.hardware.search_fails = "another reason"
    try_again(2)
    assert tracebacks() == 3


def test_camera_without_a_first_picture(plain):
    plain.hardware.lost = {3}
    start_plain(plain, 3)
    assert plain.states == ["starting"]  # cameras need a moment
    plain.now += 5
    plain.run(1)
    assert plain.states == ["starting", "no_picture"]
    plain.run(1)
    assert len(plain.hardware.opened) == 6 and len(plain.hardware.open) == 3


# ---- setup ----


def test_choose_shows_every_camera(plain):
    plain.command("choose")
    plain.run(1)
    pictures = plain.messages("pictures")[-1]["pictures"]
    assert [p["index"] for p in pictures] == [0, 1, 2, 3]
    assert [p["kind"] for p in pictures] == [WEBCAM, BOARD, BOARD, BOARD]
    assert [p["name"] for p in pictures] == ["Webcam", "USB 1", "USB 2", "USB 3"]
    assert decode(pictures[1]["jpeg"]).shape == (720, 1280, 3)
    assert pictures[1]["sharpness"] > pictures[0]["sharpness"] == 0


def test_choose_works_without_the_blocked_camera(plain):
    plain.hardware.blocked = {0}
    plain.command("choose")
    plain.run(1)
    pictures = plain.messages("pictures")[-1]["pictures"]
    assert [p["index"] for p in pictures] == [1, 2, 3]
    assert len(plain.messages("error")) == 1


@pytest.mark.parametrize("mode", ["choose", "align"])
def test_failed_search_in_the_setup(plain, mode):
    plain.hardware.search_fails = True
    plain.command(mode, indexes=[1, 2, 3])
    plain.run(2)
    assert plain.sent == [{"type": "error", "text": NO_SEARCH}]
    plain.hardware.search_fails = False
    plain.command(mode, indexes=[1, 2, 3])
    plain.run(1)
    assert plain.errors == [NO_SEARCH]
    assert plain.messages("pictures")


def test_align_uses_the_order_of_the_indexes(plain):
    plain.command("choose")
    plain.command("align", indexes=[3, 1, 2])
    assert [d.info.index for d in plain.hardware.open] == [3, 1, 2]
    assert [d.exposure for d in plain.hardware.open] == [None] * 3
    plain.run(1)
    pictures = plain.messages("pictures")[-1]["pictures"]
    assert [p["index"] for p in pictures] == [3, 1, 2]
    plain.command("lock_exposure")
    assert plain.messages("exposures")[0]["exposures"] == [-7.0, -5.0, -6.0]
    plain.sent.clear()
    plain.command("snapshot")
    pictures = plain.messages("pictures")[0]["pictures"]
    assert [p["index"] for p in pictures] == [3, 1, 2]


def test_the_answer_to_snapshot_is_marked(plain):
    plain.command("align", indexes=[1, 2, 3])
    plain.run(1)
    plain.command("snapshot")
    plain.run(3)
    marks = [m["snapshot"] for m in plain.messages("pictures")]
    assert marks == [False, True, False]


def test_pictures_tell_to_which_command_they_belong(plain):
    plain.command("choose", run=4)
    plain.run(1)
    plain.command("choose", run=5)
    plain.run(1)
    plain.command("align", run=6, indexes=[1, 2, 3])
    plain.command("snapshot")
    plain.run(1)
    runs = [m["run"] for m in plain.messages("pictures")]
    assert runs == [4, 5, 6, 6]


def test_at_most_three_pictures_per_second(plain):
    plain.command("align", indexes=[1, 2, 3])
    for _ in range(100):
        plain.now += 0.02
        plain.worker.step()
    assert 5 <= len(plain.messages("pictures")) <= 6


def test_calibrates_from_four_clicks(new_bench, sim):
    bench = new_bench
    bench.command("align", indexes=[1, 2, 3])
    bench.command("snapshot")
    sim.throw(T20)  # does not matter any more
    bench.run(1)
    clicks = sim.click_points(1).tolist()
    bench.command("calibrate", camera=1, clicks=clicks)
    (found,) = bench.messages("calibrated")
    assert found["camera"] == 1 and found["error"] is None
    assert found["deviation"] < 0.5
    assert found["size"] == [1280, 720] and len(found["params"]) == 10
    assert decode(found["jpeg"]).shape == (720, 1280, 3)


def test_blurred_picture_is_not_accepted(new_bench, sim):
    """The detection would not find the board in it at the next start."""
    bench = new_bench
    bench.hardware.read = lambda: [
        cv2.GaussianBlur(p, (0, 0), 8) for p in bench.board()
    ]
    bench.hardware.next_round()
    bench.command("align", indexes=[1, 2, 3])
    bench.command("snapshot")
    bench.command("calibrate", camera=2, clicks=sim.click_points(2).tolist())
    (found,) = bench.messages("calibrated")
    text = "Das Bild ist zu unscharf oder zu dunkel. Bitte Schärfe und Licht prüfen."
    assert found == {
        "type": "calibrated",
        "camera": 2,
        "error": text,
        **dict.fromkeys(("params", "size", "deviation", "jpeg")),
    }


@pytest.mark.parametrize(
    "clicks",
    [[[100, 100], [200, 100], [200, 200], [100, 200]], [[5, 5]] * 4, [[1, 2]]],
    ids=["beside the board", "always the same point", "too few"],
)
def test_calibration_with_wrong_clicks_reports_the_error(plain, clicks):
    plain.command("align", indexes=[1, 2, 3])
    plain.command("snapshot")
    plain.command("calibrate", camera=2, clicks=clicks)
    (found,) = plain.messages("calibrated")
    assert found["camera"] == 2 and "neu klicken" in found["error"]
    values = [found[k] for k in ("params", "size", "deviation", "jpeg")]
    assert values == [None] * 4


# ---- commands ----


VIEW = {"size": [1280, 720], "params": [1, 0, 0, 0, 1, 0, 0, 0, 0, 0]}


@pytest.mark.parametrize(
    "calibrations",
    [
        None,
        [VIEW] * 2,
        [VIEW, VIEW, None],
        [VIEW, VIEW, {"size": [1280, 720], "params": [0] * 10}],
        [VIEW, VIEW, {"size": [1280, 720], "params": [1, 0, 0, 0, 1, 0, 0, 0]}],
        [VIEW, VIEW, {"size": [1280, 720], "params": [float("nan")] * 10}],
    ],
    ids=["none", "two", "one is missing", "zeros", "too short", "no numbers"],
)
def test_damaged_calibrations_end_the_detection(plain, calibrations):
    """The state is sent although it has not changed: the backend shows "starting"."""
    plain.calibrations = calibrations
    plain.detect(3)
    text = "Die gespeicherte Einmessung ist unbrauchbar. Bitte neu einrichten."
    assert plain.sent == [
        {"type": "error", "text": text},
        {"type": "state", "state": "off", "cameras": []},
    ]
    assert plain.hardware.opened == []


def test_off_closes_every_device(plain):
    plain.command("choose")
    assert len(plain.hardware.open) == 4
    plain.command("off")
    assert plain.hardware.open == []
    start_plain(plain, 2)
    assert len(plain.hardware.open) == 3
    plain.command("off")
    plain.run(3)
    assert plain.hardware.open == []
    assert plain.messages("state")[-1] == {
        "type": "state",
        "state": "off",
        "cameras": [],
    }


def test_commands_in_an_unexpected_order(plain):
    unexpected = [
        {"cmd": "board_empty"},
        {"cmd": "snapshot"},
        {"cmd": "lock_exposure"},
        {"cmd": "calibrate", "camera": 0, "clicks": [[1, 1]] * 4},
        {"cmd": "calibrate"},
        {"cmd": "align"},
        {"cmd": "unknown"},
        {},
        [],
    ]

    def send_all():
        for command in unexpected:
            plain.worker.handle(command)
            plain.run(1)

    send_all()
    assert plain.hardware.open == []
    assert {m["type"] for m in plain.sent} == {"error", "calibrated"}
    assert "Bild" in plain.messages("calibrated")[0]["error"]

    plain.command("align", indexes=[1, 2, 3])  # without choose
    plain.command("align", indexes=[1, 2])
    plain.command("snapshot")
    assert len(plain.hardware.open) == 2
    start_plain(plain, 2)
    start_plain(plain, 2)
    assert len(plain.hardware.open) == 3
    plain.command("board_empty")
    plain.command("snapshot")
    plain.command("detect", kinds=[BOARD])
    plain.run(2)
    assert plain.hardware.open == [] and plain.states[-1] == "off"


# ---- devices ----


class FakeCapture:
    def __init__(self, index, backend):
        self.args, self.calls, self.released = (index, backend), [], False
        self.picture = np.zeros((2, 2, 3), np.uint8)

    def isOpened(self):
        return self.args[0] != 9

    def set(self, prop, value):
        self.calls.append((prop, value))

    def get(self, prop):
        return -6.0

    def read(self):
        time.sleep(0.001)
        return self.picture is not None, self.picture

    def release(self):
        self.released = True


def test_device_settings(monkeypatch):
    monkeypatch.setattr(devices.cv2, "VideoCapture", FakeCapture)
    device = devices.Device(DeviceInfo(1, "USB", BOARD))
    capture = device._capture
    try:
        assert capture.args == (1, cv2.CAP_DSHOW)
        form = (
            cv2.CAP_PROP_FRAME_WIDTH,
            cv2.CAP_PROP_FRAME_HEIGHT,
            cv2.CAP_PROP_FPS,
            cv2.CAP_PROP_FOURCC,
        )
        mjpg = cv2.VideoWriter_fourcc(*"MJPG")
        values = [c for c in capture.calls if c[0] in form]
        assert values == list(zip(form, (1280, 720, 15, mjpg)))
        assert (cv2.CAP_PROP_AUTO_EXPOSURE, 0.75) in capture.calls
        assert device.lock_exposure() == -6.0
        device.set_exposure(-3)
        manual = (cv2.CAP_PROP_AUTO_EXPOSURE, 0.25)
        assert capture.calls[-2:] == [manual, (cv2.CAP_PROP_EXPOSURE, -3)]
        deadline = time.monotonic() + 5
        while device.read() is None and time.monotonic() < deadline:
            time.sleep(0.001)
        assert device.read() is not None
        capture.picture = None
        monkeypatch.setattr(devices, "PICTURE_TIMEOUT", 0.0)
        time.sleep(0.05)
        assert device.read() is None
    finally:
        device.close()
    assert capture.released


def test_device_that_cannot_be_opened(monkeypatch):
    monkeypatch.setattr(devices.cv2, "VideoCapture", FakeCapture)
    with pytest.raises(OSError):
        devices.Device(DeviceInfo(9, "USB", BOARD))


def test_list_devices(monkeypatch):
    class Info:
        def __init__(self, index, name, vid, pid):
            self.index, self.name, self.vid, self.pid = index, name, vid, pid

    found = [Info(700, "USB", 0x0BDA, 0x5844), Info(1, "Virtual", None, None)]
    monkeypatch.setattr(devices, "enumerate_cameras", lambda backend: found)
    expected = [DeviceInfo(0, "USB", BOARD), DeviceInfo(1, "Virtual", "Virtual")]
    assert devices.list_devices() == expected


# ---- process ----


def start_process(folder, *arguments):
    return subprocess.Popen(
        [sys.executable, *arguments, str(folder)],
        cwd=BACKEND,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    )


def test_process_ends_when_stdin_closes(tmp_path):
    process = start_process(tmp_path, "-m", "app.camera.worker")
    out, _ = process.communicate(timeout=30)
    assert process.returncode == 0 and out == b""


FAKE_DEVICES = """
import os, sys, time
from app.camera import worker
def list_devices():
    print("from Python")
    os.write(1, b"from a driver")
    return [worker.DeviceInfo(0, "Kamera ä", "x")] * {count}
def blocked(info):
    print("opening", file=sys.stderr)
    time.sleep(60)
worker.list_devices, worker.Device = list_devices, blocked
worker.main(sys.argv[1])
"""


def test_stdout_carries_only_the_protocol(tmp_path):
    process = start_process(tmp_path, "-c", FAKE_DEVICES.format(count=0))
    process.stdin.write(b'no json\n{"cmd": "choose"}\n{"cmd": "snapshot"}\n')
    process.stdin.flush()
    lines = [json.loads(process.stdout.readline()) for _ in range(2)]
    process.stdin.close()
    lines += [json.loads(line) for line in process.stdout]
    assert process.wait(timeout=10) == 0
    process.stdout.close()
    assert {line["type"] for line in lines} == {"error", "pictures"}


def test_process_ends_although_a_camera_blocks(tmp_path):
    process = start_process(tmp_path, "-c", FAKE_DEVICES.format(count=1))
    out, _ = process.communicate(b'{"cmd": "choose"}\n', timeout=30)
    assert process.returncode == 0 and out == b""
