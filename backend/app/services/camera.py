"""The cameras at the dartboard: state, settings, setup and darts for the entry.

The pictures are processed by a separate program, see app/camera/worker.py for its
commands and messages.
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import asdict, dataclass, field

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.database import AsyncSessionLocal
from app.exceptions import AppError, conflict
from app.models.camera_settings import CameraSettings
from app.services.camera_process import CameraProcess
from app.services.camera_visits import CameraVisits

RESTART_DELAY = 2.0  # seconds, like all times here
MAX_RESTARTS = 3  # in a row
CRASH_MEMORY = 600.0  # so long without a crash: the next one is the first again
SETUP_TIME = 15.0  # without a request of the setup, the page has been closed
ANSWER_TIME = 10.0

CAMERAS = 3
_ROW_ID = 1
_OFF = {"cmd": "off"}

logger = logging.getLogger(__name__)


def _no_answer() -> AppError:
    return AppError(504, "Das Kamera-Programm antwortet nicht.", "camera_no_answer")


def _no_setup() -> AppError:
    return conflict("Bitte zuerst die Kameras ausrichten.", "no_setup")


@dataclass
class _Draft:
    """Results of the running setup, one entry per camera. Not saved yet."""

    kinds: list[str] = field(default_factory=list)
    exposures: list[float] = field(default_factory=list)
    calibrations: list[dict | None] = field(default_factory=lambda: [None] * CAMERAS)

    @property
    def complete(self) -> bool:
        return bool(self.kinds and self.exposures and all(self.calibrations))


class CameraService:
    def __init__(
        self,
        command: list[str] | None = None,
        sessions: async_sessionmaker[AsyncSession] = AsyncSessionLocal,
    ) -> None:
        self._command = command
        self._sessions = sessions
        self._settings = CameraSettings(
            enabled=False, kinds=[], exposures=[], calibrations=[]
        )
        self._saving = asyncio.Lock()
        # Program
        self._process: CameraProcess | None = None
        self._wanted: dict = _OFF  # the program gets this command after every start
        self._crashes = 0
        self._last_crash = 0.0
        self._restart: asyncio.TimerHandle | None = None
        # Setup
        self._draft = _Draft()
        self._setup_end: asyncio.TimerHandle | None = None
        self._runs = 0  # number of the last "choose" or "align"
        # The request that waits for a message with these values
        self._asking = asyncio.Lock()
        self._expected: dict = {}
        self._answer: asyncio.Future[dict] | None = None
        # Entry of the visits. The entry remembers the ids of the darts, so they must
        # differ from those before a restart of the backend.
        self._visits = CameraVisits(first_id=time.time_ns() // 1_000_000)
        self._owner: str | None = None  # the client that gets the darts
        self.clients: set[asyncio.Event] = set()
        # As reported by the program
        self.error: str | None = None
        self._forget_reports()

    def _forget_reports(self) -> None:
        """The program begins with something new."""
        self.state = "starting" if self._wanted["cmd"] == "detect" else "off"
        self.cameras: list[dict] = []
        self.darts: list[dict] = []  # since the last empty board
        self.pictures: list[dict] = []
        self._visits.interrupted()
        self._tell_clients()

    @property
    def enabled(self) -> bool:
        return self._settings.enabled

    @property
    def calibrated(self) -> bool:
        return bool(self._settings.calibrations)

    # ---- start and end of the app ----

    async def start(self) -> None:
        """Never fails: the app also works without cameras."""
        try:
            async with self._sessions() as db:
                settings = await db.get(CameraSettings, _ROW_ID)
            if settings is not None:
                self._settings = settings
            if self.enabled:
                self._resume()
        except Exception:
            logger.exception("cannot start the cameras")

    async def stop(self) -> None:
        self._wanted = _OFF
        for timer in (self._restart, self._setup_end):
            if timer is not None:
                timer.cancel()
        self._restart = self._setup_end = None
        process, self._process = self._process, None
        self._end_request()
        if process is not None:
            try:
                await asyncio.to_thread(process.stop)
            except Exception:
                logger.exception("cannot stop the camera program")
        self._forget_reports()

    # ---- program ----

    def _switch(self, command: dict) -> None:
        """Let the program do something else. It is started if necessary."""
        self._wanted = command
        self._draft = _Draft()
        cameras = self.cameras
        self._forget_reports()
        if command != _OFF:
            self.error = None
        if self._process is not None:
            # The program reports them only after a change
            self.cameras = cameras
            self._process.send(command)
        elif self._restart is None and command != _OFF:
            self._crashes = 0
            self._launch()

    def _launch(self) -> None:
        self._restart = None
        if self._wanted == _OFF:
            return  # switched off since the crash; _switch() starts it when needed
        self.error = None
        process = CameraProcess(self._on_message, self._on_exit, self._command)
        try:
            process.start()
        except OSError:
            logger.exception("cannot start the camera program")
            self._crashed()
            return
        self._process = process
        process.send(self._wanted)

    def _on_exit(self) -> None:
        if self._process is not None:  # otherwise it is a late call during stop()
            self._crashed()

    def _crashed(self) -> None:
        self._process = None
        self._end_request()
        self._forget_reports()
        if self._wanted == _OFF:
            return  # _switch() starts it again when it is needed
        loop = asyncio.get_running_loop()
        if loop.time() - self._last_crash >= CRASH_MEMORY:
            self._crashes = 0
        self._last_crash = loop.time()
        self._crashes += 1
        if self._crashes > MAX_RESTARTS:
            logger.error("the camera program is not started again")
            self.state = "stopped"
        else:
            self._restart = loop.call_later(RESTART_DELAY, self._launch)

    def _on_message(self, message: dict) -> None:
        """All messages of the program arrive here."""
        match message["type"]:
            case "state":
                self.state = message["state"]
                self.cameras = message["cameras"]
                if self.state == "ready":
                    self.error = None
                self._tell_clients()
            case "pictures":
                # Otherwise it is a late picture of an earlier step or search
                if message["run"] == self._wanted.get("run"):
                    self.pictures = message["pictures"]
            case "dart":
                # In these states, it is a late message of the last detection
                if self.state not in ("starting", "off"):
                    keys = ("field", "sure", "neighbours")
                    dart = {key: message[key] for key in keys}
                    self.darts.append(dart)
                    self._visits.dart(**dart)
                    self._tell_clients()
            case "empty":
                self.darts = []
                self._visits.emptied()
            case "error":
                self.error = message["text"]  # None: solved
                if self.error is not None:
                    self._end_request(conflict(self.error, "camera_error"))
        if self._is_waiting() and all(
            message.get(key) == value for key, value in self._expected.items()
        ):
            self._answer.set_result(message)

    # ---- requests that wait for an answer ----

    async def _ask(self, command: dict, expected: dict) -> dict:
        """Send the command and wait for a message with the expected values."""
        try:
            # One at a time, so that nobody gets the answer or error of another one
            async with asyncio.timeout(ANSWER_TIME), self._asking:
                if self._wanted["cmd"] != "align":
                    raise _no_setup()
                if self._process is None:
                    raise _no_answer()
                self._expected = expected
                self._answer = asyncio.get_running_loop().create_future()
                self._process.send(command)
                return await self._answer
        except TimeoutError:
            raise _no_answer() from None

    def _is_waiting(self) -> bool:
        return self._answer is not None and not self._answer.done()

    def _end_request(self, error: AppError | None = None) -> None:
        if self._is_waiting():
            self._answer.set_exception(error or _no_answer())

    # ---- setup ----

    def touch(self) -> None:
        """Somebody works on the setup: if it is running, it goes on for a while."""
        if self._setup_end is not None:
            self._setup_end.cancel()
            loop = asyncio.get_running_loop()
            self._setup_end = loop.call_later(SETUP_TIME, self.end_setup)

    def setup_pictures(self) -> list[dict]:
        """An error if no setup is running, so that the page learns of its end."""
        if self._setup_end is None:
            raise _no_setup()
        return self.pictures

    def choose(self) -> None:
        self._set_up({"cmd": "choose"})

    def align(self, indexes: list[int]) -> None:
        self._set_up({"cmd": "align", "indexes": indexes})

    def _set_up(self, command: dict) -> None:
        self._runs += 1
        self._switch({**command, "run": self._runs})
        if self._setup_end is None:
            loop = asyncio.get_running_loop()
            self._setup_end = loop.call_later(SETUP_TIME, self.end_setup)

    def end_setup(self) -> None:
        """Back to the detection, or close the cameras. Drops unsaved results."""
        if self._setup_end is None:
            return
        if self.state == "stopped":
            # Only switching on or a new setup starts the program again
            self._forget_setup()
            self._wanted = self._usual_command()
        else:
            self._resume()

    def _forget_setup(self) -> None:
        self._draft = _Draft()
        if self._setup_end is not None:
            self._setup_end.cancel()
            self._setup_end = None

    def _usual_command(self) -> dict:
        if not self.enabled:
            return _OFF
        return {
            "cmd": "detect",
            "kinds": self._settings.kinds,
            "exposures": self._settings.exposures,
            "calibrations": self._settings.calibrations,
        }

    def _resume(self) -> None:
        """Begin a new detection, or close the cameras if they are switched off."""
        self._forget_setup()
        self._switch(self._usual_command())

    async def lock_exposure(self) -> list[float]:
        draft = self._draft
        answer = await self._ask({"cmd": "lock_exposure"}, {"type": "exposures"})
        draft.exposures = answer["exposures"]
        return draft.exposures

    async def take_snapshot(self) -> list[dict]:
        draft = self._draft
        expected = {"type": "pictures", "snapshot": True}
        answer = await self._ask({"cmd": "snapshot"}, expected)
        draft.kinds = [picture["kind"] for picture in answer["pictures"]]
        return answer["pictures"]

    async def calibrate(self, camera: int, clicks: list[tuple[float, float]]) -> dict:
        """Returns the message "calibrated", also if the clicks do not fit."""
        draft = self._draft
        draft.calibrations[camera] = None  # new clicks: the last result was rejected
        answer = await self._ask(
            {"cmd": "calibrate", "camera": camera, "clicks": clicks},
            {"type": "calibrated", "camera": camera},
        )
        if answer["error"] is None:
            result = {"size": answer["size"], "params": answer["params"]}
            draft.calibrations[camera] = result
        return answer

    async def save_calibration(self) -> None:
        async with self._saving:
            draft = self._draft
            if not draft.complete:
                raise conflict(
                    "Es sind noch nicht alle drei Kameras eingemessen.",
                    "calibration_incomplete",
                )
            await self._store(
                kinds=draft.kinds,
                exposures=draft.exposures,
                # A copy, because new clicks change the list of the draft
                calibrations=list(draft.calibrations),
            )
            self._resume()

    async def set_enabled(self, enabled: bool) -> None:
        async with self._saving:
            if enabled and not self.calibrated:
                raise conflict("Bitte zuerst die Kameras einrichten.", "not_calibrated")
            await self._store(enabled=enabled)
            self._resume()

    async def _store(self, **values: object) -> None:
        async with self._sessions() as db:
            settings = await db.get(CameraSettings, _ROW_ID)
            if settings is None:
                settings = CameraSettings(id=_ROW_ID)
                db.add(settings)
            for name, value in values.items():
                setattr(settings, name, value)
            await db.commit()
        self._settings = settings

    def report_empty_board(self) -> None:
        if self._process is not None:
            self._process.send({"cmd": "board_empty"})

    # ---- entry of the visits ----

    @contextmanager
    def connect(self) -> Iterator[asyncio.Event]:
        """For a client: the event is set if there is something new in entry_view()."""
        news = asyncio.Event()
        news.set()
        self.clients.add(news)
        try:
            yield news
        finally:
            self.clients.discard(news)

    def _tell_clients(self) -> None:
        """They are served later, with the state of that moment."""
        for news in self.clients:
            news.set()

    def enter(self, client: str, opened: bool, game: str, leg: int, visit: int) -> None:
        """The client enters this visit. The entry that was opened last gets the darts.

        opened: False if the client only reconnected or goes on with the next visit.
        """
        if opened or self._owner is None:
            self._owner = client
        if self.is_owner(client):
            # Only there, the number also counts the visits of the computer
            may_skip = game.startswith("quickmatch:")
            self._visits.enter(game, leg, visit, may_skip=may_skip)
        self._tell_clients()

    def is_owner(self, client: str | None) -> bool:
        return client is not None and client == self._owner

    def remove_dart(self, dart_id: int) -> None:
        self._visits.remove(dart_id)
        self._tell_clients()

    def entry_view(self, client: str | None) -> dict:
        """What the client sees. None: it does not enter a visit."""
        if self.is_owner(client):
            game, leg, visit = self._visits.entry
            darts = [asdict(dart) for dart in self._visits.shown]
        else:
            game = leg = visit = None
            darts = []
        # Without the cameras, no device is told of another one
        elsewhere = (
            client is not None and not self.is_owner(client) and self.state != "off"
        )
        return {
            "state": "elsewhere" if elsewhere else self.state,
            "game": game,
            "leg": leg,
            "visit": visit,
            "darts": darts,
        }


camera = CameraService()
