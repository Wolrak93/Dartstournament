"""Endpoints of the Rumble. The referee role is in referee.py."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.exceptions import bad_request, conflict, not_found
from app.models.match import MatchStatus
from app.models.player import Player
from app.models.rumble import Rumble
from app.repositories.rumble_repo import (
    RumbleGame,
    add_rumble_visit,
    load_rumble,
    load_tournament_rumble,
)
from app.repositories.special_event_repo import count_event_by_type_in_tournament
from app.repositories.tournament_repo import get_tournament_by_id
from app.routers.entry import parse_darts, suggest_checkout
from app.routers.mobile import get_optional_player
from app.schemas.match import SpecialEventItem, VisitRequest
from app.schemas.rumble import (
    RumblePlayerRead,
    RumbleStateResponse,
    RumbleVisitResponse,
)
from app.services.referee import ensure_current, ensure_may_enter, hold_match_lock
from app.services.tournament_status import sync_tournament_status
from app.websocket import manager

router = APIRouter(tags=["rumble"])


async def get_rumble_or_404(db: AsyncSession, rumble_id: int) -> RumbleGame:
    game = await load_rumble(db, rumble_id)
    if game is None:
        raise not_found("Rumble", rumble_id)
    return game


async def _build_state(db: AsyncSession, game: RumbleGame) -> RumbleStateResponse:
    rumble, state = game.rumble, game.state
    ids = [*game.player_ids, rumble.referee_id]
    result = await db.execute(select(Player.id, Player.name).where(Player.id.in_(ids)))
    names = {player_id: name for player_id, name in result.all()}

    suggestion, plan = None, None
    current = next(
        (p for p in state.players if p.player_id == state.current_player_id), None
    )
    if current is not None and current.remaining is not None:
        suggestion, plan = await suggest_checkout(
            db, current.player_id, current.remaining, single_out=False
        )

    return RumbleStateResponse(
        rumble_id=rumble.id,
        tournament_id=rumble.tournament_id,
        status=game.status,
        hurdle=state.hurdle,
        current_player_id=state.current_player_id,
        winner_id=state.winner_id,
        players=[
            RumblePlayerRead(
                player_id=p.player_id,
                name=names.get(p.player_id, "?"),
                target=p.target,
                remaining=p.remaining,
                visits_left=p.visits_left,
                is_safe=p.is_safe,
                out_position=p.out_position,
            )
            for p in state.players
        ],
        total_visits=len(game.visits),
        checkout_suggestion=suggestion,
        checkout_plan=plan,
        referee_id=rumble.referee_id,
        referee_name=names.get(rumble.referee_id),
    )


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
    return await _build_state(db, game) if game is not None else None


@router.get("/rumbles/{rumble_id}/state", response_model=RumbleStateResponse)
async def get_rumble_state(
    rumble_id: int, db: AsyncSession = Depends(get_db)
) -> RumbleStateResponse:
    return await _build_state(db, await get_rumble_or_404(db, rumble_id))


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

    game.rumble.is_started = True
    await db.commit()

    await manager.broadcast_rumble(
        rumble_id, {"type": "rumble_state", "data": {"rumble_id": rumble_id}}
    )
    await _announce_overview(game.rumble)
    if player is not None:
        # The laptop may still show an overview page.
        await _announce_overview(game.rumble, "rumble_opened")
    return await _build_state(db, game)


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

    await db.delete(game.visits[-1])
    await db.flush()
    if game.status == MatchStatus.finished:
        await sync_tournament_status(db, game.rumble.tournament_id)
    await db.commit()

    await manager.broadcast_rumble(
        rumble_id, {"type": "visit_undone", "data": {"rumble_id": rumble_id}}
    )
    await _announce_overview(game.rumble)
