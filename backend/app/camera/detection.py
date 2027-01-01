"""Turns the pictures of the three calibrated cameras into darts and empty boards."""

import logging
import os
from collections.abc import Callable
from datetime import datetime
from functools import cache
from itertools import permutations
from pathlib import Path

import cv2
import numpy as np

from app.camera.calibration import Camera, shows_board
from app.camera.fields import neighbours
from app.camera.tracker import Tracker

FIT_TIME = 10.0  # so long somebody may stand in front of the board at the start
FIT_RETRY = 5.0
CHECK_INTERVAL = 1.0  # between two checks for the button, because they take long
STORE_INTERVAL = 60.0

logger = logging.getLogger(__name__)


def _matching_order(
    pictures: list[np.ndarray], cams: list[Camera]
) -> tuple[int, ...] | None:
    """Which picture belongs to each calibration, None if they do not fit."""

    @cache
    def matches(picture: int, cam: int) -> bool:
        return shows_board(pictures[picture], cams[cam])

    for order in permutations(range(len(pictures)), len(cams)):
        if all(matches(picture, cam) for cam, picture in enumerate(order)):
            return order
    return None


class EmptyBoard:
    """The stored pictures of the empty board, one file per calibration."""

    def __init__(self, folder: Path, clock: Callable[[], float]) -> None:
        self._folder = folder
        self._clock = clock
        self._last_stored = -np.inf

    def _path(self, i: int) -> Path:
        return self._folder / f"empty_{i}.png"

    def load(self, cams: list[Camera]) -> list[np.ndarray] | None:
        """None if a file is missing, damaged or of another size."""
        pictures = []
        for i, cam in enumerate(cams):
            try:
                data = np.frombuffer(self._path(i).read_bytes(), np.uint8)
                picture = cv2.imdecode(data, cv2.IMREAD_COLOR)
            except (OSError, cv2.error):
                return None
            if picture is None or picture.shape[1::-1] != cam.size:
                return None
            pictures.append(picture)
        return pictures

    def store(self, pictures: list[np.ndarray], always: bool) -> None:
        """At most once a minute, except with always."""
        now = self._clock()
        if not always and now - self._last_stored < STORE_INTERVAL:
            return
        self._last_stored = now
        try:
            self._folder.mkdir(parents=True, exist_ok=True)
            for i, picture in enumerate(pictures):
                new = self._path(i).with_suffix(".tmp")
                new.write_bytes(cv2.imencode(".png", picture)[1].tobytes())
                new.replace(self._path(i))
        except OSError:
            logger.exception("cannot store the empty board")


class Detection:
    """Sends the messages "dart" and "empty".

    First find_order() until it returns an order, then feed() with the pictures in this
    order. After the cameras were opened again, find_order() comes first again.
    """

    def __init__(
        self,
        cams: list[Camera],
        empty_board: EmptyBoard,
        send: Callable[[dict], None],
        clock: Callable[[], float],
    ) -> None:
        self._cams = cams  # one per calibration
        self._empty_board = empty_board
        self._send = send
        self._clock = clock
        self.state = "starting"  # as in the message, after find_order() and feed()
        self._store_now = False
        self._need_button = False  # no stored picture of the empty board
        self._compared = False  # the board does not look like the stored picture
        self._next_check = -np.inf
        self.restart()

    def restart(self) -> None:
        """After an exception: begin with the stored empty board.

        So no other dart of the running visit is reported.
        """
        self._tracker: Tracker | None = None
        self._unfit_since: float | None = None
        self.next_fit = -np.inf  # find_order() is not useful before

    def interrupt(self) -> None:
        """A camera has no picture: no more darts until the board is empty."""
        self._unfit_since = None
        if self._tracker is None:
            return
        if self._tracker.empty is not None:
            self._tracker.hold()
        else:
            # Darts can land now: the next picture is not the empty board any more,
            # even if the button was pressed
            self._load_empty_board()

    def find_order(
        self, pictures: list[np.ndarray], now: float
    ) -> tuple[int, ...] | None:
        """Index of the picture for each calibration, None if they do not fit."""
        order = _matching_order(pictures, self._cams)
        if order is None:
            if self._unfit_since is None:
                self._unfit_since = now
            self.state = "starting"
            if now - self._unfit_since >= FIT_TIME:
                self.state = "recalibrate"
                self.next_fit = now + FIT_RETRY
            return None
        self._unfit_since = None
        if self._tracker is None:
            self._tracker = Tracker(self._cams)
            self._load_empty_board()
        return order

    def feed(self, pictures: list[np.ndarray]) -> None:
        if not self._need_button:
            self._track(pictures)
        if self._need_button:
            self.state = "board_unknown"
        elif self._tracker.restless:
            self.state = "restless"
        elif self._tracker.held:
            self.state = "board_unknown"
        elif self._tracker.empty is not None:
            self.state = "ready"
        elif (
            self._unfit_since is not None
            and self._clock() - self._unfit_since >= FIT_TIME
        ):
            self.state = "recalibrate"  # the checks for the button go on
        else:
            self.state = "board_unknown" if self._compared else "starting"

    def set_empty(self) -> None:
        """The next still picture that shows the whole board is the empty board."""
        self._next_check = -np.inf
        self._unfit_since = None
        self._tracker.set_empty(self._can_be_empty)
        self._need_button = False
        self._compared = self._store_now = True
        self.state = "board_unknown"

    def _can_be_empty(self, pictures: list[np.ndarray]) -> bool:
        """Whether nobody stands in front of a camera. Not checked too often."""
        if self._clock() < self._next_check:
            return False
        answer = all(shows_board(p, c) for p, c in zip(pictures, self._cams))
        now = self._clock()
        self._next_check = now + CHECK_INTERVAL
        if answer:
            self._unfit_since = None
        elif self._unfit_since is None:
            self._unfit_since = now
        return answer

    def _load_empty_board(self) -> None:
        """Let the tracker wait for the stored empty board."""
        stored = self._empty_board.load(self._cams)
        self._need_button = stored is None
        self._unfit_since = None
        self._compared = False
        if stored is not None:
            self._tracker.start(stored)

    def _track(self, pictures: list[np.ndarray]) -> None:
        tracker = self._tracker
        was_restless = tracker.restless
        event = tracker.feed(pictures)
        if event == "dart":
            self._report_dart()
        elif event == "empty":
            self._send({"type": "empty"})
            self._empty_board.store(tracker.empty, always=self._store_now)
            self._store_now = False
        elif tracker.empty is None:
            if was_restless and not tracker.restless:
                self._load_empty_board()  # as after a lost picture
            elif not tracker.moving and not tracker.window:
                self._compared = True

    def _report_dart(self) -> None:
        hit = self._tracker.hits[-1]
        dart = {
            "type": "dart",
            "field": hit.field,
            "sure": bool(hit.sure),
            "neighbours": neighbours(hit.pos),
        }
        self._send(dart)
        logger.info("%s %s", dart, hit.reason)
        folder = os.environ.get("DARTS_CAMERA_PICTURES")
        if folder:
            self._store_dart(Path(folder))

    def _store_dart(self, folder: Path) -> None:
        """Pictures before and after the last dart, to examine errors later."""
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S_%f")[:-3]
        options = [cv2.IMWRITE_JPEG_QUALITY, 92]
        try:
            folder.mkdir(parents=True, exist_ok=True)
            for name, pictures in zip(("before", "after"), self._tracker.pictures):
                for i, picture in enumerate(pictures):
                    path = folder / f"{stamp}_{i + 1}_{name}.jpg"
                    data = cv2.imencode(".jpg", picture, options)[1]
                    path.write_bytes(data.tobytes())
        except OSError:
            logger.exception("cannot store the pictures of a dart")
