"""Rules for the referee role: who may take it and who may enter a match."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator

from app.exceptions import AppError, conflict, forbidden
from app.models.match import Match, MatchStatus
from app.models.player import Player
from app.services.betting import side_of

# May take over every match at any time, even the own one.
HEAD_REFEREE_NAME = "Joachim"

# Held from the first read to the commit of every request that changes a match or
# its referee. Without it, two volunteers or two quick taps could both succeed.
# Always taken before betting_lock.
match_lock = asyncio.Lock()


async def hold_match_lock() -> AsyncIterator[None]:
    """Dependency for endpoints that change a match or its referee."""
    async with match_lock:
        yield


def is_head_referee(player: Player) -> bool:
    # Without Joachim in the database, a guest could register with his name.
    return player.name == HEAD_REFEREE_NAME and not player.is_spectator


def claim_error(
    match: Match,
    player: Player,
    participant_ids: set[int],
    referee_name: str | None,
    other_match: Match | None,
) -> AppError | None:
    """Reason why the player cannot take the role, or None if they can.

    referee_name: name of the current referee.
    other_match: unfinished match of which the player is the referee already.
    """
    if match.status == MatchStatus.finished:
        return conflict("Das Match ist schon beendet.", "invalid_match_status")
    if match.referee_id == player.id or is_head_referee(player):
        return None
    if player.id not in participant_ids:
        return forbidden("Gäste können nicht Schiedsrichter sein.", "guest")
    if side_of(match, player.id) is not None:
        return forbidden("Du kannst nicht dein eigenes Match leiten.", "own_match")
    if match.referee_id is not None:
        return conflict(f"{referee_name} ist schon Schiedsrichter.", "referee_taken")
    if other_match is not None:
        return conflict("Du leitest schon ein anderes Match.", "other_match")
    return None


def ensure_may_enter(match: Match, player: Player | None) -> None:
    """Allow the referee on the phone, or the laptop if there is no referee.

    player: owner of the login token; None for the laptop, which has no login.
    """
    if player is None:
        if match.referee_id is not None:
            raise conflict(
                "Die Eingabe läuft gerade über das Handy.", "referee_active"
            )
    elif match.referee_id != player.id:
        raise conflict("Du bist nicht Schiedsrichter dieses Matches.", "not_referee")


def ensure_current(known_visits: int | None, total_visits: int) -> None:
    """Reject requests that are repeated or late, e.g. on unreliable Wi-Fi."""
    if known_visits is not None and known_visits != total_visits:
        raise conflict(
            "Der Spielstand hat sich geändert. Bitte prüfe ihn.", "stale_visit"
        )
