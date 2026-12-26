"""Repository for the Rumble."""

from __future__ import annotations

import random
from collections import Counter, defaultdict
from dataclasses import asdict, dataclass

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.match import MatchStatus
from app.models.rumble import Rumble, RumbleBet, RumbleParticipant, RumbleVisit
from app.services.match import Dart, DartBand
from app.services.rumble import RumbleState, play_rumble


@dataclass
class RumbleGame:
    """Everything needed to work with a Rumble."""

    rumble: Rumble
    visits: list[RumbleVisit]
    state: RumbleState  # calculated from the order and the visits

    @property
    def status(self) -> MatchStatus:
        if not self.rumble.is_started:
            return MatchStatus.pending
        if self.state.winner_id is None:
            return MatchStatus.in_progress
        return MatchStatus.finished

    @property
    def player_ids(self) -> list[int]:
        """All participants in the order of play."""
        return [player.player_id for player in self.state.players]

    def play(self, darts: list[Dart]) -> RumbleState:
        """The state after one more visit; nothing is stored."""
        visits = [stored_darts(visit) for visit in self.visits]
        return play_rumble(self.player_ids, [*visits, darts])

    def event_counts(self) -> dict[int, Counter[str]]:
        """Player ID → event type → number of special events."""
        counts: dict[int, Counter[str]] = defaultdict(Counter)
        for outcome in self.state.outcomes:
            for event in outcome.events:
                counts[outcome.player_id][event.event_type.value] += event.count
        return counts


def stored_darts(visit: RumbleVisit) -> list[Dart]:
    return [Dart(**{**dart, "band": DartBand(dart["band"])}) for dart in visit.darts]


async def create_rumble(
    db: AsyncSession, tournament_id: int, player_ids: list[int]
) -> Rumble:
    """Create the Rumble and draw the order of play."""
    order = list(player_ids)
    random.shuffle(order)
    return await _add_rumble(db, Rumble(tournament_id=tournament_id), order)


async def _add_rumble(db: AsyncSession, rumble: Rumble, order: list[int]) -> Rumble:
    db.add(rumble)
    await db.flush()
    for position, player_id in enumerate(order):
        db.add(
            RumbleParticipant(
                rumble_id=rumble.id, player_id=player_id, position=position
            )
        )
    await db.flush()
    return rumble


async def _load(db: AsyncSession, rumble: Rumble) -> RumbleGame:
    order = await db.scalars(
        select(RumbleParticipant.player_id)
        .where(RumbleParticipant.rumble_id == rumble.id)
        .order_by(RumbleParticipant.position)
    )
    result = await db.scalars(
        select(RumbleVisit)
        .where(RumbleVisit.rumble_id == rumble.id)
        .order_by(RumbleVisit.id)
    )
    visits = list(result)
    state = play_rumble(list(order), [stored_darts(visit) for visit in visits])
    return RumbleGame(rumble=rumble, visits=visits, state=state)


async def load_rumble(db: AsyncSession, rumble_id: int) -> RumbleGame | None:
    rumble = await db.get(Rumble, rumble_id)
    return await _load(db, rumble) if rumble is not None else None


async def load_tournament_rumble(
    db: AsyncSession, tournament_id: int
) -> RumbleGame | None:
    rumble = await db.scalar(
        select(Rumble).where(Rumble.tournament_id == tournament_id)
    )
    return await _load(db, rumble) if rumble is not None else None


async def list_running_rumble_ids(db: AsyncSession, player_id: int) -> list[int]:
    """Rumbles in progress in which this player takes part."""
    rumbles = await db.scalars(
        select(Rumble)
        .join(RumbleParticipant, RumbleParticipant.rumble_id == Rumble.id)
        .where(Rumble.is_started, RumbleParticipant.player_id == player_id)
    )
    return [
        rumble.id
        for rumble in rumbles.all()
        if (await _load(db, rumble)).status == MatchStatus.in_progress
    ]


async def add_rumble_visit(
    db: AsyncSession, rumble_id: int, player_id: int, darts: list[Dart]
) -> RumbleVisit:
    visit = RumbleVisit(
        rumble_id=rumble_id,
        player_id=player_id,
        darts=[{**asdict(dart), "band": dart.band.value} for dart in darts],
    )
    db.add(visit)
    await db.flush()
    return visit


async def clone_rumble(
    db: AsyncSession, tournament_id: int, new_tournament_id: int
) -> None:
    """Copy the Rumble of a tournament, if there is one, without its referee."""
    game = await load_tournament_rumble(db, tournament_id)
    if game is None:
        return
    copy = Rumble(tournament_id=new_tournament_id, is_started=game.rumble.is_started)
    await _add_rumble(db, copy, game.player_ids)
    for visit in game.visits:
        await add_rumble_visit(db, copy.id, visit.player_id, stored_darts(visit))


async def delete_tournament_rumble(db: AsyncSession, tournament_id: int) -> None:
    rumble_ids = select(Rumble.id).where(Rumble.tournament_id == tournament_id)
    for table in (RumbleBet, RumbleVisit, RumbleParticipant):
        await db.execute(
            delete(table)
            .where(table.rumble_id.in_(rumble_ids))
            .execution_options(synchronize_session=False)
        )
    await db.execute(delete(Rumble).where(Rumble.tournament_id == tournament_id))
