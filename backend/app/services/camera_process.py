"""Runs the camera program as a child process and exchanges JSON lines with it.

With threads, because the event loop of `uvicorn --reload` on Windows has no
subprocesses.
"""

from __future__ import annotations

import asyncio
import io
import json
import logging
import queue
import subprocess
import sys
import threading
from collections.abc import Callable
from contextlib import suppress
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[2]
STOP_TIME = 5.0  # seconds; the program itself needs 3 s if a camera driver blocks

logger = logging.getLogger(__name__)


def _default_command() -> list[str]:
    data_dir = Path("camera_data").resolve()  # beside darts.db
    return [sys.executable, "-m", "app.camera.worker", str(data_dir)]


class CameraProcess:
    """One run of the program: start() once, then stop() unless it ended by itself.

    The callbacks run in the event loop of start(): on_message for every message,
    on_exit after an unexpected end. After stop() there are no more calls.
    """

    def __init__(
        self,
        on_message: Callable[[dict], None],
        on_exit: Callable[[], None],
        command: list[str] | None = None,
    ) -> None:
        self._on_message = on_message
        self._on_exit = on_exit
        self._command = command or _default_command()
        self._commands: queue.SimpleQueue[dict | None] = queue.SimpleQueue()
        self._stopping = False

    def start(self) -> None:
        """Raises an OSError if the program cannot be started."""
        self._loop = asyncio.get_running_loop()
        # Popen passes on only the three pipes and keeps our ends of them for itself.
        # So stdin of the program closes in any case when the backend ends.
        self._process = subprocess.Popen(
            self._command,
            cwd=BACKEND_DIR,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        self._threads = [
            threading.Thread(target=target, daemon=True)
            for target in (self._read, self._write, self._pass_on_log)
        ]
        for thread in self._threads:
            thread.start()

    def send(self, command: dict) -> None:
        """Never blocks, even if the program does not read."""
        self._commands.put(command)

    def stop(self) -> None:
        """Blocks until the program has ended."""
        self._stopping = True
        self._commands.put(None)
        try:
            self._process.wait(STOP_TIME)
        except subprocess.TimeoutExpired:
            logger.warning("the camera program does not end and is killed")
            self._process.kill()
            self._process.wait()
        for thread in self._threads:
            thread.join(1)

    def _write(self) -> None:
        with suppress(OSError), self._process.stdin as stdin:
            while (command := self._commands.get()) is not None:
                stdin.write(json.dumps(command).encode() + b"\n")
                stdin.flush()

    def _read(self) -> None:
        with self._process.stdout as stdout:
            for line in stdout:
                try:
                    message = json.loads(line)
                except ValueError:
                    logger.warning("not a message: %.200r", line)
                    continue
                self._call(self._on_message, message)
        code = self._process.wait()
        self._commands.put(None)
        if not self._stopping:
            logger.warning("the camera program has ended with code %s", code)
        self._call(self._on_exit)

    def _pass_on_log(self) -> None:
        # The program has no console, so it cannot write to that of the backend itself
        with io.TextIOWrapper(self._process.stderr, errors="replace") as log:
            for line in log:
                with suppress(OSError, ValueError):
                    print(line, end="", file=sys.stderr)

    def _call(self, callback: Callable[..., None], *arguments: dict) -> None:
        def call() -> None:
            if not self._stopping:
                callback(*arguments)

        with suppress(RuntimeError):  # the event loop has ended with the backend
            self._loop.call_soon_threadsafe(call)
