import enum

from sqlalchemy import Boolean, Enum, ForeignKey, Integer
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


class RoundType(enum.StrEnum):
    vorrunde = "vorrunde"
    ko = "ko"
    lightning = "lightning"


class MatchStatus(enum.StrEnum):
    pending = "pending"
    bull_throw = "bull_throw"
    in_progress = "in_progress"
    finished = "finished"


class Match(Base):
    __tablename__ = "matches"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    tournament_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("tournaments.id"), nullable=False
    )
    round_type: Mapped[RoundType] = mapped_column(Enum(RoundType), nullable=False)
    round_number: Mapped[int] = mapped_column(Integer, nullable=False)

    # Singles: player1_id vs player2_id
    # Doubles: player1_id + player3_id vs player2_id + player4_id
    player1_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("players.id"), nullable=False
    )
    player2_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("players.id"), nullable=False
    )
    player3_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("players.id"), nullable=True
    )
    player4_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("players.id"), nullable=True
    )

    # Handicap-adjusted starting scores (default 301 or 501)
    starting_score_p1: Mapped[int] = mapped_column(Integer, nullable=False)
    starting_score_p2: Mapped[int] = mapped_column(Integer, nullable=False)

    # Legs needed to win the match: 1, or 2 in the final (best of 3).
    legs_to_win: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )

    winner_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("players.id"), nullable=True
    )
    # Set after bull throw: the player who throws first in leg 1.
    # The start alternates from leg to leg.
    starting_player_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("players.id"), nullable=True
    )
    # Doubles only: the opposing player who throws second (best_opponent_id from bull throw).
    second_player_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("players.id"), nullable=True
    )
    status: Mapped[MatchStatus] = mapped_column(
        Enum(MatchStatus), nullable=False, default=MatchStatus.pending
    )
    # Set at the walk-on, while the status is still pending.
    betting_closed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # The main screen has shown the bull throw: from now on, a referee can volunteer.
    is_opened: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # Referee on the phone; None: the match is entered on the laptop.
    referee_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("players.id"), nullable=True
    )

    # Relationships
    tournament: Mapped["Tournament"] = relationship(  # noqa: F821
        back_populates="matches"
    )
    visits: Mapped[list["Visit"]] = relationship(back_populates="match")


class Visit(Base):
    __tablename__ = "visits"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    match_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("matches.id"), nullable=False
    )
    player_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("players.id"), nullable=False
    )
    leg_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    # Counts the visits of this player within the leg.
    visit_number: Mapped[int] = mapped_column(Integer, nullable=False)
    dart1: Mapped[int] = mapped_column(Integer, nullable=False)
    dart2: Mapped[int] = mapped_column(Integer, nullable=False)
    dart3: Mapped[int] = mapped_column(Integer, nullable=False)
    total: Mapped[int] = mapped_column(Integer, nullable=False)
    is_bust: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    # Relationships
    match: Mapped["Match"] = relationship(back_populates="visits")
    special_events: Mapped[list["SpecialEvent"]] = relationship(  # noqa: F821
        back_populates="visit"
    )
