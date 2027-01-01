"""Assigns the darts seen by the cameras to the visits of a game.

The cameras only know "a dart landed" and "the board is empty". The darts between two
empty boards are one camera visit.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

MAX_WAITING = 20  # visits, e.g. if people go on throwing after a game
MAX_DARTS = 10  # of one visit, with false alarms


@dataclass(frozen=True)
class CameraDart:
    id: int
    field: str  # T20, B, BE, 0
    sure: bool
    neighbours: tuple[str, ...]  # nearest first


_Visit = list[CameraDart]


class CameraVisits:
    """The entry shows the camera visit that was assigned to its visit number.

    Without one, it shows the oldest camera visit that waits in the queue.
    """

    def __init__(self, first_id: int = 1) -> None:
        self._next_id = first_id
        self._entry: tuple[str, int, int] | None = None
        # Camera visit, or None if it has none, for each number of this game and leg
        self._assigned: dict[int, _Visit | None] = {}
        self._waiting: list[_Visit] = []
        self._open: _Visit | None = None  # gets the next dart; the last one waiting
        self._ignoring = False  # the darts until the board is empty

    @property
    def entry(self) -> tuple[str, int, int] | None:
        """Game, leg and number of the visit that is being entered."""
        return self._entry

    @property
    def shown(self) -> list[CameraDart]:
        return list(self._shown() or [])

    def _shown(self) -> _Visit | None:
        if self._entry is None:
            return None
        visit = self._entry[2]
        if visit in self._assigned:
            return self._assigned[visit]
        return self._waiting[0] if self._waiting else None

    def enter(self, game: str, leg: int, visit: int, *, may_skip: bool = False) -> None:
        """visit: number of visits of the leg that were already recorded.

        may_skip: numbers that were never entered are visits without camera darts, e.g.
            of the computer. Otherwise, they were confirmed during an outage.
        """
        old, self._entry = self._entry, (game, leg, visit)
        if old is None or old[:2] != (game, leg):
            self._assigned = {}
            self._waiting = []
            self._close()
        elif visit > old[2]:
            skipped = range(old[2] + 1, visit)
            if not may_skip and any(n not in self._assigned for n in skipped):
                self._lose_track(range(old[2], visit))
            elif old[2] not in self._assigned:
                self._confirm(old[2])
        elif visit < old[2]:
            # Missing numbers were recorded before the backend was started: the
            # waiting darts belong to a later visit
            for number in range(visit, old[2]):
                self._assigned.setdefault(number, None)

    def _confirm(self, visit: int) -> None:
        confirmed = self._waiting.pop(0) if self._waiting else None
        self._assigned[visit] = confirmed
        if confirmed is self._open:
            self._close()

    def _lose_track(self, numbers: range) -> None:
        """Nobody knows which of the waiting visits belong to these numbers."""
        for number in numbers:
            self._assigned.setdefault(number, None)
        self._waiting = []
        self._close()

    def _close(self) -> None:
        """The open visit gets no more darts."""
        if self._open is not None:
            self._open = None
            self._ignoring = True

    def dart(self, field: str, sure: bool, neighbours: Sequence[str]) -> None:
        if self._ignoring:
            return
        if self._open is None:
            if self._entry is None or len(self._waiting) >= MAX_WAITING:
                self._ignoring = True
                return
            self._open = []
            self._waiting.append(self._open)
        if len(self._open) < MAX_DARTS:
            dart = CameraDart(self._next_id, field, sure, tuple(neighbours))
            self._next_id += 1
            self._open.append(dart)

    def emptied(self) -> None:
        self._open = None
        self._ignoring = False
        self._drop_visits_without_darts()

    def interrupted(self) -> None:
        """A new run of the detection: it begins with an empty board."""
        self._open = None
        self._ignoring = True
        self._drop_visits_without_darts()

    def remove(self, dart_id: int) -> None:
        for visit in (*self._waiting, *self._assigned.values()):
            if visit:
                visit[:] = [dart for dart in visit if dart.id != dart_id]
        self._drop_visits_without_darts()

    def _drop_visits_without_darts(self) -> None:
        """Waiting, they would delay all later visits.

        Mostly they were only false alarms. But if all darts of a real visit were
        deleted after the next player had thrown, the darts of that player appear one
        visit early, and those that land after the confirmation are ignored.
        """
        self._waiting = [v for v in self._waiting if v or v is self._open]
