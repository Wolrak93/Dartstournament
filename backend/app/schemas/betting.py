"""API types of the betting system. Stakes are whole ¥$, payouts have cents."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from app.models.match import RoundType


class BetRequest(BaseModel):
    side: Literal[1, 2]
    amount: int = Field(..., ge=1)


class RumbleBetRequest(BaseModel):
    pick_id: int
    amount: int = Field(..., ge=1)


class BettingStake(BaseModel):
    player_id: int
    name: str
    side: int
    amount: int
    is_system: bool  # free stake of a match player on themselves


class BettingMatch(BaseModel):
    match_id: int
    round_type: RoundType
    round_number: int
    legs_to_win: int
    team1_ids: list[int]
    team2_ids: list[int]
    team1_name: str  # "A & B" in doubles
    team2_name: str
    is_open: bool
    pot: int
    bet_count: int
    # Hidden while betting is open
    odds1: float | None
    odds2: float | None
    stakes: list[BettingStake]
    winner_side: int | None


class RumbleStake(BaseModel):
    player_id: int
    name: str
    pick_id: int
    amount: int
    is_system: bool  # free stake of a participant on themselves


class RumbleParticipantOdds(BaseModel):
    player_id: int
    name: str
    odds: float | None  # hidden while betting is open


class BettingRumble(BaseModel):
    rumble_id: int
    is_open: bool
    pot: int
    bet_count: int
    winner_id: int | None
    participants: list[RumbleParticipantOdds]  # in the order of play
    stakes: list[RumbleStake]  # empty while betting is open


class LeaderboardEntry(BaseModel):
    rank: int
    player_id: int
    name: str
    is_guest: bool  # does not play in this tournament
    total: float


class BettingOverview(BaseModel):
    tournament_id: int | None = None
    tournament_name: str | None = None
    is_finished: bool = False
    matches: list[BettingMatch] = []
    rumble: BettingRumble | None = None
    leaderboard: list[LeaderboardEntry] = []


class MobileBet(BaseModel):
    match_id: int
    side: int
    amount: int
    payout: float | None  # None while the match is undecided, 0 for a lost bet


class MobileWinning(BaseModel):
    """Payout of the system stake for an own win."""

    match_id: int
    payout: float


class MobileRumbleBet(BaseModel):
    pick_id: int
    amount: int
    payout: float | None  # None while undecided, 0 for a lost bet


class MobileBettingResponse(BettingOverview):
    player_id: int
    available: float
    open_stakes: int = 0
    my_bets: list[MobileBet] = []
    my_winnings: list[MobileWinning] = []
    my_rumble_bet: MobileRumbleBet | None = None
    my_rumble_winnings: float | None = None  # payout of the own system stake
