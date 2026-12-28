from __future__ import annotations

from typing import Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.match import CheckoutSuggestionResponse
from app.services.match import DartBand


class QuickmatchSituation(BaseModel):
    """Start of a visit."""

    remaining: int = Field(..., ge=1, le=1001)
    single_out: bool

    @model_validator(mode="after")
    def _check_remaining(self) -> Self:
        if self.remaining == 1 and not self.single_out:
            raise ValueError("1 point cannot be left in Double-Out")
        return self


class QuickmatchSuggestionRequest(QuickmatchSituation):
    player_id: int | None = None  # None for a guest


class QuickmatchSuggestionResponse(BaseModel):
    """The checkout fields of MatchStateResponse."""

    checkout_suggestion: CheckoutSuggestionResponse | None
    checkout_plan: dict[int, dict[int, str]] | None
    finish_plan: dict[int, dict[int, str]]


class ComputerVisitRequest(QuickmatchSituation):
    average: int = Field(..., ge=10, le=100)


class ThrownDartResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    value: int
    band: DartBand


class ComputerVisitResponse(BaseModel):
    darts: list[ThrownDartResponse]
