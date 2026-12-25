"""Referee role: volunteer on the phone, hand back, take over on the laptop."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.exceptions import not_found
from app.models.match import Match, MatchStatus
from app.models.player import Player
from app.models.rumble import Rumble
from app.repositories.match_repo import get_match_by_id, list_matches_by_referee
from app.repositories.rumble_repo import load_tournament_rumble
from app.repositories.tournament_player_repo import list_tournament_players
from app.repositories.tournament_repo import get_active_tournament
from app.repositories.visit_repo import list_visits_by_match
from app.routers.mobile import get_current_player
from app.routers.rumble import get_rumble_or_404
from app.schemas.referee import PendingBullThrow, PendingDartsRequest
from app.services.betting import side_of
from app.services.referee import (
    can_have_referee,
    claim_error,
    ensure_bull_throw_possible,
    ensure_current,
    ensure_may_enter,
    hold_match_lock,
    pending_bull_throws,
)
from app.websocket import manager

router = APIRouter(tags=["referee"])


async def _get_match(db: AsyncSession, match_id: int) -> Match:
    match = await get_match_by_id(db, match_id)
    if match is None:
        raise not_found("Match", match_id)
    return match


async def _announce(
    game: Match | Rumble,
    referee: Player | None,
    released_by: Literal["phone", "laptop"] | None = None,
) -> None:
    if isinstance(game, Rumble):
        game_id, broadcast = {"rumble_id": game.id}, manager.broadcast_rumble
    else:
        game_id, broadcast = {"match_id": game.id}, manager.broadcast_match
        pending_bull_throws.pop(game.id, None)
    await broadcast(
        game.id,
        {
            "type": "referee_update",
            "data": {
                **game_id,
                "referee_id": referee.id if referee else None,
                "referee_name": referee.name if referee else None,
                "released_by": released_by,
            },
        },
    )
    await manager.broadcast_tournament(
        game.tournament_id,
        {
            "type": "referee_update",
            "data": {"tournament_id": game.tournament_id, **game_id},
        },
    )


async def _claim(
    db: AsyncSession,
    player: Player,
    game: Match | Rumble,
    *,
    status: MatchStatus,
    is_own_game: bool,
) -> None:
    """Give the role to the player, or raise the reason why they cannot have it."""
    matches = await list_matches_by_referee(db, game.tournament_id, player.id)
    previous: list[tuple[Match | Rumble, MatchStatus]] = [
        (match, match.status) for match in matches
    ]
    rumble = await load_tournament_rumble(db, game.tournament_id)
    if rumble is not None and rumble.rumble.referee_id == player.id:
        previous.append((rumble.rumble, rumble.status))
    previous = [(other, status) for other, status in previous if other is not game]

    holder = (
        await db.get(Player, game.referee_id) if game.referee_id is not None else None
    )
    participants = await list_tournament_players(db, game.tournament_id)
    error = claim_error(
        player,
        is_finished=status == MatchStatus.finished,
        is_opened=can_have_referee(game, status),
        is_own_game=is_own_game,
        referee_id=game.referee_id,
        participant_ids={entry.player_id for entry in participants},
        referee_name=holder.name if holder else None,
        has_other_game=any(status != MatchStatus.finished for _, status in previous),
    )
    if error is not None:
        raise error

    for other, _ in previous:
        other.referee_id = None
    game.referee_id = player.id
    await db.commit()
    for other, _ in previous:
        await _announce(other, None, "phone")
    await _announce(game, player)


async def _is_in_active_tournament(db: AsyncSession, game: Match | Rumble) -> bool:
    tournament = await get_active_tournament(db)
    return tournament is not None and game.tournament_id == tournament.id


async def _hand_back(db: AsyncSession, player: Player, game: Match | Rumble) -> None:
    ensure_may_enter(game, player)
    game.referee_id = None
    await db.commit()
    await _announce(game, None, "phone")


async def _take_over(db: AsyncSession, game: Match | Rumble) -> None:
    """The laptop ends the role, e.g. because the phone ran out of battery."""
    if game.referee_id is None:
        return
    game.referee_id = None
    await db.commit()
    await _announce(game, None, "laptop")


# ---------------------------------------------------------------------------
# Matches
# ---------------------------------------------------------------------------


@router.put(
    "/mobile/matches/{match_id}/referee",
    status_code=204,
    dependencies=[Depends(hold_match_lock)],
)
async def claim_referee(
    match_id: int,
    player: Player = Depends(get_current_player),
    db: AsyncSession = Depends(get_db),
) -> None:
    """Volunteer as referee; the first one gets the role."""
    match = await _get_match(db, match_id)
    if not await _is_in_active_tournament(db, match):
        raise not_found("Match", match_id)
    await _claim(
        db,
        player,
        match,
        status=match.status,
        is_own_game=side_of(match, player.id) is not None,
    )


@router.delete(
    "/mobile/matches/{match_id}/referee",
    status_code=204,
    dependencies=[Depends(hold_match_lock)],
)
async def hand_back_referee(
    match_id: int,
    player: Player = Depends(get_current_player),
    db: AsyncSession = Depends(get_db),
) -> None:
    await _hand_back(db, player, await _get_match(db, match_id))


@router.delete(
    "/matches/{match_id}/referee",
    status_code=204,
    dependencies=[Depends(hold_match_lock)],
)
async def take_over_on_laptop(
    match_id: int, db: AsyncSession = Depends(get_db)
) -> None:
    await _take_over(db, await _get_match(db, match_id))


@router.post(
    "/mobile/matches/{match_id}/darts",
    status_code=204,
    dependencies=[Depends(hold_match_lock)],
)
async def show_pending_darts(
    match_id: int,
    body: PendingDartsRequest,
    player: Player = Depends(get_current_player),
    db: AsyncSession = Depends(get_db),
) -> None:
    """Show the darts entered so far on the laptop; nothing is stored."""
    match = await _get_match(db, match_id)
    ensure_may_enter(match, player)
    ensure_current(body.known_visits, len(await list_visits_by_match(db, match_id)))
    await manager.broadcast_match(
        match_id,
        {
            "type": "darts_pending",
            "data": {
                "match_id": match_id,
                "darts": [dart.model_dump() for dart in body.darts],
            },
        },
    )


@router.post(
    "/mobile/matches/{match_id}/bull-throw",
    status_code=204,
    dependencies=[Depends(hold_match_lock)],
)
async def show_pending_bull_throw(
    match_id: int,
    body: PendingBullThrow,
    player: Player = Depends(get_current_player),
    db: AsyncSession = Depends(get_db),
) -> None:
    """Show the current selection on the laptop; nothing is decided yet."""
    match = await _get_match(db, match_id)
    ensure_may_enter(match, player)
    ensure_bull_throw_possible(match, player)

    previous = pending_bull_throws.get(match_id)
    is_first = previous is None or previous.best_player_id is None
    pending_bull_throws[match_id] = body
    await manager.broadcast_match(
        match_id,
        {
            "type": "bull_throw_pending",
            "data": {"match_id": match_id, **body.model_dump()},
        },
    )
    if is_first and body.best_player_id is not None:
        # The laptop may still show an overview page.
        await manager.broadcast_tournament(
            match.tournament_id,
            {
                "type": "match_opened",
                "data": {"tournament_id": match.tournament_id, "match_id": match_id},
            },
        )


# ---------------------------------------------------------------------------
# Rumble
# ---------------------------------------------------------------------------


@router.put(
    "/mobile/rumbles/{rumble_id}/referee",
    status_code=204,
    dependencies=[Depends(hold_match_lock)],
)
async def claim_rumble_referee(
    rumble_id: int,
    player: Player = Depends(get_current_player),
    db: AsyncSession = Depends(get_db),
) -> None:
    game = await get_rumble_or_404(db, rumble_id)
    if not await _is_in_active_tournament(db, game.rumble):
        raise not_found("Rumble", rumble_id)
    await _claim(
        db,
        player,
        game.rumble,
        status=game.status,
        is_own_game=player.id in game.player_ids,
    )


@router.delete(
    "/mobile/rumbles/{rumble_id}/referee",
    status_code=204,
    dependencies=[Depends(hold_match_lock)],
)
async def hand_back_rumble_referee(
    rumble_id: int,
    player: Player = Depends(get_current_player),
    db: AsyncSession = Depends(get_db),
) -> None:
    await _hand_back(db, player, (await get_rumble_or_404(db, rumble_id)).rumble)


@router.delete(
    "/rumbles/{rumble_id}/referee",
    status_code=204,
    dependencies=[Depends(hold_match_lock)],
)
async def take_over_rumble_on_laptop(
    rumble_id: int, db: AsyncSession = Depends(get_db)
) -> None:
    await _take_over(db, (await get_rumble_or_404(db, rumble_id)).rumble)


@router.post(
    "/mobile/rumbles/{rumble_id}/darts",
    status_code=204,
    dependencies=[Depends(hold_match_lock)],
)
async def show_pending_rumble_darts(
    rumble_id: int,
    body: PendingDartsRequest,
    player: Player = Depends(get_current_player),
    db: AsyncSession = Depends(get_db),
) -> None:
    game = await get_rumble_or_404(db, rumble_id)
    ensure_may_enter(game.rumble, player)
    ensure_current(body.known_visits, len(game.visits))
    await manager.broadcast_rumble(
        rumble_id,
        {
            "type": "darts_pending",
            "data": {
                "rumble_id": rumble_id,
                "darts": [dart.model_dump() for dart in body.darts],
            },
        },
    )
