from __future__ import annotations

from pydantic import BaseModel

from app.models.match import MatchStatus
from app.schemas.match import CheckoutSuggestionResponse, SpecialEventItem


class RumblePlayerRead(BaseModel):
    player_id: int
    name: str
    target: int | None  # own number; None in setup mode
    remaining: int | None  # None in setup mode
    visits_left: int
    is_safe: bool
    last_checkout: int  # 0 before the first; decides who is out if all are safe
    out_position: int | None  # 1 = first out; players out together share it


class RumbleStateResponse(BaseModel):
    rumble_id: int
    tournament_id: int
    status: MatchStatus
    hurdle: int
    current_player_id: int | None
    winner_id: int | None
    players: list[RumblePlayerRead]  # in the order of play
    at_risk_ids: list[int]  # out if the current player checks out
    total_visits: int
    single_out_mode: bool = False
    # Only in finish mode; the plans as in MatchStateResponse
    checkout_suggestion: CheckoutSuggestionResponse | None
    checkout_plan: dict[int, dict[int, str]] | None
    finish_plan: dict[int, dict[int, str]]
    referee_id: int | None  # None: the Rumble is entered on the laptop
    referee_name: str | None


class RumbleVisitResponse(BaseModel):
    player_id: int
    total: int
    is_bust: bool
    remaining_after: int | None  # None if the visit was thrown in setup mode
    new_target: int | None  # set if the visit led into finish mode
    has_failed: bool
    is_checkout: bool
    eliminated_ids: list[int]
    winner_id: int | None
    special_events: list[SpecialEventItem]
