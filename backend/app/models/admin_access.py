from sqlalchemy import Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class AdminAccess(Base):
    """The admin PIN. There is at most one row; without it, no PIN has been set."""

    __tablename__ = "admin_access"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    pin_hash: Mapped[str] = mapped_column(String(200), nullable=False)
    # Signs the admin tokens. A new PIN comes with a new key.
    token_key: Mapped[str] = mapped_column(String(100), nullable=False)
