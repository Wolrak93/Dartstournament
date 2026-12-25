"""Rules of the Rumble, the elimination game that replaces the third-place match.

A player in setup mode has to beat the hurdle; the score becomes their number,
and they have three visits to check it out. Every checkout eliminates at least
one other player.

Only the order and the visits are stored. play_rumble() replays them into the
full state, so undo just means leaving out the last visit.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from app.services.events import DetectedEvent, detect_events
from app.services.match import Dart, VisitResult, process_visit, validate_dart

BASE_HURDLE = 26
FINISH_VISITS = 3


@dataclass
class RumblePlayer:
    """Current status of one participant."""

    player_id: int
    target: int | None = None  # own number; None in setup mode
    remaining: int | None = None  # None in setup mode
    visits_left: int = 0  # 0 in setup mode
    is_safe: bool = False
    last_checkout: int = 0
    out_position: int | None = None  # 1 = first out; players out together share it


@dataclass(frozen=True)
class RumbleVisitOutcome:
    """What a single visit has caused."""

    player_id: int
    total: int  # 0 after a bust
    is_bust: bool
    remaining_after: int | None  # None if the visit was thrown in setup mode
    new_target: int | None  # set if the visit led into finish mode
    has_failed: bool  # third visit without a checkout
    is_checkout: bool
    eliminated_ids: tuple[int, ...]  # in the order of play
    events: tuple[DetectedEvent, ...]


@dataclass
class RumbleState:
    """Full state of the game after all visits."""

    players: list[RumblePlayer]  # in the order of play, including those who are out
    hurdle: int = BASE_HURDLE
    current_player_id: int | None = None  # None after the end
    winner_id: int | None = None
    outcomes: list[RumbleVisitOutcome] = field(default_factory=list)


def play_rumble(order: list[int], visits: list[list[Dart]]) -> RumbleState:
    """Replay all visits of a Rumble.

    Args:
        order:  Player IDs in the order of play.
        visits: The darts of all visits, oldest first, exactly 3 per visit.

    Raises:
        ValueError: If a visit follows after the end of the game.
    """
    state = RumbleState(players=[RumblePlayer(player_id) for player_id in order])
    index = 0
    state.current_player_id = order[index]

    for darts in visits:
        if state.winner_id is not None:
            raise ValueError("The Rumble is already finished")

        thrower = state.players[index]
        if thrower.target is None:
            outcome = _play_setup_visit(state, thrower, darts)
        else:
            outcome = _play_finish_visit(state, thrower, darts)
        state.outcomes.append(outcome)
        state.hurdle = _hurdle(state.players)

        still_in = [p for p in state.players if p.out_position is None]
        if len(still_in) == 1:
            state.winner_id = still_in[0].player_id
            state.current_player_id = None
            continue

        index = _next_index(state.players, index)
        state.players[index].is_safe = False
        state.current_player_id = state.players[index].player_id

    return state


def players_at_risk(state: RumbleState) -> list[int]:
    """Who would be out if the current player checked out; empty in setup mode."""
    thrower = next(
        (p for p in state.players if p.player_id == state.current_player_id), None
    )
    if thrower is None or thrower.target is None:
        return []
    return [p.player_id for p in _hit_by_checkout(state.players, thrower)]


def _hurdle(players: list[RumblePlayer]) -> int:
    """The highest number in finish mode, or the base hurdle."""
    return max(
        (p.target for p in players if p.target is not None), default=BASE_HURDLE
    )


def _next_index(players: list[RumblePlayer], index: int) -> int:
    """Index of the next player who is still in the game."""
    index = (index + 1) % len(players)
    while players[index].out_position is not None:
        index = (index + 1) % len(players)
    return index


def _play_setup_visit(
    state: RumbleState, thrower: RumblePlayer, darts: list[Dart]
) -> RumbleVisitOutcome:
    if len(darts) != 3:
        raise ValueError("A visit must contain exactly 3 darts")
    for dart in darts:
        validate_dart(dart)

    total = sum(dart.score for dart in darts)
    new_target = total if total > state.hurdle else None
    if new_target is not None:
        thrower.target = new_target
        thrower.remaining = new_target
        thrower.visits_left = FINISH_VISITS

    # There is no remaining score in setup mode. 0 without a finishing dart
    # triggers neither remaining-score events nor finish events.
    result = VisitResult(
        darts=darts,
        total=total,
        is_bust=False,
        remaining_after=0,
        finishing_dart=None,
        single_out_mode=False,
    )
    return RumbleVisitOutcome(
        player_id=thrower.player_id,
        total=total,
        is_bust=False,
        remaining_after=None,
        new_target=new_target,
        has_failed=False,
        is_checkout=False,
        eliminated_ids=(),
        events=tuple(detect_events(result, 0, is_vorrunde=False)),
    )


def _play_finish_visit(
    state: RumbleState, thrower: RumblePlayer, darts: list[Dart]
) -> RumbleVisitOutcome:
    remaining_before = thrower.remaining
    result = process_visit(
        darts,
        remaining_before,
        visit_number=FINISH_VISITS - thrower.visits_left + 1,
        single_out_mode=False,
    )
    thrower.remaining = result.remaining_after
    thrower.visits_left -= 1

    is_checkout = result.remaining_after == 0
    has_failed = not is_checkout and thrower.visits_left == 0
    eliminated: list[RumblePlayer] = []
    if is_checkout:
        thrower.last_checkout = thrower.target
        thrower.is_safe = True
        eliminated = _eliminate(state.players, thrower)
    if is_checkout or has_failed:
        thrower.target = None
        thrower.remaining = None
        thrower.visits_left = 0

    return RumbleVisitOutcome(
        player_id=thrower.player_id,
        total=result.total,
        is_bust=result.is_bust,
        remaining_after=result.remaining_after,
        new_target=None,
        has_failed=has_failed,
        is_checkout=is_checkout,
        eliminated_ids=tuple(p.player_id for p in eliminated),
        events=tuple(detect_events(result, remaining_before, is_vorrunde=False)),
    )


def _hit_by_checkout(
    players: list[RumblePlayer], thrower: RumblePlayer
) -> list[RumblePlayer]:
    """The players who are out if the thrower checks out."""
    others = [p for p in players if p.out_position is None and p is not thrower]
    unsafe = [p for p in others if p.target is None and not p.is_safe]
    finishing = [p for p in others if p.target is not None]

    if unsafe:
        return unsafe
    if finishing:
        return [min(finishing, key=lambda p: p.target)]
    # Equal checkouts are impossible: both players were in finish mode at
    # the same time, where all numbers are different.
    return [min(others, key=lambda p: p.last_checkout)]


def _eliminate(
    players: list[RumblePlayer], thrower: RumblePlayer
) -> list[RumblePlayer]:
    """Take out the players who are hit by the checkout of the thrower."""
    eliminated = _hit_by_checkout(players, thrower)
    position = 1 + max((p.out_position or 0 for p in players), default=0)
    for player in eliminated:
        player.out_position = position
        player.target = None
        player.remaining = None
        player.visits_left = 0
        player.is_safe = False
    return eliminated
