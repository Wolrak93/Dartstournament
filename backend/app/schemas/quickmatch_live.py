"""State, actions and messages of the quickmatch that runs on the main screen."""

from __future__ import annotations

from typing import Annotated, Literal, Self

from pydantic import BaseModel, Field, TypeAdapter, model_validator

from app.schemas.referee import PendingDart
from app.services.match import DartBand

_Id = Annotated[str, Field(min_length=1, max_length=100)]
_Count = Annotated[int, Field(ge=0, le=100_000)]
_SideIndex = Literal[0, 1]


class QuickmatchSide(BaseModel):
    kind: Literal["human", "computer"]
    name: str = Field(..., max_length=200)
    player_id: int | None  # None for a guest and the computer


class QuickmatchState(BaseModel):
    """As published by the main screen. Pairs are in the order of the sides."""

    match: _Id
    rematch_of: _Id | None
    status: Literal["versus", "playing", "leg_done", "finished"]
    total_visits: _Count  # of the whole match
    leg: _Count  # counted through the whole match
    sides: tuple[QuickmatchSide, QuickmatchSide]
    current: _SideIndex
    remaining: tuple[_Count, _Count]
    legs: tuple[_Count, _Count]  # in the current set
    sets: tuple[_Count, _Count]
    legs_to_win: _Count
    sets_to_win: _Count
    single_out: bool  # for the current side
    can_undo: bool
    winner: _SideIndex | None
    computer_darts: list[Annotated[str, Field(max_length=3)]] = Field(..., max_length=3)


class LiveQuickmatch(QuickmatchState):
    is_open: bool  # on the main screen
    controller_id: int | None  # the player whose phone enters the darts
    controller_name: str | None


class LiveQuickmatchResponse(BaseModel):
    quickmatch: LiveQuickmatch | None


class QuickmatchDart(BaseModel):
    value: int = Field(..., ge=0, le=60)
    band: DartBand


class QuickmatchPendingDarts(BaseModel):
    """Darts entered on the phone, but not confirmed yet."""

    match: _Id
    total_visits: _Count
    darts: list[PendingDart] = Field(..., max_length=3)


class QuickmatchAction(BaseModel):
    """match and total_visits: what the phone showed when the button was tapped."""

    match: _Id
    total_visits: _Count
    action: Literal["visit", "undo", "next_leg", "rematch"]
    darts: list[QuickmatchDart] = Field(default=[], max_length=3)

    @model_validator(mode="after")
    def _check_darts(self) -> Self:
        if len(self.darts) != (3 if self.action == "visit" else 0):
            raise ValueError("a visit has three darts, other actions have none")
        return self


# ---- messages of the main screen on /ws/quickmatch/host ----


class StateMessage(BaseModel):
    type: Literal["state"]
    state: QuickmatchState


class AnswerMessage(BaseModel):
    type: Literal["answer"]
    id: int
    done: bool


class TakeOverMessage(BaseModel):
    type: Literal["take_over"]


host_message = TypeAdapter(
    Annotated[
        StateMessage | AnswerMessage | TakeOverMessage, Field(discriminator="type")
    ]
)
