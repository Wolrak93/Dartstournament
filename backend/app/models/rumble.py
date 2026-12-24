from sqlalchemy import JSON, Boolean, ForeignKey, Integer
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class Rumble(Base):
    """Elimination game of everybody except the finalists.

    Hurdle, modes, eliminations and the winner are not stored, see
    app/services/rumble.py.
    """

    __tablename__ = "rumbles"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    tournament_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("tournaments.id"), nullable=False, unique=True
    )
    is_started: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # Referee on the phone; None: the Rumble is entered on the laptop.
    referee_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("players.id"), nullable=True
    )


class RumbleParticipant(Base):
    __tablename__ = "rumble_participants"

    rumble_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("rumbles.id"), primary_key=True
    )
    player_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("players.id"), primary_key=True
    )
    # Place in the order of play, from 0
    position: Mapped[int] = mapped_column(Integer, nullable=False)


class RumbleVisit(Base):
    __tablename__ = "rumble_visits"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    rumble_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("rumbles.id"), nullable=False
    )
    player_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("players.id"), nullable=False
    )
    # Three times {score, band, number, bounce, robin_hood}
    darts: Mapped[list[dict]] = mapped_column(JSON, nullable=False)
