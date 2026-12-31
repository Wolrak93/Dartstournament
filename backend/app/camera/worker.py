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
from datetime import datetime
from functools import cache
from itertools import permutations
from pathlib import Path

import cv2
import numpy as np

from app.camera.calibration import Camera, calibrate, draw_grid, fit
from app.camera.devices import Device, DeviceInfo, list_devices
from app.camera.fields import neighbours
from app.camera.tracker import Tracker

FEEDS_PER_SECOND = 7  # the limits of the tracker count pictures at this rate
PICTURES_PER_SECOND = 3
RETRY = 5.0  # seconds between two attempts to open the cameras or to find the grid
FIT_TIME = 10.0  # so long somebody may stand in front of the board at the start
FIT_POINTS, FIT_ERROR = 150, 1.0  # a right calibration has about 300 points, 0.5 mm
STORE_INTERVAL = 60.0
END_TIME = 3.0  # a camera driver can block; then the program ends without it

NO_PICTURE = "Erst müssen alle drei Kameras ein Bild liefern."
CANNOT_OPEN = "Kamera {} lässt sich nicht öffnen. Benutzt sie ein anderes Programm?"

logger = logging.getLogger(__name__)


def _jpeg(picture: np.ndarray, quality: int = 85) -> bytes:
    options = [cv2.IMWRITE_JPEG_QUALITY, quality]
    return cv2.imencode(".jpg", picture, options)[1].tobytes()


def _base64(picture: np.ndarray) -> str:
    return base64.b64encode(_jpeg(picture)).decode()


def _sharpness(picture: np.ndarray) -> float:
    grey = cv2.cvtColor(picture, cv2.COLOR_BGR2GRAY)
    h, w = grey.shape
    middle = grey[h // 5 : -h // 5, w // 5 : -w // 5]
    return round(float(cv2.Laplacian(middle, cv2.CV_64F).var()), 1)


def _matching_order(
    pictures: list[np.ndarray], cams: list[Camera]
) -> tuple[int, ...] | None:
    """Which picture belongs to each calibration, None if they do not fit."""

    @cache
    def matches(picture: int, cam: int) -> bool:
        points, error = fit(pictures[picture], cams[cam])
        return points >= FIT_POINTS and error < FIT_ERROR

    for order in permutations(range(len(pictures)), len(cams)):
        if all(matches(picture, cam) for cam, picture in enumerate(order)):
            return order
    return None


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
        self._data_dir = data_dir
        self._clock = clock
        self._mode = "off"  # off, choose, align, detect
        self._reported = {"state": "off", "cameras": []}
        self._infos: list[DeviceInfo] = []
        self._devices: list[Device | None] = []  # None: could not be opened
        self._last_stored = -np.inf
        self._reset()

    def _reset(self) -> None:
        """Forget everything that belongs to one mode."""
        self._next_round = -np.inf
        self._snapshot: list[np.ndarray] | None = None
        self._blocked: set[int] = set()  # cameras with a reported error
        # Detection
        self._kinds: set[str] = set()
        self._exposures: list[float] = []
        self._cams: list[Camera] = []  # one per calibration, their order counts
        self._tracker: Tracker | None = None
        self._next_open = -np.inf
        self._need_button = False  # no stored picture of the empty board
        self._compared = False  # the board does not look like the stored picture
        self._store_now = False
        self._forget_pictures()

    def _forget_pictures(self) -> None:
        """The devices are new or gone."""
        self._assigned = False  # the devices are in the order of the calibrations
        self._last: list[np.ndarray] = []
        self._lost_since: float | None = None
        self._unfit_since: float | None = None
        self._next_fit = -np.inf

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
                self._open_for_setup("choose", self._list_devices())
            case "align":
                self.close()
                indexes = command["indexes"]
                known = {info.index: info for info in self._list_devices()}
                infos = [known.get(i, DeviceInfo(i, str(i), "")) for i in indexes]
                self._open_for_setup("align", infos)
            case "lock_exposure":
                if self._setup_pictures() is not None:
                    values = [device.lock_exposure() for device in self._devices]
                    self._send({"type": "exposures", "exposures": values})
            case "snapshot":
                self._snapshot = self._setup_pictures()
                if self._snapshot is not None:
                    self._send_pictures(self._snapshot)
            case "calibrate":
                self._calibrate(command["camera"], command["clicks"])
            case "detect":
                self.close()
                self._start_detection(command)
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
                    text = CANNOT_OPEN.format(info.name)
                    self._send({"type": "error", "text": text})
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

    def _set_state(self, state: str, working: list[bool]) -> None:
        """working: for each of the current cameras whether it has a picture."""
        cameras = [
            {"index": info.index, "name": info.name, "ok": ok}
            for info, ok in zip(self._infos, working)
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
                # A new tracker starts with the stored empty board, so no other dart
                # of this visit is reported
                self._tracker = None
                self._give_up([False] * len(self._infos), now + RETRY)

    # ---- setup ----

    def _open_for_setup(self, mode: str, infos: list[DeviceInfo]) -> None:
        self._mode = mode
        self._open(infos, [])

    def _setup_pictures(self) -> list[np.ndarray] | None:
        """Pictures of the three cameras, or an error message."""
        pictures = self._read() if self._mode == "align" else []
        if len(pictures) == 3 and all(p is not None for p in pictures):
            return pictures
        self._send({"type": "error", "text": NO_PICTURE})
        return None

    def _send_pictures(self, pictures: list[np.ndarray | None]) -> None:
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
        self._send({"type": "pictures", "pictures": shown})

    def _calibrate(self, camera: int, clicks: list[list[float]]) -> None:
        answer = dict.fromkeys(("error", "params", "size", "deviation", "jpeg"))
        if self._snapshot is None:
            answer["error"] = NO_PICTURE
        else:
            picture = self._snapshot[camera]
            try:
                cam, deviation, _ = calibrate(picture, clicks)
                answer["params"] = cam.p.tolist()
                answer["size"] = list(cam.size)
                answer["deviation"] = deviation
                answer["jpeg"] = _base64(draw_grid(picture.copy(), cam))
            except Exception as e:
                logger.info("calibration failed", exc_info=True)
                # Only calibrate() itself raises a plain ValueError with a German text
                known = type(e) is ValueError and "neu klicken" in str(e)
                text = str(e) if known else "Einmessen gescheitert - bitte neu klicken."
                answer["error"] = text
        self._send({"type": "calibrated", "camera": camera, **answer})

    # ---- detection ----

    def _start_detection(self, command: dict) -> None:
        cams = [Camera(c["size"], c["params"]) for c in command["calibrations"]]
        exposures = [float(value) for value in command["exposures"]]
        if len(cams) != 3 or len(exposures) != 3:
            raise ValueError("the detection needs three cameras")
        self._kinds = set(command["kinds"])
        self._cams, self._exposures = cams, exposures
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
            self._track(pictures)
        elif now >= self._next_fit:
            self._assign(pictures, now)

    def _open_for_detection(self) -> None:
        infos = [info for info in self._list_devices() if info.kind in self._kinds]
        if len(infos) >= 3:
            self._open(infos, self._exposures)
            if None not in self._devices:
                return
            working = [device is not None for device in self._devices]
        else:
            self._infos = infos
            working = [False] * len(infos)
        self._give_up(working, self._clock() + RETRY)

    def _give_up(self, working: list[bool], next_open: float) -> None:
        """Close the cameras and open them again later."""
        self._set_state("no_picture", working)
        self._close_devices()
        self._next_open = next_open

    def _without_picture(self, working: list[bool], now: float) -> None:
        if self._lost_since is None:
            self._lost_since = now
            self._unfit_since = None
            if self._tracker is not None and self._tracker.empty is not None:
                self._tracker.hold()
            elif self._tracker is not None:
                # Darts can land now: the next picture is not the empty board any more,
                # even if the button was pressed
                self._load_reference()
        if now - self._lost_since >= RETRY:
            self._give_up(working, now)
        elif self._reported["state"] != "starting":  # a camera needs a moment
            self._set_state("no_picture", working)

    def _assign(self, pictures: list[np.ndarray], now: float) -> None:
        """Find out which camera belongs to which calibration."""
        order = _matching_order(pictures, self._cams)
        if order is None:
            if self._unfit_since is None:
                self._unfit_since = now
            if now - self._unfit_since >= FIT_TIME:
                self._next_fit = now + RETRY
                self._set_state("recalibrate", [True] * len(pictures))
            elif self._reported["state"] != "starting":
                self._set_state("starting", [])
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
        if self._tracker is None:
            self._tracker = Tracker(self._cams)
            self._load_reference()

    def _load_reference(self) -> None:
        """Let the tracker wait for the stored empty board."""
        reference = [self._read_reference(i, c) for i, c in enumerate(self._cams)]
        self._need_button = any(picture is None for picture in reference)
        self._compared = False
        if not self._need_button:
            self._tracker.start(reference)

    def _track(self, pictures: list[np.ndarray]) -> None:
        tracker = self._tracker
        if not self._need_button:
            was_restless = tracker.restless
            event = tracker.feed(pictures)
            if event == "dart":
                self._report_dart()
            elif event == "empty":
                self._send({"type": "empty"})
                self._store_reference()
            elif tracker.empty is None:
                if was_restless and not tracker.restless:
                    self._load_reference()  # as after a lost picture
                elif not tracker.moving and not tracker.window:
                    self._compared = True
        if self._need_button:
            state = "board_unknown"
        elif tracker.restless:
            state = "restless"
        elif tracker.empty is not None:
            state = "ready"
        else:
            state = "board_unknown" if self._compared else "starting"
        if state != "starting":
            self._set_state(state, [True] * 3)
        elif self._reported["state"] != "starting":
            self._set_state(state, [])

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

    def _board_empty(self) -> None:
        # In the other states there is no picture that could show the empty board
        if self._reported["state"] in ("ready", "board_unknown", "restless"):
            self._tracker.set_empty()
            self._need_button = False
            self._compared = self._store_now = True
            self._set_state("board_unknown", [True] * 3)

    # ---- files ----

    def _reference_path(self, i: int) -> Path:
        return self._data_dir / f"empty_{i}.png"

    def _read_reference(self, i: int, cam: Camera) -> np.ndarray | None:
        """None if the file is missing, damaged or of another size."""
        try:
            data = np.frombuffer(self._reference_path(i).read_bytes(), np.uint8)
            picture = cv2.imdecode(data, cv2.IMREAD_COLOR)
        except (OSError, cv2.error):
            return None
        if picture is None or picture.shape[1::-1] != cam.size:
            return None
        return picture

    def _store_reference(self) -> None:
        now = self._clock()
        if not self._store_now and now - self._last_stored < STORE_INTERVAL:
            return
        self._store_now, self._last_stored = False, now
        try:
            self._data_dir.mkdir(parents=True, exist_ok=True)
            for i, picture in enumerate(self._tracker.empty):
                path = self._reference_path(i)
                new = path.with_suffix(".tmp")
                new.write_bytes(cv2.imencode(".png", picture)[1].tobytes())
                new.replace(path)
        except OSError:
            logger.exception("cannot store the empty board")

    def _store_dart(self, folder: Path) -> None:
        """Pictures before and after the last dart, to examine errors later."""
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S_%f")[:-3]
        try:
            folder.mkdir(parents=True, exist_ok=True)
            for name, pictures in zip(("before", "after"), self._tracker.pictures):
                for i, picture in enumerate(pictures):
                    path = folder / f"{stamp}_{i + 1}_{name}.jpg"
                    path.write_bytes(_jpeg(picture, 92))
        except OSError:
            logger.exception("cannot store the pictures of a dart")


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
