from __future__ import annotations

from typing import Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.services.dartboard import FIELDS

MIN_SIGMA = 10
MAX_SIGMA = 60


class ThrowProfileData(BaseModel):
    """Spread of the throws in mm. Used for reading and for saving."""

    model_config = ConfigDict(from_attributes=True)

    sigma: int = Field(..., ge=MIN_SIGMA, le=MAX_SIGMA)
    strong_sigma: int = Field(..., ge=MIN_SIGMA, le=MAX_SIGMA)
    strong_fields: list[str]

    @field_validator("strong_fields")
    @classmethod
    def _check_fields(cls, fields: list[str]) -> list[str]:
        unknown = set(fields) - FIELDS
        if unknown:
            raise ValueError(f"unknown fields: {', '.join(sorted(unknown))}")
        if len(set(fields)) != len(fields):
            raise ValueError("fields must not repeat")
        return fields

    @model_validator(mode="after")
    def _check_spread(self) -> Self:
        if self.strong_sigma > self.sigma:
            raise ValueError("strong_sigma must not be larger than sigma")
        return self
