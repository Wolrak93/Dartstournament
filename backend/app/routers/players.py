"""Player endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.exceptions import AppError, conflict, not_found
from app.models.player import Player
from app.repositories.player_repo import (
    create_player,
    get_player_by_id,
    is_name_taken,
    list_all_players,
)
from app.routers.admin import require_admin
from app.schemas.player import PlayerCreate, PlayerRead, PlayerUpdate
from app.services import media
from app.services.referee import HEAD_REFEREE_NAME

router = APIRouter(prefix="/players", tags=["players"])

_ADMIN_ONLY = [Depends(require_admin)]
_MB = 1024 * 1024
MAX_PHOTO_BYTES = 10 * _MB
MAX_MUSIC_BYTES = 30 * _MB


async def _get_player_or_404(db: AsyncSession, player_id: int) -> Player:
    player = await get_player_by_id(db, player_id)
    if player is None:
        raise not_found("Player", player_id)
    return player


async def _check_name(
    db: AsyncSession, name: str, except_id: int | None = None
) -> None:
    if await is_name_taken(db, name, except_id):
        raise conflict("Dieser Name ist schon vergeben.", "name_taken")


async def _read_body(request: Request, limit: int) -> bytes:
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > limit:
            raise AppError(
                413,
                f"Die Datei ist zu groß (höchstens {limit // _MB} MB).",
                "file_too_large",
            )
    return bytes(data)


@router.get("", response_model=list[PlayerRead])
async def list_players(db: AsyncSession = Depends(get_db)) -> list[PlayerRead]:
    players = await list_all_players(db)
    return [PlayerRead.model_validate(p) for p in players]


@router.post(
    "", response_model=PlayerRead, status_code=201, dependencies=_ADMIN_ONLY
)
async def create_new_player(
    body: PlayerCreate,
    db: AsyncSession = Depends(get_db),
) -> PlayerRead:
    await _check_name(db, body.name)
    player = await create_player(db, **body.model_dump())
    await db.commit()
    return PlayerRead.model_validate(player)


@router.get("/{player_id}", response_model=PlayerRead)
async def get_player(
    player_id: int,
    db: AsyncSession = Depends(get_db),
) -> PlayerRead:
    return PlayerRead.model_validate(await _get_player_or_404(db, player_id))


@router.patch("/{player_id}", response_model=PlayerRead, dependencies=_ADMIN_ONLY)
async def update_player(
    player_id: int,
    body: PlayerUpdate,
    db: AsyncSession = Depends(get_db),
) -> PlayerRead:
    """A new number of titles only affects matches that are created afterwards."""
    player = await _get_player_or_404(db, player_id)
    changes = body.model_dump(exclude_unset=True)
    new_name = changes.get("name", player.name)
    if new_name != player.name:
        if player.name == HEAD_REFEREE_NAME and not player.is_spectator:
            raise conflict(
                f"{HEAD_REFEREE_NAME} kann nicht umbenannt werden: Das Recht, jedes "
                "Spiel als Schiedsrichter zu übernehmen, hängt an diesem Namen.",
                "head_referee_name",
            )
        await _check_name(db, new_name, except_id=player_id)
    for field, value in changes.items():
        setattr(player, field, value)
    await db.commit()
    return PlayerRead.model_validate(player)


@router.put("/{player_id}/photo", response_model=PlayerRead, dependencies=_ADMIN_ONLY)
async def upload_photo(
    player_id: int, request: Request, db: AsyncSession = Depends(get_db)
) -> PlayerRead:
    """The body is the file itself."""
    player = await _get_player_or_404(db, player_id)
    data = await _read_body(request, MAX_PHOTO_BYTES)
    suffix = media.photo_suffix(data)
    if suffix is None:
        raise AppError(
            415,
            "Dieses Bildformat geht nicht. Bitte JPEG, PNG oder WebP verwenden.",
            "unsupported_photo",
        )
    player.photo_path = media.save_file(media.PICS_DIR, player_id, suffix, data)
    await db.commit()
    return PlayerRead.model_validate(player)


@router.put("/{player_id}/music", response_model=PlayerRead, dependencies=_ADMIN_ONLY)
async def upload_music(
    player_id: int, request: Request, db: AsyncSession = Depends(get_db)
) -> PlayerRead:
    """The body is the file itself."""
    player = await _get_player_or_404(db, player_id)
    data = await _read_body(request, MAX_MUSIC_BYTES)
    suffix = media.music_suffix(data)
    if suffix is None:
        raise AppError(
            415,
            "Dieses Musikformat geht nicht. Bitte MP3, M4A oder WAV verwenden.",
            "unsupported_music",
        )
    player.music_path = media.save_file(media.MUSIC_DIR, player_id, suffix, data)
    await db.commit()
    return PlayerRead.model_validate(player)
