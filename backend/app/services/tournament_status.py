"""Finishes and reopens a tournament."""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.match import MatchStatus, RoundType
from app.models.tournament import TournamentStatus
from app.repositories.match_repo import list_matches_by_tournament
from app.repositories.tournament_repo import update_tournament_status


async def sync_tournament_status(db: AsyncSession, tournament_id: int) -> None:
    """Finish the tournament once every game of the last KO round is over.

    Also reopens it when one of them is reopened by an undo. Before the last
    round exists, the status stays as it is.
    """
    last_round = [
        m
        for m in await list_matches_by_tournament(db, tournament_id)
        if m.round_type == RoundType.ko and m.round_number == 3
    ]
    if not last_round:
        return
    finished = all(m.status == MatchStatus.finished for m in last_round)
    await update_tournament_status(
        db,
        tournament_id,
        TournamentStatus.finished if finished else TournamentStatus.ko,
    )
