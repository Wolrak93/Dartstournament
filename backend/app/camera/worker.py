"""The camera program: owns the cameras and reports the darts as JSON lines.

python -m app.camera.worker <data_dir>

Reads commands from stdin and writes messages to stdout, one JSON object per line. Ends
when stdin closes. Everything else, e.g. the log, goes to stderr.
"""

import base64
import json
import logging
import os
import queue
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path

import cv2
import numpy as np

from app.camera.calibration import (
    CalibrationError,
    Camera,
    calibrate,
    draw_grid,
    shows_board,
)
from app.camera.detection import Detection, EmptyBoard
from app.camera.devices import Device, DeviceInfo, list_devices

FEEDS_PER_SECOND = 7  # the limits of the tracker count pictures at this rate
PICTURES_PER_SECOND = 3
RETRY = 5.0  # seconds between two attempts to open the cameras
END_TIME = 3.0  # a camera driver can block; then the program ends without it

NO_PICTURE = "Erst müssen alle drei Kameras ein Bild liefern."
CANNOT_SEARCH = "Die Kameras lassen sich nicht suchen."
CANNOT_OPEN = "Kamera {} lässt sich nicht öffnen. Benutzt sie ein anderes Programm?"
NOT_FOUND = (
    "Keine Kamera gefunden.",
    "Nur 1 von 3 Kameras gefunden.",
    "Nur 2 von 3 Kameras gefunden.",
)
BAD_PICTURE = "Das Bild ist zu unscharf oder zu dunkel. Bitte Schärfe und Licht prüfen."
UNUSABLE = "Die gespeicherte Einmessung ist unbrauchbar. Bitte neu einrichten."

logger = logging.getLogger(__name__)


def _base64(picture: np.ndarray) -> str:
    options = [cv2.IMWRITE_JPEG_QUALITY, 85]
    jpeg = cv2.imencode(".jpg", picture, options)[1].tobytes()
    return base64.b64encode(jpeg).decode()


def _sharpness(picture: np.ndarray) -> float:
    grey = cv2.cvtColor(picture, cv2.COLOR_BGR2GRAY)
    h, w = grey.shape
    middle = grey[h // 5 : -h // 5, w // 5 : -w // 5]
    return round(float(cv2.Laplacian(middle, cv2.CV_64F).var()), 1)


class Worker:
    """handle() takes a command, step() is one round of the main loop.

    Neither of them raises an exception because of a camera or a wrong command.
    """

    def __init__(
        self,
        list_devices: Callable[[], list[DeviceInfo]],
        open_device: Callable[[DeviceInfo], Device],
        send: Callable[[dict], None],
        data_dir: Path,
        *,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._list_devices = list_devices
        self._open_device = open_device
        self._send = send
        self._clock = clock
        self._empty_board = EmptyBoard(data_dir, clock)
        self._mode = "off"  # off, choose, align, detect
        self._reported: dict | None = {"state": "off", "cameras": []}
        self._infos: list[DeviceInfo] = []
        self._devices: list[Device | None] = []  # None: could not be opened
        self._search_error: str | None = None  # the last one, already in the log
        self._reset()

    def _reset(self) -> None:
        """Forget everything that belongs to one mode."""
        self._next_round = -np.inf
        self._snapshot: list[np.ndarray] | None = None
        self._run: int | None = None  # number of the command that began the setup
        self._blocked: set[int] = set()  # cameras with a reported error
        # Detection
        self._detection: Detection | None = None
        self._kinds: set[str] = set()
        self._exposures: list[float] = []  # in the order of the calibrations
        self._next_open = -np.inf
        self._missing: str | None = None  # reported reason for too few cameras
        self._forget_pictures()

    def _forget_pictures(self) -> None:
        """The devices are new or gone."""
        self._assigned = False  # the devices are in the order of the calibrations
        self._last: list[np.ndarray] = []
        self._lost_since: float | None = None

    # ---- commands ----

    def handle(self, command: dict) -> None:
        try:
            self._handle(command)
        except Exception:
            logger.exception("command failed: %.200s", command)
        if self._mode == "off":
            self._set_state("off", [])

    def _handle(self, command: dict) -> None:
        match command.get("cmd"):
            case "choose":
                self.close()
                infos = self._search()
                if infos is None:
                    self._send_error(CANNOT_SEARCH)
                else:
                    self._open_for_setup(command, infos)
            case "align":
                self.close()
                indexes = command["indexes"]
                found = self._search()
                if found is None:
                    self._send_error(CANNOT_SEARCH)
                else:
                    known = {info.index: info for info in found}
                    infos = [known.get(i, DeviceInfo(i, str(i), "")) for i in indexes]
                    self._open_for_setup(command, infos)
            case "lock_exposure":
                if self._setup_pictures() is not None:
                    values = [device.lock_exposure() for device in self._devices]
                    self._send({"type": "exposures", "exposures": values})
            case "snapshot":
                self._snapshot = self._setup_pictures()
                if self._snapshot is not None:
                    self._send_pictures(self._snapshot, snapshot=True)
            case "calibrate":
                self._calibrate(command["camera"], command["clicks"])
            case "detect":
                self.close()
                try:
                    self._start_detection(command)
                except Exception:
                    logger.exception("cannot start the detection")
                    self._send_error(UNUSABLE)
                    self._reported = None  # send the state "off" in any case
            case "board_empty":
                self._board_empty()
            case "off":
                self.close()
            case _:
                logger.warning("unknown command: %.200s", command)

    def close(self) -> None:
        """Close all cameras and end the current mode."""
        self._mode = "off"
        self._close_devices()
        self._reset()

    # ---- cameras ----

    def _search(self) -> list[DeviceInfo] | None:
        """All cameras of the computer, None if Windows does not tell them."""
        try:
            found = self._list_devices()
        except Exception as e:
            # The detection tries again every few seconds
            if repr(e) != self._search_error:
                self._search_error = repr(e)
                logger.exception("cannot search the cameras")
            return None
        self._search_error = None
        return found

    def _open(self, infos: list[DeviceInfo], exposures: list[float]) -> None:
        """exposures: values for the first devices, the others are automatic."""
        self._infos, self._devices = infos, []
        for i, info in enumerate(infos):
            device = None
            try:
                device = self._open_device(info)
                if i < len(exposures):
                    device.set_exposure(exposures[i])
                self._blocked.discard(info.index)
            except Exception:
                logger.exception("cannot open %s", info)
                if info.index not in self._blocked:
                    self._blocked.add(info.index)
                    self._send_error(CANNOT_OPEN.format(info.name))
            self._devices.append(device)

    def _close_devices(self) -> None:
        for device in self._devices:
            if device is not None:
                try:
                    device.close()
                except Exception:
                    logger.exception("cannot close a camera")
        self._infos, self._devices = [], []
        self._forget_pictures()

    def _read(self) -> list[np.ndarray | None]:
        return [d.read() if d is not None else None for d in self._devices]

    def _send_error(self, text: str | None) -> None:
        """None: the last error is solved."""
        self._send({"type": "error", "text": text})

    def _set_state(self, state: str, working: list[bool]) -> None:
        """working: for each of the current cameras whether it has a picture."""
        # Number of the calibration, only known after the assignment
        cameras = [
            {
                "index": info.index,
                "name": info.name,
                "number": i if self._assigned else None,
                "ok": ok,
            }
            for i, (info, ok) in enumerate(zip(self._infos, working), 1)
        ]
        new = {"state": state, "cameras": cameras}
        if new != self._reported:
            self._reported = new
            self._send({"type": "state", **new})

    # ---- main loop ----

    def step(self) -> None:
        now = self._clock()
        if self._mode == "off" or now < self._next_round:
            return
        detecting = self._mode == "detect"
        rate = FEEDS_PER_SECOND if detecting else PICTURES_PER_SECOND
        self._next_round = now + 1 / rate
        try:
            if detecting:
                self._detect(now)
            else:
                pictures = self._read()
                self._set_state("off", [p is not None for p in pictures])
                self._send_pictures(pictures)
        except Exception:
            logger.exception("round failed")
            if detecting:
                self._detection.restart()
                self._give_up([False] * len(self._infos), now + RETRY)

    # ---- setup ----

    def _open_for_setup(self, command: dict, infos: list[DeviceInfo]) -> None:
        self._mode = command["cmd"]
        self._run = command.get("run")
        self._open(infos, [])

    def _setup_pictures(self) -> list[np.ndarray] | None:
        """Pictures of the three cameras, or an error message."""
        pictures = self._read() if self._mode == "align" else []
        if len(pictures) == 3 and all(p is not None for p in pictures):
            return pictures
        self._send_error(NO_PICTURE)
        return None

    def _send_pictures(
        self, pictures: list[np.ndarray | None], snapshot: bool = False
    ) -> None:
        shown = [
            {
                "index": info.index,
                "name": info.name,
                "kind": info.kind,
                "jpeg": _base64(picture),
                "sharpness": _sharpness(picture),
            }
            for info, picture in zip(self._infos, pictures)
            if picture is not None
        ]
        self._send(
            {
                "type": "pictures",
                "run": self._run,
                "snapshot": snapshot,
                "pictures": shown,
            }
        )

    def _calibrate(self, camera: int, clicks: list[list[float]]) -> None:
        answer = dict.fromkeys(("error", "params", "size", "deviation", "jpeg"))
        if self._snapshot is None:
            answer["error"] = NO_PICTURE
        else:
            picture = self._snapshot[camera]
            try:
                cam, deviation, _ = calibrate(picture, clicks)
                if not shows_board(picture, cam):
                    raise CalibrationError(BAD_PICTURE)
                answer["params"] = cam.p.tolist()
                answer["size"] = list(cam.size)
                answer["deviation"] = deviation
                answer["jpeg"] = _base64(draw_grid(picture.copy(), cam))
            except CalibrationError as e:
                answer["error"] = str(e)
            except Exception:
                logger.info("calibration failed", exc_info=True)
                answer["error"] = "Einmessen gescheitert - bitte neu klicken."
        self._send({"type": "calibrated", "camera": camera, **answer})

    # ---- detection ----

    def _start_detection(self, command: dict) -> None:
        cams = [Camera(c["size"], c["params"]) for c in command["calibrations"]]
        exposures = [float(value) for value in command["exposures"]]
        if len(cams) != 3 or len(exposures) != 3:
            raise ValueError("the detection needs three cameras")
        if any(c.p.shape != (10,) or not np.isfinite(c.p).all() for c in cams):
            raise ValueError("damaged calibration")
        self._kinds = set(command["kinds"])
        self._exposures = exposures
        self._detection = Detection(cams, self._empty_board, self._send, self._clock)
        self._mode = "detect"
        self._set_state("starting", [])

    def _detect(self, now: float) -> None:
        if not self._devices:
            if now >= self._next_open:
                self._open_for_detection()
            return
        pictures = self._read()
        if any(p is None for p in pictures):
            self._without_picture([p is not None for p in pictures], now)
            return
        self._lost_since = None
        # A camera that hangs must not look like a quiet one
        if any(a is b for a, b in zip(pictures, self._last)):
            return
        self._last = pictures
        if self._assigned:
            self._detection.feed(pictures)
            self._show_detection()
        elif now >= self._detection.next_fit:
            self._assign(pictures, now)

    def _open_for_detection(self) -> None:
        found = self._search()
        infos = [info for info in found or [] if info.kind in self._kinds]
        missing = NOT_FOUND[len(infos)] if len(infos) < 3 else None
        if found is None:
            missing = CANNOT_SEARCH
        if missing != self._missing:
            self._missing = missing
            self._send_error(missing)
            if missing is not None:
                self._blocked.clear()  # replaced by this error, so report it again
        if missing is None:
            self._open(infos, self._exposures)
            if None not in self._devices:
                return
            working = [device is not None for device in self._devices]
        else:
            self._infos = infos
            working = [True] * len(infos)
        self._give_up(working, self._clock() + RETRY)

    def _give_up(self, working: list[bool], next_open: float) -> None:
        """Close the cameras and open them again later."""
        self._set_state("no_picture", working)
        self._close_devices()
        self._next_open = next_open

    def _without_picture(self, working: list[bool], now: float) -> None:
        if self._lost_since is None:
            self._lost_since = now
            self._detection.interrupt()
        if now - self._lost_since >= RETRY:
            self._give_up(working, now)
        elif self._reported["state"] != "starting":  # a camera needs a moment
            self._set_state("no_picture", working)

    def _assign(self, pictures: list[np.ndarray], now: float) -> None:
        """Find out which camera belongs to which calibration."""
        order = self._detection.find_order(pictures, now)
        if order is None:
            self._show_detection()
            return
        for i, device in enumerate(self._devices):
            if i not in order:
                device.close()
        self._infos = [self._infos[i] for i in order]
        self._devices = [self._devices[i] for i in order]
        if order != (0, 1, 2):
            for device, exposure in zip(self._devices, self._exposures):
                device.set_exposure(exposure)
        self._last = []
        self._assigned = True

    def _show_detection(self) -> None:
        state = self._detection.state
        # While starting, it is not known yet which cameras are used
        working = [] if state == "starting" else [True] * len(self._infos)
        self._set_state(state, working)

    def _board_empty(self) -> None:
        # In the other states there is no picture that could show the empty board
        if self._reported["state"] in ("ready", "board_unknown", "restless"):
            self._detection.set_empty()
            self._show_detection()


def _read_commands(commands: queue.Queue) -> None:
    """Runs in a thread. None in the queue: stdin was closed."""
    try:
        for line in sys.stdin.buffer:
            commands.put(line)
    finally:
        commands.put(None)
        time.sleep(END_TIME)
        os._exit(0)


def _run(data_dir: Path) -> None:
    # Only the protocol may use the real stdout: other output, also of the camera
    # drivers, goes to stderr
    out = os.fdopen(os.dup(1), "w", encoding="utf-8", newline="\n")
    os.dup2(2, 1)
    sys.stdout = sys.stderr

    def send(message: dict) -> None:
        try:
            out.write(json.dumps(message) + "\n")
            out.flush()
        except OSError:
            logger.error("nobody reads the messages any more")
            sys.exit(1)

    commands: queue.Queue[bytes | None] = queue.Queue()
    threading.Thread(target=_read_commands, args=(commands,), daemon=True).start()
    worker = Worker(list_devices, Device, send, data_dir)
    try:
        while True:
            try:
                line = commands.get(timeout=0.01)
            except queue.Empty:
                worker.step()
                continue
            if line is None:
                return
            try:
                command = json.loads(line)
            except ValueError:
                logger.warning("not a command: %.200r", line)
                continue
            worker.handle(command)
    finally:
        worker.close()


def main(data_dir: str) -> None:
    logging.basicConfig(level=logging.INFO, stream=sys.stderr)
    code = 1
    try:
        _run(Path(data_dir))
        code = 0
    except Exception:
        logger.exception("the camera program failed")
    finally:
        # Not a normal end, because that waits for a blocked camera driver
        os._exit(code)


if __name__ == "__main__":
    main(sys.argv[1])
