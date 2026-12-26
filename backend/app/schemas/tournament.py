from datetime import UTC, datetime
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

from app.models.tournament import TournamentMode, TournamentStatus

# SQLite stores UTC without a time zone. Browsers would take that for local time.
UtcDatetime = Annotated[datetime, AfterValidator(lambda t: t.replace(tzinfo=UTC))]


class TournamentCreate(BaseModel):
    player_count: int = Field(..., ge=9, le=13)
    mode: TournamentMode = TournamentMode.swiss


class TournamentUpdate(BaseModel):
    status: TournamentStatus | None = None
    mode: TournamentMode | None = None


class TournamentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str | None
    created_at: UtcDatetime
    player_count: int
    mode: TournamentMode
    status: TournamentStatus
    has_lightning: bool


class TournamentPlayerUpdate(BaseModel):
    reg_points: float | None = None
    bonus_points: int | None = None
    avg_score: float | None = None


class TournamentPlayerRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    tournament_id: int
    player_id: int
    reg_points: float
    bonus_points: int
    avg_score: float
