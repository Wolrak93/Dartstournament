"""Referee role: volunteer on the phone, hand back, take over on the laptop."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.exceptions import not_found
from app.models.match import Match, MatchStatus
from app.models.player import Player
from app.repositories.match_repo import get_match_by_id, list_matches_by_referee
from app.repositories.tournament_player_repo import list_tournament_players
from app.repositories.visit_repo import list_visits_by_match
from app.routers.mobile import get_active_tournament, get_current_player
from app.schemas.referee import PendingDartsRequest
from app.services.referee import (
    claim_error,
    ensure_current,
    ensure_may_enter,
    hold_match_lock,
)
from app.websocket import manager

router = APIRouter(tags=["referee"])


async def _get_match(db: AsyncSession, match_id: int) -> Match:
    match = await get_match_by_id(db, match_id)
    if match is None:
        raise not_found("Match", match_id)
    return match


async def _announce(
    match: Match,
    referee: Player | None,
    released_by: Literal["phone", "laptop"] | None = None,
) -> None:
    await manager.broadcast_match(
        match.id,
        {
            "type": "referee_update",
            "data": {
                "match_id": match.id,
                "referee_id": referee.id if referee else None,
                "referee_name": referee.name if referee else None,
                "released_by": released_by,
            },
        },
    )
    await manager.broadcast_tournament(
        match.tournament_id,
        {
            "type": "referee_update",
            "data": {"tournament_id": match.tournament_id, "match_id": match.id},
        },
    )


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
    tournament = await get_active_tournament(db)
    if tournament is None or match.tournament_id != tournament.id:
        raise not_found("Match", match_id)

    previous = [
        m
        for m in await list_matches_by_referee(db, tournament.id, player.id)
        if m.id != match_id
    ]
    holder = (
        await db.get(Player, match.referee_id) if match.referee_id is not None else None
    )
    error = claim_error(
        match,
        player,
        {entry.player_id for entry in await list_tournament_players(db, tournament.id)},
        holder.name if holder else None,
        next((m for m in previous if m.status != MatchStatus.finished), None),
    )
    if error is not None:
        raise error

    for old_match in previous:
        old_match.referee_id = None
    match.referee_id = player.id
    await db.commit()
    for old_match in previous:
        await _announce(old_match, None, "phone")
    await _announce(match, player)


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
    match = await _get_match(db, match_id)
    ensure_may_enter(match, player)
    match.referee_id = None
    await db.commit()
    await _announce(match, None, "phone")


@router.delete(
    "/matches/{match_id}/referee",
    status_code=204,
    dependencies=[Depends(hold_match_lock)],
)
async def take_over_on_laptop(
    match_id: int, db: AsyncSession = Depends(get_db)
) -> None:
    """The laptop ends the role, e.g. because the phone ran out of battery."""
    match = await _get_match(db, match_id)
    if match.referee_id is None:
        return
    match.referee_id = None
    await db.commit()
    await _announce(match, None, "laptop")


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
