"""Passes the running quickmatch on between the main screen and the phones.

The match runs in the browser of the main screen, which has the last word: a phone
sends actions, the main screen carries them out and publishes the new state. Everything
here is kept in memory only.
"""

from __future__ import annotations

import asyncio
from collections.abc import Iterator
from contextlib import contextmanager
from itertools import count

from app.exceptions import AppError, conflict, forbidden
from app.models.player import Player
from app.schemas.quickmatch_live import (
    LiveQuickmatch,
    QuickmatchAction,
    QuickmatchPendingDarts,
    QuickmatchState,
)
from app.schemas.referee import PendingDart

ANSWER_TIMEOUT_S = 3.0
# A reload or the change to the versus screen interrupts the connection for a moment.
# After a lost connection, the main screen tries again in 3 s.
HOST_GRACE_S = 5.0


def _outdated() -> AppError:
    return conflict(
        "Der Spielstand hat sich geändert. Bitte prüfe ihn.", "stale_visit"
    )


def _not_open() -> AppError:
    return conflict(
        "Das Quickmatch ist auf dem Hauptbildschirm gerade nicht offen.", "not_open"
    )


def _no_answer() -> AppError:
    # Not 504: the Cloudflare tunnel would replace the answer with a page of its own
    return AppError(503, "Der Hauptbildschirm antwortet nicht.", "no_answer")


class Host:
    """Connection of a main screen."""

    def __init__(self) -> None:
        self.messages: asyncio.Queue[dict] = asyncio.Queue()  # still to be sent
        self.is_replaced = False  # by another main screen


class QuickmatchLive:
    def __init__(self) -> None:
        self._state: QuickmatchState | None = None
        self._is_open = False
        self._closing: asyncio.TimerHandle | None = None
        self._host: Host | None = None
        self._controller_id: int | None = None
        self._controller_name: str | None = None
        self._darts: list[PendingDart] = []
        self._phones: set[asyncio.Event] = set()
        self._action_ids = count(1)
        # None: the main screen is gone
        self._answers: dict[int, asyncio.Future[bool | None]] = {}

    # ---- main screen ----

    @contextmanager
    def connect_host(self) -> Iterator[Host]:
        """It counts as soon as it has published a state."""
        host = Host()
        try:
            yield host
        finally:
            if host is self._host:
                self._host = None
                self._give_up_actions()
                loop = asyncio.get_running_loop()
                self._closing = loop.call_later(HOST_GRACE_S, self._close)

    def publish(self, host: Host, state: QuickmatchState) -> None:
        is_control_due = host is not self._host
        if is_control_due:
            if self._host is not None:
                if host.is_replaced:
                    return
                self._replace_host()
            host.is_replaced = False
            self._host = host
        if self._closing is not None:
            self._closing.cancel()
            self._closing = None

        before = self._state
        self._state = state
        self._is_open = True
        if before is None or before.match not in (state.match, state.rematch_of):
            self._set_controller(None)
        elif (before.match, before.total_visits) != (state.match, state.total_visits):
            # Otherwise the main screen would show them again after a correction.
            is_control_due = is_control_due or bool(self._darts)
            self._darts = []
        if is_control_due:
            self._send_control()
        self._notify_phones()

    def answer(self, host: Host, action_id: int, done: bool) -> None:
        future = self._answers.get(action_id)
        if host is self._host and future is not None and not future.done():
            future.set_result(done)

    def take_over(self, host: Host) -> None:
        """The main screen takes the entry back."""
        if host is self._host:
            self._set_controller(None)
            self._notify_phones()

    def _replace_host(self) -> None:
        self._host.is_replaced = True
        # It has to be usable without the phone.
        self._host.messages.put_nowait(self._control(None, []))
        self._give_up_actions()

    def _give_up_actions(self) -> None:
        for future in self._answers.values():
            if not future.done():
                future.set_result(None)

    def _close(self) -> None:
        self._closing = None
        self._is_open = False
        self._notify_phones()

    def _control(self, controller: str | None, darts: list[PendingDart]) -> dict:
        return {
            "type": "control",
            "controller": controller,
            "match": self._state.match,
            "total_visits": self._state.total_visits,
            "darts": [dart.model_dump() for dart in darts],
        }

    def _send_control(self) -> None:
        if self._host is not None:
            message = self._control(self._controller_name, self._darts)
            self._host.messages.put_nowait(message)

    # ---- phones ----

    @contextmanager
    def subscribe(self) -> Iterator[asyncio.Event]:
        """The event is set after every change."""
        news = asyncio.Event()
        self._phones.add(news)
        try:
            yield news
        finally:
            self._phones.discard(news)

    def view(self) -> LiveQuickmatch | None:
        if self._state is None:
            return None
        return LiveQuickmatch(
            **self._state.model_dump(),
            is_open=self._is_open,
            controller_id=self._controller_id,
            controller_name=self._controller_name,
        )

    def claim(self, player: Player) -> None:
        if not self._is_open:
            raise _not_open()
        if self._controller_id != player.id:
            self._set_controller(player)
            self._notify_phones()

    def release(self, player: Player) -> None:
        if self._controller_id == player.id:
            self._set_controller(None)
            self._notify_phones()

    def show_darts(self, player: Player, pending: QuickmatchPendingDarts) -> None:
        self._ensure_current(player, pending)
        self._darts = pending.darts
        self._send_control()

    async def act(self, player: Player, action: QuickmatchAction) -> None:
        """Returns when the main screen has carried the action out."""
        self._ensure_current(player, action)
        if self._host is None:
            raise _no_answer() if self._is_open else _not_open()
        action_id = next(self._action_ids)
        future = asyncio.get_running_loop().create_future()
        self._answers[action_id] = future
        self._host.messages.put_nowait(
            {"type": "action", "id": action_id, **action.model_dump(mode="json")}
        )
        try:
            async with asyncio.timeout(ANSWER_TIMEOUT_S):
                done = await future
        except TimeoutError:
            done = None
        finally:
            del self._answers[action_id]
        if done is None:
            raise _no_answer()
        if not done:
            raise _outdated()

    def _ensure_current(
        self, player: Player, seen: QuickmatchPendingDarts | QuickmatchAction
    ) -> None:
        if self._state is None or self._controller_id != player.id:
            raise forbidden(
                "Die Eingabe läuft gerade auf einem anderen Gerät.", "not_controller"
            )
        if (seen.match, seen.total_visits) != (
            self._state.match,
            self._state.total_visits,
        ):
            raise _outdated()

    def _set_controller(self, player: Player | None) -> None:
        self._controller_id = player.id if player else None
        self._controller_name = player.name if player else None
        self._darts = []
        self._send_control()

    def _notify_phones(self) -> None:
        for news in self._phones:
            news.set()


quickmatch_live = QuickmatchLive()
