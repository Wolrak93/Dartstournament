"""Decides from the video when a dart landed or the board was emptied."""

from collections.abc import Callable
from typing import Literal

import cv2
import numpy as np

from app.camera.calibration import Camera
from app.camera.lines import (
    FINE,
    Hit,
    changes,
    difference,
    find_axes,
    locate,
    mask,
    region,
)

Event = Literal["dart", "empty"]


class Tracker:
    """feed() takes one picture per camera and returns "dart", "empty" or None."""

    QUIET_FRAMES = 4
    RESTLESS = 60  # so many moving pictures in a row are not a player any more
    # Changed pixels in the camera with the second most of them. A dart is seen by at
    # least two cameras (real darts: 352 or more), a reflection by one (56 or less).
    VISIBLE = 150

    def __init__(self, cams: list[Camera]) -> None:
        self.cams = cams
        self.roi = [region(c) for c in cams]
        self.small_roi = [self._small(r.astype(np.uint8) * 255) > 128 for r in self.roi]
        self.set_empty()

    def set_empty(
        self, check: Callable[[list[np.ndarray]], bool] | None = None
    ) -> None:
        """The next still picture is the empty board. Ends a hold and a waiting.

        With check: the next one for which it returns True.
        """
        self._check = check
        self.empty: list[np.ndarray] | None = None  # reference; None: not known
        self.still: list[np.ndarray] | None = None
        self.before = None  # difference between the two
        self.hits: list[Hit] = []
        self.pictures: tuple | None = None  # before and after the last dart
        self.pulling = False
        self.window: list[list[np.ndarray]] = []
        self.last_small = None
        self.moving = False
        self.moving_count = 0
        self._expected: list[np.ndarray] | None = None
        self._held = False

    def start(self, reference: list[np.ndarray]) -> None:
        """Use a stored reference; ready only if the next still picture matches it."""
        self.set_empty()
        self._expected = reference

    def hold(self) -> None:
        """After a fault: no hits until the board is empty."""
        self._held = True
        # Pictures from before the fault must not be mixed with later ones
        self.window = []
        self.last_small = None

    @property
    def held(self) -> bool:
        return self._held

    @property
    def restless(self) -> bool:
        return self.moving_count >= self.RESTLESS

    @staticmethod
    def _small(img):
        return cv2.resize(img, (320, 180), interpolation=cv2.INTER_AREA)

    def _is_quiet(self, frames):
        small = [
            self._small(cv2.cvtColor(f, cv2.COLOR_BGR2GRAY)).astype(np.float32)
            for f in frames
        ]
        last, self.last_small = self.last_small, small
        if last is None:
            return False
        for a, b, roi in zip(last, small, self.small_roi):
            d = b - a
            d -= np.median(d[roi])  # flicker of the light
            if (np.abs(d[roi]) > 14).sum() > 6:
                return False
        return True

    def feed(self, frames: list[np.ndarray]) -> Event | None:
        self.moving = not self._is_quiet(frames)
        self.moving_count = self.moving_count + 1 if self.moving else 0
        if self.restless:
            self._held = True  # not hold(): the next picture is compared with this one
        if self.moving:
            self.window = []
            return None
        self.window.append(frames)
        if len(self.window) < self.QUIET_FRAMES:
            return None
        still = [
            np.mean([w[i] for w in self.window], axis=0).astype(np.uint8)
            for i in range(len(frames))
        ]
        self.window = []
        return self._new_still(still)

    def _changed(self, reference, now):
        return [changes(e, n, r) for e, n, r in zip(reference, now, self.roi)]

    def _in_board(self, changed):
        """Whether the changes are seen by enough cameras to be darts."""
        return sorted(m.sum() for m in changed)[-2] >= self.VISIBLE

    def _adopt(self, now):
        """Take a still picture as the empty board."""
        self.empty = self.still = now
        self.before = None
        self.hits = []
        self.pulling = False
        self._expected = None
        self._held = False

    def _new_still(self, now):
        if self.empty is None:
            if self._expected is not None:
                if self._in_board(self._changed(self._expected, now)):
                    return None
            elif self._check is not None and not self._check(now):
                return None
            self._adopt(now)
            return "empty"
        total = self._changed(self.empty, now)
        if not self._in_board(total):
            # Nothing in the board: follow changes of the light and reflections
            emptied = self._held or bool(self.hits) or self.pulling
            self._adopt(now)
            return "empty" if emptied else None
        if self._held:
            return None
        roi_size = [r.sum() for r in self.roi]
        area = sum(m.sum() for m in total)
        before = self.before or [np.zeros_like(m) for m in total]
        diff = [difference(s, n, r) for s, n, r in zip(self.still, now, self.roi)]
        new = [mask(d) for d in diff]
        if max(m.sum() / s for m, s in zip(new, roi_size)) > 0.3:
            return None  # a hand or a person in front of the board
        if sum(m.sum() for m in new) < 100:
            return None
        if self.pulling or area < 0.85 * sum(m.sum() for m in before):
            self.pulling = True
            self.still, self.before = now, total
            return None
        # A dark barrel on a black field is only complete with the finer limit
        fine = [mask(d, FINE, 30) for d in diff]
        hit = locate([find_axes(m, b, c) for m, b, c in zip(fine, before, self.cams)])
        if hit is None:
            return None
        self.pictures = (self.still, now)
        self.still, self.before = now, total
        self.hits.append(hit)
        return "dart"
