"""Betting endpoints for phones and the main screen."""

from __future__ import annotations

from dataclasses import dataclass

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.exceptions import bad_request, conflict, forbidden, not_found
from app.models.bet import Bet
from app.models.match import Match
from app.models.player import Player
from app.models.tournament import Tournament, TournamentStatus
from app.repositories.bet_repo import (
    betting_lock,
    delete_bet,
    list_bets_by_tournament,
    save_bet,
)
from app.repositories.match_repo import get_match_by_id, list_matches_by_tournament
from app.repositories.player_repo import list_all_players
from app.repositories.tournament_player_repo import list_tournament_players
from app.repositories.tournament_repo import get_tournament_by_id
from app.routers.mobile import get_active_tournament, get_current_player
from app.schemas.betting import (
    BetRequest,
    BettingMatch,
    BettingOverview,
    BettingStake,
    LeaderboardEntry,
    MobileBet,
    MobileBettingResponse,
    MobileWinning,
)
from app.services.betting import (
    START_BALANCE_CENTS,
    Account,
    compute_accounts,
    compute_odds,
    compute_payouts,
    is_betting_open,
    rank_accounts,
    side_of,
    side_totals,
    system_stake,
    team_ids,
    winning_side,
)
from app.websocket import broadcast_betting_update, manager

router = APIRouter(tags=["betting"])


# ---------------------------------------------------------------------------
# Overview
# ---------------------------------------------------------------------------


@dataclass
class _BettingData:
    """Everything the responses are derived from."""

    tournament: Tournament
    matches: list[Match]
    bets: list[Bet]
    names: dict[int, str]
    participant_ids: set[int]
    accounts: dict[int, Account]

    def bets_on(self, match: Match) -> list[Bet]:
        return [bet for bet in self.bets if bet.match_id == match.id]


async def _load_betting_data(db: AsyncSession, tournament: Tournament) -> _BettingData:
    matches = await list_matches_by_tournament(db, tournament.id)
    bets = await list_bets_by_tournament(db, tournament.id)
    participants = await list_tournament_players(db, tournament.id)
    participant_ids = {entry.player_id for entry in participants}
    return _BettingData(
        tournament=tournament,
        matches=matches,
        bets=bets,
        names={player.id: player.name for player in await list_all_players(db)},
        participant_ids=participant_ids,
        accounts=compute_accounts(participant_ids, matches, bets),
    )


def _match_view(data: _BettingData, match: Match) -> BettingMatch:
    bets = data.bets_on(match)
    is_open = is_betting_open(match)
    odds: dict[int, float] = {}
    stakes: list[BettingStake] = []
    # The split of the pot stays secret until betting is closed.
    if not is_open:
        odds = compute_odds(match, bets)
        entries = [(b.player_id, b.side, b.amount, False) for b in bets]
        entries += [
            (pid, side, system_stake(match), True)
            for side in (1, 2)
            for pid in team_ids(match, side)
        ]
        stakes = [
            BettingStake(
                player_id=pid,
                name=data.names[pid],
                side=side,
                amount=amount,
                is_system=is_system,
            )
            for pid, side, amount, is_system in entries
        ]
    return BettingMatch(
        match_id=match.id,
        round_type=match.round_type,
        round_number=match.round_number,
        legs_to_win=match.legs_to_win,
        team1_ids=team_ids(match, 1),
        team2_ids=team_ids(match, 2),
        team1_name=" & ".join(data.names[pid] for pid in team_ids(match, 1)),
        team2_name=" & ".join(data.names[pid] for pid in team_ids(match, 2)),
        is_open=is_open,
        pot=sum(side_totals(match, bets).values()),
        bet_count=len(bets),
        odds1=odds.get(1),
        odds2=odds.get(2),
        stakes=stakes,
        winner_side=winning_side(match),
    )


def _overview(data: _BettingData) -> BettingOverview:
    return BettingOverview(
        tournament_id=data.tournament.id,
        tournament_name=data.tournament.name,
        is_finished=data.tournament.status == TournamentStatus.finished,
        matches=[_match_view(data, match) for match in data.matches],
        leaderboard=[
            LeaderboardEntry(
                rank=rank,
                player_id=pid,
                name=data.names[pid],
                is_guest=pid not in data.participant_ids,
                total=data.accounts[pid].total_cents / 100,
            )
            for rank, pid in rank_accounts(data.accounts)
        ],
    )


@router.get("/tournaments/{tournament_id}/betting", response_model=BettingOverview)
async def get_betting(
    tournament_id: int, db: AsyncSession = Depends(get_db)
) -> BettingOverview:
    """Pots, odds and leaderboard for the main screen."""
    tournament = await get_tournament_by_id(db, tournament_id)
    if tournament is None:
        raise not_found("Tournament", tournament_id)
    return _overview(await _load_betting_data(db, tournament))


@router.get("/mobile/betting", response_model=MobileBettingResponse)
async def get_mobile_betting(
    player: Player = Depends(get_current_player), db: AsyncSession = Depends(get_db)
) -> MobileBettingResponse:
    tournament = await get_active_tournament(db)
    if tournament is None:
        return MobileBettingResponse(
            player_id=player.id, available=START_BALANCE_CENTS / 100
        )

    data = await _load_betting_data(db, tournament)
    account = data.accounts.get(player.id, Account())
    my_bets: list[MobileBet] = []
    my_winnings: list[MobileWinning] = []
    for match in data.matches:
        payouts = compute_payouts(match, data.bets_on(match))
        payout = payouts.get(player.id, 0) / 100 if payouts else None
        if side_of(match, player.id) is not None:
            if payout:
                my_winnings.append(MobileWinning(match_id=match.id, payout=payout))
            continue
        for bet in data.bets_on(match):
            if bet.player_id == player.id:
                my_bets.append(
                    MobileBet(
                        match_id=match.id,
                        side=bet.side,
                        amount=bet.amount,
                        payout=payout,
                    )
                )
    return MobileBettingResponse(
        **_overview(data).model_dump(),
        player_id=player.id,
        available=account.available_cents / 100,
        open_stakes=account.open_cents // 100,
        my_bets=my_bets,
        my_winnings=my_winnings,
    )


# ---------------------------------------------------------------------------
# Placing and withdrawing bets
# ---------------------------------------------------------------------------


async def _get_open_match(db: AsyncSession, match_id: int, player_id: int) -> Match:
    """Match of the active tournament on which this person may bet right now."""
    tournament = await get_active_tournament(db)
    match = await get_match_by_id(db, match_id)
    if match is None or tournament is None or match.tournament_id != tournament.id:
        raise not_found("Match", match_id)
    if side_of(match, player_id) is not None:
        raise forbidden(
            "Auf eigene Matches kannst du nicht wetten.", "own_match"
        )
    if not is_betting_open(match):
        raise conflict(
            "Die Wetten für dieses Match sind geschlossen.", "betting_closed"
        )
    return match


@router.put("/mobile/bets/{match_id}", status_code=204)
async def place_bet(
    match_id: int,
    body: BetRequest,
    player: Player = Depends(get_current_player),
    db: AsyncSession = Depends(get_db),
) -> None:
    """Place a bet or change the existing one."""
    async with betting_lock:
        match = await _get_open_match(db, match_id, player.id)
        matches = await list_matches_by_tournament(db, match.tournament_id)
        # A changed bet replaces the old one, so its stake is available again.
        other_bets = [
            bet
            for bet in await list_bets_by_tournament(db, match.tournament_id)
            if (bet.match_id, bet.player_id) != (match_id, player.id)
        ]
        account = compute_accounts([player.id], matches, other_bets)[player.id]
        if body.amount * 100 > account.available_cents:
            raise bad_request(
                "Dein Guthaben reicht dafür nicht.", "insufficient_balance"
            )
        await save_bet(db, match_id, player.id, body.side, body.amount)
        await db.commit()
    await broadcast_betting_update(match.tournament_id)


@router.delete("/mobile/bets/{match_id}", status_code=204)
async def withdraw_bet(
    match_id: int,
    player: Player = Depends(get_current_player),
    db: AsyncSession = Depends(get_db),
) -> None:
    async with betting_lock:
        match = await _get_open_match(db, match_id, player.id)
        await delete_bet(db, match_id, player.id)
        await db.commit()
    await broadcast_betting_update(match.tournament_id)


# ---------------------------------------------------------------------------
# Closing
# ---------------------------------------------------------------------------


@router.post("/matches/{match_id}/close-betting", response_model=dict)
async def close_betting(match_id: int, db: AsyncSession = Depends(get_db)) -> dict:
    """Called when the walk-on music starts; the bull throw closes betting as well."""
    async with betting_lock:
        match = await get_match_by_id(db, match_id)
        if match is None:
            raise not_found("Match", match_id)
        match.betting_closed = True
        await db.commit()
    await broadcast_betting_update(match.tournament_id)
    # The referee's phone waits for this before the bull throw.
    await manager.broadcast_match(
        match_id,
        {
            "type": "match_state",
            "data": {"match_id": match_id, "status": match.status},
        },
    )
    return {"match_id": match_id, "betting_closed": True}
