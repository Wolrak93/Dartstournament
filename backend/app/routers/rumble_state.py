"""State of the Rumble as sent by its own endpoints and by the phone overviews."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.player import Player
from app.repositories.rumble_repo import RumbleGame
from app.routers.entry import CheckoutAdvice, suggest_checkout
from app.schemas.rumble import RumblePlayerRead, RumbleStateResponse
from app.services.rumble import players_at_risk


async def build_rumble_state(
    db: AsyncSession, game: RumbleGame
) -> RumbleStateResponse:
    rumble, state = game.rumble, game.state
    ids = [*game.player_ids, rumble.referee_id]
    result = await db.execute(select(Player.id, Player.name).where(Player.id.in_(ids)))
    names = {player_id: name for player_id, name in result.all()}

    checkout = CheckoutAdvice()
    current = next(
        (p for p in state.players if p.player_id == state.current_player_id), None
    )
    if current is not None and current.remaining is not None:
        checkout = await suggest_checkout(
            db,
            current.player_id,
            current.remaining,
            single_out=False,
            is_last_visit=current.visits_left == 1,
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
                last_checkout=p.last_checkout,
                out_position=p.out_position,
            )
            for p in state.players
        ],
        at_risk_ids=players_at_risk(state),
        total_visits=len(game.visits),
        checkout_suggestion=checkout.suggestion,
        checkout_plan=checkout.plan,
        finish_plan=checkout.finish_plan,
        referee_id=rumble.referee_id,
        referee_name=names.get(rumble.referee_id),
    )
