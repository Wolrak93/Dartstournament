"""Finishes and reopens a tournament."""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.match import MatchStatus, RoundType
from app.models.tournament import TournamentStatus
from app.repositories.match_repo import list_matches_by_tournament
from app.repositories.rumble_repo import load_tournament_rumble
from app.repositories.tournament_repo import update_tournament_status


async def sync_tournament_status(db: AsyncSession, tournament_id: int) -> None:
    """Finish the tournament once the last KO round and the Rumble are over.

    Also reopens it when one of their games is reopened by an undo. Before the last
    round exists, the status stays as it is.
    """
    last_round = [
        m
        for m in await list_matches_by_tournament(db, tournament_id)
        if m.round_type == RoundType.ko and m.round_number == 3
    ]
    if not last_round:
        return
    statuses = [m.status for m in last_round]
    # Tournaments with a third-place match have no Rumble.
    rumble = await load_tournament_rumble(db, tournament_id)
    if rumble is not None:
        statuses.append(rumble.status)
    finished = all(status == MatchStatus.finished for status in statuses)
    await update_tournament_status(
        db,
        tournament_id,
        TournamentStatus.finished if finished else TournamentStatus.ko,
    )
