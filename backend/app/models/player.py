from sqlalchemy import Boolean, Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


class Player(Base):
    __tablename__ = "players"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False, unique=True)
    photo_path: Mapped[str | None] = mapped_column(String(255), nullable=True)
    music_path: Mapped[str | None] = mapped_column(String(255), nullable=True)
    championship_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Shown during the walk-on, and the first two on the phone
    nickname: Mapped[str | None] = mapped_column(String(50), nullable=True)
    fun_fact: Mapped[str | None] = mapped_column(String(200), nullable=True)
    best_performance: Mapped[str | None] = mapped_column(String(200), nullable=True)
    pin: Mapped[str | None] = mapped_column(String(4), nullable=True)
    # Registered on the phone as a guest; hidden in the player selection.
    is_spectator: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )

    # Relationships
    tournament_entries: Mapped[list["TournamentPlayer"]] = relationship(  # noqa: F821
        back_populates="player"
    )

    @property
    def has_pin(self) -> bool:
        return self.pin is not None
