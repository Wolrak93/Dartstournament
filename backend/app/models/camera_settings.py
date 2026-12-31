from sqlalchemy import JSON, Boolean, Integer
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class CameraSettings(Base):
    """The cameras at the dartboard. There is at most one row."""

    __tablename__ = "camera_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # One entry per camera, in the same order. All three are empty: not calibrated.
    kinds: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    exposures: Mapped[list[float]] = mapped_column(JSON, nullable=False, default=list)
    calibrations: Mapped[list[dict]] = mapped_column(  # {size, params}
        JSON, nullable=False, default=list
    )
