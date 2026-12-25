from __future__ import annotations

from pydantic import BaseModel, Field


class PendingDart(BaseModel):
    label: str = Field(..., max_length=3)  # as shown on the button, e.g. "T20"
    value: int = Field(..., ge=0, le=60)


class PendingDartsRequest(BaseModel):
    """Darts entered on the phone, but not confirmed yet."""

    known_visits: int = Field(..., ge=0)
    darts: list[PendingDart] = Field(..., max_length=3)


class PendingBullThrow(BaseModel):
    """Bull throw selected on the phone, but not confirmed yet.

    best_opponent_id: doubles only.
    """

    best_player_id: int | None = None
    best_opponent_id: int | None = None
