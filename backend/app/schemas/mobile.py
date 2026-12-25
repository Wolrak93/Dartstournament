from __future__ import annotations

from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints

from app.schemas.rumble import RumbleStateResponse

# --- Auth ---

class MobileLoginRequest(BaseModel):
    player_id: int
    pin: str = Field(..., min_length=4, max_length=4, pattern=r"^\d{4}$")


class MobileRegisterRequest(BaseModel):
    name: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=30)
    ]
    pin: str = Field(..., pattern=r"^[0-9]{4}$")


class MobileLoginResponse(BaseModel):
    token: str
    player_id: int
    name: str


# --- Matches ---

class MobileLiveMatch(BaseModel):
    match_id: int
    round_type: str
    player1_id: int
    player1_name: str
    player2_id: int
    player2_name: str
    # Doubles partners: player1 + player3 play against player2 + player4
    player3_id: int | None = None
    player3_name: str | None = None
    player4_id: int | None = None
    player4_name: str | None = None
    referee_id: int | None
    referee_name: str | None
    can_referee: bool  # whether the requesting person could take the role now


class MobileUpcomingMatch(BaseModel):
    match_id: int
    round_type: str
    player1_name: str
    player2_name: str
    player3_name: str | None = None
    player4_name: str | None = None
    referee_id: int | None
    referee_name: str | None
    can_referee: bool  # whether the requesting person could take the role now


class MobileCompletedMatch(BaseModel):
    match_id: int
    round_type: str
    player1_name: str
    player2_name: str
    player3_name: str | None = None
    player4_name: str | None = None
    winner_name: str  # "A & B" in doubles


class MobileRumble(BaseModel):
    state: RumbleStateResponse
    can_referee: bool  # whether the requesting person could take the role now


class MobileMatchesResponse(BaseModel):
    tournament_id: int | None
    has_lightning: bool = True
    live: list[MobileLiveMatch]
    upcoming: list[MobileUpcomingMatch]
    completed: list[MobileCompletedMatch]
    rumble: MobileRumble | None = None  # in any status


# --- Standings ---

class MobileStandingEntry(BaseModel):
    rank: int
    player_id: int
    name: str
    wins: int
    losses: int
    avg_score: float
    reg_points: float
    total_points: float  # reg_points + average / 100; decides the ranking
    bonus_points: int
    ko_qualified: bool


class MobileStandingsResponse(BaseModel):
    tournament_id: int | None
    phase: str
    entries: list[MobileStandingEntry]


# --- Bracket ---

class MobileBracketMatch(BaseModel):
    match_id: int | None
    player1_name: str | None
    player2_name: str | None
    winner_name: str | None
    is_completed: bool
    # Leg score, only for matches over several legs (the final)
    legs_p1: int | None = None
    legs_p2: int | None = None


class MobileBracketRound(BaseModel):
    label: str
    matches: list[MobileBracketMatch]


class MobileNebenrundeMatch(BaseModel):
    match_id: int
    round_number: int
    player1_name: str
    player2_name: str
    winner_name: str | None
    is_completed: bool


class MobileBracketResponse(BaseModel):
    tournament_id: int | None
    has_lightning: bool = True
    ko_rounds: list[MobileBracketRound]
    nebenrunde: list[MobileNebenrundeMatch]
    rumble: RumbleStateResponse | None = None


# --- Stats ---

class MobilePlayerStats(BaseModel):
    player_id: int
    name: str
    avg_score: float
    wins: int
    losses: int
    bonus_points: int
    event_counts: dict[str, int]


class MobileStatsResponse(BaseModel):
    tournament_id: int | None
    players: list[MobilePlayerStats]
    totals: dict[str, int]


# --- Profile ---

class MobileProfileResponse(BaseModel):
    tournament_id: int | None
    player_id: int
    name: str
    is_spectator: bool
    photo_url: str | None
    nickname: str | None
    fun_fact: str | None
    # Vorrunde standings; rank is None for players who do not take part
    rank: int | None
    total_points: float
    bonus_points: int
    # How far the player has come, e.g. "Im Halbfinale"; None in the Vorrunde
    ko_standing: str | None
    is_rumble_winner: bool = False
    # Whole tournament
    wins: int
    losses: int
    avg_score: float
    count_180: int
