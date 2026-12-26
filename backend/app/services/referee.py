"""Rules for the referee role: who may take it and who may enter a game."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator

from app.exceptions import AppError, conflict, forbidden
from app.models.match import Match, MatchStatus, RoundType
from app.models.player import Player
from app.models.rumble import Rumble
from app.schemas.referee import PendingBullThrow

# May take over every game that is open on the main screen, even the own one.
HEAD_REFEREE_NAME = "Joachim"

# Held from the first read to the commit of every request that changes a game (match
# or Rumble) or its referee. Without it, two volunteers or two quick taps could both
# succeed.
# Always taken before betting_lock.
match_lock = asyncio.Lock()

# Selections of the bull throw on the phone by match ID, until they are confirmed.
# Only for the display: a main screen that is opened meanwhile gets them from here.
pending_bull_throws: dict[int, PendingBullThrow] = {}


async def hold_match_lock() -> AsyncIterator[None]:
    """Dependency for endpoints that change a game or its referee."""
    async with match_lock:
        yield


def is_head_referee(player: Player) -> bool:
    # Without Joachim in the database, a guest could register with his name.
    return player.name == HEAD_REFEREE_NAME and not player.is_spectator


def can_have_referee(game: Match | Rumble, status: MatchStatus) -> bool:
    """Whether the game was started on the main screen, so that referees can volunteer.

    A running game counts as well, e.g. in a copied tournament.
    """
    return game.is_opened or status != MatchStatus.pending


def claim_error(
    player: Player,
    *,
    is_finished: bool,
    is_opened: bool,
    is_own_game: bool,
    referee_id: int | None,
    participant_ids: set[int],
    referee_name: str | None,
    has_other_game: bool,
) -> AppError | None:
    """Reason why the player cannot take the role, or None if they can.

    is_finished, is_opened, is_own_game, referee_id, referee_name: about the match or
    Rumble; is_opened: see can_have_referee.
    participant_ids: everybody who takes part in the tournament.
    has_other_game: the player is the referee of another unfinished game.
    """
    if is_finished:
        return conflict("Das Spiel ist schon beendet.", "invalid_match_status")
    if referee_id == player.id:
        return None
    if not is_opened:
        return conflict(
            "Das Spiel ist noch nicht auf dem Hauptbildschirm gestartet.",
            "not_opened",
        )
    if is_head_referee(player):
        return None
    if player.id not in participant_ids:
        return forbidden("Gäste können nicht Schiedsrichter sein.", "guest")
    if is_own_game:
        return forbidden("Du kannst nicht dein eigenes Spiel leiten.", "own_match")
    if referee_id is not None:
        return conflict(f"{referee_name} ist schon Schiedsrichter.", "referee_taken")
    if has_other_game:
        return conflict("Du leitest schon ein anderes Spiel.", "other_match")
    return None


def ensure_may_enter(game: Match | Rumble, player: Player | None) -> None:
    """Allow the referee on the phone, or the laptop if there is no referee.

    player: owner of the login token; None for the laptop, which has no login.
    """
    if player is None:
        if game.referee_id is not None:
            raise conflict(
                "Die Eingabe läuft gerade über das Handy.", "referee_active"
            )
    elif game.referee_id != player.id:
        raise conflict("Du bist nicht Schiedsrichter dieses Spiels.", "not_referee")


def ensure_bull_throw_possible(match: Match, player: Player | None) -> None:
    """player: as in ensure_may_enter."""
    if match.status != MatchStatus.pending:
        raise conflict(
            f"Bull throw can only be recorded when match is 'pending', "
            f"currently '{match.status}'.",
            "invalid_match_status",
        )
    # The bull throw closes betting, and the laptop would skip the walk-on.
    has_walk_on = match.round_type != RoundType.vorrunde
    if player is not None and has_walk_on and not match.betting_closed:
        raise conflict(
            "Startet zuerst die Einlaufmusik am Laptop.", "walk_on_pending"
        )


def ensure_current(known_visits: int | None, total_visits: int) -> None:
    """Reject requests that are repeated or late, e.g. on unreliable Wi-Fi."""
    if known_visits is not None and known_visits != total_visits:
        raise conflict(
            "Der Spielstand hat sich geändert. Bitte prüfe ihn.", "stale_visit"
        )
