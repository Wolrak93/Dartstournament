"""Own throw profile of a player (phones)."""

from __future__ import annotations

import logging

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.exceptions import AppError, forbidden
from app.models.player import Player
from app.repositories.match_repo import list_running_match_ids
from app.repositories.rumble_repo import list_running_rumble_ids
from app.repositories.throw_profile_repo import (
    delete_throw_profile,
    get_throw_profile,
    save_throw_profile,
)
from app.routers.mobile import get_current_player
from app.schemas.throw_profile import ThrowProfileData
from app.services.checkout_plans import ThrowValues, prepare_profile
from app.websocket import manager

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/mobile/throw-profile", tags=["throw-profile"])


async def _get_participant(player: Player = Depends(get_current_player)) -> Player:
    if player.is_spectator:
        raise forbidden("Zuschauer haben kein Spielstärke-Profil.", "spectator")
    return player


async def _announce_change(db: AsyncSession, player_id: int) -> None:
    """Make the main screen reload the suggestions of a running game."""
    for match_id in await list_running_match_ids(db, player_id):
        await manager.broadcast_match(
            match_id, {"type": "checkout_update", "data": {"match_id": match_id}}
        )
    for rumble_id in await list_running_rumble_ids(db, player_id):
        await manager.broadcast_rumble(
            rumble_id, {"type": "checkout_update", "data": {"rumble_id": rumble_id}}
        )


@router.get("", response_model=ThrowProfileData | None)
async def read_own_profile(
    player: Player = Depends(_get_participant),
    db: AsyncSession = Depends(get_db),
):
    return await get_throw_profile(db, player.id)


@router.put("", status_code=204)
async def save_own_profile(
    body: ThrowProfileData,
    player: Player = Depends(_get_participant),
    db: AsyncSession = Depends(get_db),
) -> None:
    # Solved before saving: a profile that cannot be solved must not be stored.
    try:
        await prepare_profile(
            ThrowValues(body.sigma, body.strong_sigma, frozenset(body.strong_fields))
        )
    except Exception as exc:
        logger.exception("Throw profile of player %d cannot be solved", player.id)
        raise AppError(
            500, "Die Checkouts konnten nicht berechnet werden.", "calculation_failed"
        ) from exc
    await save_throw_profile(
        db, player.id, body.sigma, body.strong_sigma, body.strong_fields
    )
    await db.commit()
    await _announce_change(db, player.id)


@router.delete("", status_code=204)
async def delete_own_profile(
    player: Player = Depends(_get_participant),
    db: AsyncSession = Depends(get_db),
) -> None:
    await delete_throw_profile(db, player.id)
    await db.commit()
    await _announce_change(db, player.id)
