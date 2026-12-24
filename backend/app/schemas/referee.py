from __future__ import annotations

from pydantic import BaseModel, Field


class PendingDart(BaseModel):
    label: str = Field(..., max_length=3)  # as shown on the button, e.g. "T20"
    value: int = Field(..., ge=0, le=60)


class PendingDartsRequest(BaseModel):
    """Darts entered on the phone, but not confirmed yet."""

    known_visits: int = Field(..., ge=0)
    darts: list[PendingDart] = Field(..., max_length=3)
