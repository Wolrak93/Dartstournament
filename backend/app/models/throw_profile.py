from sqlalchemy import JSON, ForeignKey, Integer
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class ThrowProfile(Base):
    """Accuracy of a player. Without a row, the standard checkouts are suggested."""

    __tablename__ = "throw_profiles"

    player_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("players.id"), primary_key=True
    )
    # Spread of the throws in mm (standard deviation)
    sigma: Mapped[int] = mapped_column(Integer, nullable=False)
    strong_sigma: Mapped[int] = mapped_column(Integer, nullable=False)
    # Fields with the smaller spread, e.g. ["20", "D16", "Bull"]
    strong_fields: Mapped[list[str]] = mapped_column(JSON, nullable=False)
