from sqlalchemy import JSON, Boolean, ForeignKey, Integer, UniqueConstraint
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
    # The main screen has shown the Rumble: from now on, a referee can volunteer.
    is_opened: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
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


class RumbleBet(Base):
    """Bet of one person on the winner of the Rumble, see app/services/betting.py."""

    __tablename__ = "rumble_bets"
    __table_args__ = (UniqueConstraint("rumble_id", "player_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    rumble_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("rumbles.id"), nullable=False
    )
    # The person who bets (participant, finalist or spectator)
    player_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("players.id"), nullable=False
    )
    # The participant they bet on
    pick_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("players.id"), nullable=False
    )
    amount: Mapped[int] = mapped_column(Integer, nullable=False)  # whole ¥$
