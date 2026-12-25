"""Endpoints of the Rumble. The referee role is in referee.py."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.exceptions import bad_request, conflict, not_found
from app.models.match import MatchStatus
from app.models.player import Player
from app.models.rumble import Rumble
from app.repositories.bet_repo import betting_lock
from app.repositories.rumble_repo import (
    RumbleGame,
    add_rumble_visit,
    load_rumble,
    load_tournament_rumble,
)
from app.repositories.special_event_repo import count_event_by_type_in_tournament
from app.repositories.tournament_repo import get_tournament_by_id
from app.routers.entry import parse_darts
from app.routers.mobile import get_optional_player
from app.routers.rumble_state import build_rumble_state
from app.schemas.match import SpecialEventItem, VisitRequest
from app.schemas.rumble import RumbleStateResponse, RumbleVisitResponse
from app.services.referee import ensure_current, ensure_may_enter, hold_match_lock
from app.services.tournament_status import sync_tournament_status
from app.websocket import broadcast_betting_update, manager

router = APIRouter(tags=["rumble"])


async def get_rumble_or_404(db: AsyncSession, rumble_id: int) -> RumbleGame:
    game = await load_rumble(db, rumble_id)
    if game is None:
        raise not_found("Rumble", rumble_id)
    return game


async def _announce_overview(rumble: Rumble, event_type: str = "rumble_update") -> None:
    """Tell the overview pages that the Rumble has changed."""
    await manager.broadcast_tournament(
        rumble.tournament_id,
        {
            "type": event_type,
            "data": {"tournament_id": rumble.tournament_id, "rumble_id": rumble.id},
        },
    )


@router.get(
    "/tournaments/{tournament_id}/rumble", response_model=RumbleStateResponse | None
)
async def get_tournament_rumble(
    tournament_id: int, db: AsyncSession = Depends(get_db)
) -> RumbleStateResponse | None:
    if await get_tournament_by_id(db, tournament_id) is None:
        raise not_found("Tournament", tournament_id)
    game = await load_tournament_rumble(db, tournament_id)
    return await build_rumble_state(db, game) if game is not None else None


@router.get("/rumbles/{rumble_id}/state", response_model=RumbleStateResponse)
async def get_rumble_state(
    rumble_id: int, db: AsyncSession = Depends(get_db)
) -> RumbleStateResponse:
    return await build_rumble_state(db, await get_rumble_or_404(db, rumble_id))


@router.post(
    "/rumbles/{rumble_id}/open",
    status_code=204,
    dependencies=[Depends(hold_match_lock)],
)
async def open_rumble(rumble_id: int, db: AsyncSession = Depends(get_db)) -> None:
    """The main screen shows the Rumble, so a referee can volunteer now."""
    rumble = (await get_rumble_or_404(db, rumble_id)).rumble
    if rumble.is_opened:
        return
    rumble.is_opened = True
    await db.commit()
    await _announce_overview(rumble)


@router.post(
    "/rumbles/{rumble_id}/start",
    response_model=RumbleStateResponse,
    dependencies=[Depends(hold_match_lock)],
)
async def start_rumble(
    rumble_id: int,
    player: Player | None = Depends(get_optional_player),
    db: AsyncSession = Depends(get_db),
) -> RumbleStateResponse:
    game = await get_rumble_or_404(db, rumble_id)
    ensure_may_enter(game.rumble, player)
    if game.status != MatchStatus.pending:
        raise conflict("Der Rumble läuft schon.", "invalid_rumble_status")

    # The start closes betting. The lock is always taken after the match lock.
    async with betting_lock:
        game.rumble.is_started = True
        await db.commit()

    await manager.broadcast_rumble(
        rumble_id, {"type": "rumble_state", "data": {"rumble_id": rumble_id}}
    )
    await _announce_overview(game.rumble)
    await broadcast_betting_update(game.rumble.tournament_id)
    if player is not None:
        # The laptop may still show an overview page.
        await _announce_overview(game.rumble, "rumble_opened")
    return await build_rumble_state(db, game)


@router.post(
    "/rumbles/{rumble_id}/visits",
    response_model=RumbleVisitResponse,
    status_code=201,
    dependencies=[Depends(hold_match_lock)],
)
async def record_rumble_visit(
    rumble_id: int,
    body: VisitRequest,
    player: Player | None = Depends(get_optional_player),
    db: AsyncSession = Depends(get_db),
) -> RumbleVisitResponse:
    game = await get_rumble_or_404(db, rumble_id)
    rumble = game.rumble
    ensure_may_enter(rumble, player)
    ensure_current(body.known_visits, len(game.visits))
    if game.status != MatchStatus.in_progress:
        raise conflict("Der Rumble läuft gerade nicht.", "invalid_rumble_status")
    if body.player_id != game.state.current_player_id:
        raise bad_request("Jemand anderes ist an der Reihe.", "not_current_player")

    try:
        darts = parse_darts(body)
        state = game.play(darts)
    except ValueError as exc:
        raise bad_request("Diese Würfe gibt es nicht.", "invalid_darts") from exc

    await add_rumble_visit(db, rumble_id, body.player_id, darts)
    if state.winner_id is not None:
        await sync_tournament_status(db, rumble.tournament_id)
    await db.commit()

    outcome = state.outcomes[-1]
    response = RumbleVisitResponse(
        player_id=outcome.player_id,
        total=outcome.total,
        is_bust=outcome.is_bust,
        remaining_after=outcome.remaining_after,
        new_target=outcome.new_target,
        has_failed=outcome.has_failed,
        is_checkout=outcome.is_checkout,
        eliminated_ids=list(outcome.eliminated_ids),
        winner_id=state.winner_id,
        special_events=[
            SpecialEventItem(
                event_type=event.event_type.value,
                bonus_value=event.bonus_value,
                count=event.count,
                tournament_count=await count_event_by_type_in_tournament(
                    db, rumble.tournament_id, event.event_type
                ),
            )
            for event in outcome.events
        ],
    )
    await manager.broadcast_rumble(
        rumble_id,
        {
            "type": "rumble_visit",
            "data": {
                "rumble_id": rumble_id,
                "source": "laptop" if player is None else "phone",
                **response.model_dump(),
            },
        },
    )
    if outcome.eliminated_ids:
        await _announce_overview(rumble)
    if state.winner_id is not None:
        await broadcast_betting_update(rumble.tournament_id)
    return response


@router.delete(
    "/rumbles/{rumble_id}/visits/last",
    status_code=204,
    dependencies=[Depends(hold_match_lock)],
)
async def undo_last_rumble_visit(
    rumble_id: int,
    known_visits: int | None = None,
    player: Player | None = Depends(get_optional_player),
    db: AsyncSession = Depends(get_db),
) -> None:
    game = await get_rumble_or_404(db, rumble_id)
    ensure_may_enter(game.rumble, player)
    ensure_current(known_visits, len(game.visits))
    if game.status == MatchStatus.pending:
        raise conflict("Der Rumble läuft gerade nicht.", "invalid_rumble_status")
    if not game.visits:
        raise bad_request("Es gibt keinen Wurf zum Korrigieren.", "no_visits")

    was_finished = game.status == MatchStatus.finished
    await db.delete(game.visits[-1])
    await db.flush()
    if was_finished:
        await sync_tournament_status(db, game.rumble.tournament_id)
    await db.commit()

    await manager.broadcast_rumble(
        rumble_id, {"type": "visit_undone", "data": {"rumble_id": rumble_id}}
    )
    await _announce_overview(game.rumble)
    if was_finished:
        await broadcast_betting_update(game.rumble.tournament_id)
