"""The USB cameras. This is the only module that opens them."""

import threading
import time
from dataclasses import dataclass

import cv2
import numpy as np
from cv2_enumerate_cameras import enumerate_cameras

PICTURE_TIMEOUT = 2.0  # seconds without a new picture until the camera counts as lost
AUTOMATIC, MANUAL = 0.75, 0.25  # values of CAP_PROP_AUTO_EXPOSURE


@dataclass(frozen=True)
class DeviceInfo:
    index: int
    name: str
    kind: str  # USB vendor and product, e.g. "0BDA:5844"


def list_devices() -> list[DeviceInfo]:
    """All cameras of the computer, without opening them."""
    found = []
    for c in enumerate_cameras(cv2.CAP_DSHOW):
        # A virtual camera has no USB ids
        kind = c.name if c.vid is None else f"{c.vid:04X}:{c.pid:04X}"
        # Some versions add the number of the backend (700) to the index
        found.append(DeviceInfo(c.index % 100, c.name, kind))
    return found


class Device:
    """Always keeps the newest picture of one camera."""

    def __init__(self, info: DeviceInfo) -> None:
        """Opens the camera with automatic exposure. OSError if that fails."""
        self.info = info
        self._capture = cv2.VideoCapture(info.index, cv2.CAP_DSHOW)
        if not self._capture.isOpened():
            self._capture.release()
            raise OSError(f"cannot open camera {info.index} ({info.name})")
        self._capture.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
        self._capture.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)
        self._capture.set(cv2.CAP_PROP_FPS, 15)
        # Compressed video: otherwise the cameras do not fit through one USB hub. It has
        # to be set last, because setting the size or fps resets it to uncompressed.
        self._capture.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
        # The camera keeps a fixed exposure from the last time it was open
        self._capture.set(cv2.CAP_PROP_AUTO_EXPOSURE, AUTOMATIC)
        self._newest: tuple[np.ndarray, float] | None = None
        self._running = True
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()

    def _run(self) -> None:
        try:
            while self._running:
                ok, picture = self._capture.read()
                if ok:
                    self._newest = picture, time.monotonic()
                else:
                    time.sleep(0.05)
        finally:
            self._capture.release()

    def read(self) -> np.ndarray | None:
        """The newest picture, None without one in the last two seconds.

        Returns the same object again as long as there is no newer picture.
        """
        if self._newest is None:
            return None
        picture, taken = self._newest
        return picture if time.monotonic() - taken < PICTURE_TIMEOUT else None

    def lock_exposure(self) -> float:
        """Fix the current automatic exposure, and the white balance if possible."""
        value = float(self._capture.get(cv2.CAP_PROP_EXPOSURE))
        self.set_exposure(value)
        self._capture.set(cv2.CAP_PROP_AUTO_WB, 0)
        return value

    def set_exposure(self, value: float) -> None:
        self._capture.set(cv2.CAP_PROP_AUTO_EXPOSURE, MANUAL)
        self._capture.set(cv2.CAP_PROP_EXPOSURE, value)

    def close(self) -> None:
        """Free the camera; a blocked driver frees it as soon as it continues."""
        self._running = False
        self._thread.join(2)
