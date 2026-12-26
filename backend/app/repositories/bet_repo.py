"""Repository for bets."""

from __future__ import annotations

import asyncio

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.bet import Bet
from app.models.match import Match
from app.models.rumble import RumbleBet

# Held while a bet is checked and saved and while betting closes. Without it, two
# quick taps could spend the same money and a bet could slip in after closing.
betting_lock = asyncio.Lock()


async def list_bets_by_tournament(db: AsyncSession, tournament_id: int) -> list[Bet]:
    result = await db.execute(
        select(Bet)
        .join(Match, Bet.match_id == Match.id)
        .where(Match.tournament_id == tournament_id)
        .order_by(Bet.id)
    )
    return list(result.scalars().all())


async def save_bet(
    db: AsyncSession, match_id: int, player_id: int, side: int, amount: int
) -> None:
    """Create the bet or replace the previous one of this person."""
    result = await db.execute(
        select(Bet).where(Bet.match_id == match_id, Bet.player_id == player_id)
    )
    bet = result.scalar_one_or_none()
    if bet is None:
        db.add(Bet(match_id=match_id, player_id=player_id, side=side, amount=amount))
    else:
        bet.side = side
        bet.amount = amount
    await db.flush()


async def delete_bet(db: AsyncSession, match_id: int, player_id: int) -> None:
    await db.execute(
        delete(Bet).where(Bet.match_id == match_id, Bet.player_id == player_id)
    )


# --- Rumble ---


async def list_rumble_bets(db: AsyncSession, rumble_id: int) -> list[RumbleBet]:
    result = await db.scalars(
        select(RumbleBet)
        .where(RumbleBet.rumble_id == rumble_id)
        .order_by(RumbleBet.id)
    )
    return list(result)


async def save_rumble_bet(
    db: AsyncSession, rumble_id: int, player_id: int, pick_id: int, amount: int
) -> None:
    """Create the bet or replace the previous one of this person."""
    bet = await db.scalar(
        select(RumbleBet).where(
            RumbleBet.rumble_id == rumble_id, RumbleBet.player_id == player_id
        )
    )
    if bet is None:
        bet = RumbleBet(rumble_id=rumble_id, player_id=player_id)
        db.add(bet)
    bet.pick_id = pick_id
    bet.amount = amount
    await db.flush()


async def delete_rumble_bet(db: AsyncSession, rumble_id: int, player_id: int) -> None:
    await db.execute(
        delete(RumbleBet).where(
            RumbleBet.rumble_id == rumble_id, RumbleBet.player_id == player_id
        )
    )
