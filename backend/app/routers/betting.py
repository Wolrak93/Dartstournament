"""Betting endpoints for phones and the main screen."""

from __future__ import annotations

from dataclasses import dataclass

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.exceptions import bad_request, conflict, forbidden, not_found
from app.models.bet import Bet
from app.models.match import Match, MatchStatus
from app.models.player import Player
from app.models.tournament import Tournament, TournamentStatus
from app.repositories.bet_repo import (
    betting_lock,
    delete_bet,
    delete_rumble_bet,
    list_bets_by_tournament,
    list_rumble_bets,
    save_bet,
    save_rumble_bet,
)
from app.repositories.match_repo import get_match_by_id, list_matches_by_tournament
from app.repositories.player_repo import list_all_players
from app.repositories.rumble_repo import (
    RumbleGame,
    load_rumble,
    load_tournament_rumble,
)
from app.repositories.tournament_player_repo import list_tournament_players
from app.repositories.tournament_repo import get_active_tournament, get_tournament_by_id
from app.routers.mobile import get_current_player
from app.schemas.betting import (
    BetRequest,
    BettingMatch,
    BettingOverview,
    BettingRumble,
    BettingStake,
    LeaderboardEntry,
    MobileBet,
    MobileBettingResponse,
    MobileRumbleBet,
    MobileWinning,
    RumbleBetRequest,
    RumbleParticipantOdds,
    RumbleStake,
)
from app.services.betting import (
    RUMBLE_SYSTEM_STAKE,
    START_BALANCE_CENTS,
    Account,
    RumbleBook,
    compute_accounts,
    compute_odds,
    compute_payouts,
    compute_rumble_odds,
    compute_rumble_payouts,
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
    rumble: RumbleGame | None
    rumble_book: RumbleBook | None  # None without a Rumble

    def bets_on(self, match: Match) -> list[Bet]:
        return [bet for bet in self.bets if bet.match_id == match.id]


async def _load_rumble_book(
    db: AsyncSession, game: RumbleGame | None
) -> RumbleBook | None:
    if game is None:
        return None
    return RumbleBook(
        participant_ids=game.player_ids,
        winner_id=game.state.winner_id,
        bets=await list_rumble_bets(db, game.rumble.id),
    )


async def _load_betting_data(db: AsyncSession, tournament: Tournament) -> _BettingData:
    matches = await list_matches_by_tournament(db, tournament.id)
    bets = await list_bets_by_tournament(db, tournament.id)
    participants = await list_tournament_players(db, tournament.id)
    participant_ids = {entry.player_id for entry in participants}
    rumble = await load_tournament_rumble(db, tournament.id)
    rumble_book = await _load_rumble_book(db, rumble)
    return _BettingData(
        tournament=tournament,
        matches=matches,
        bets=bets,
        names={player.id: player.name for player in await list_all_players(db)},
        participant_ids=participant_ids,
        accounts=compute_accounts(participant_ids, matches, bets, rumble_book),
        rumble=rumble,
        rumble_book=rumble_book,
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


def _rumble_view(data: _BettingData) -> BettingRumble | None:
    game, book = data.rumble, data.rumble_book
    if game is None or book is None:
        return None
    is_open = game.status == MatchStatus.pending
    odds: dict[int, float] = {}
    entries: list[tuple[int, int, int, bool]] = []
    # The split of the pot stays secret until betting is closed.
    if not is_open:
        odds = compute_rumble_odds(book)
        entries = [(b.player_id, b.pick_id, b.amount, False) for b in book.bets]
        entries += [
            (pid, pid, RUMBLE_SYSTEM_STAKE, True) for pid in book.participant_ids
        ]
    return BettingRumble(
        rumble_id=game.rumble.id,
        is_open=is_open,
        pot=book.pot,
        bet_count=len(book.bets),
        winner_id=book.winner_id,
        participants=[
            RumbleParticipantOdds(
                player_id=pid, name=data.names[pid], odds=odds.get(pid)
            )
            for pid in book.participant_ids
        ],
        stakes=[
            RumbleStake(
                player_id=pid,
                name=data.names[pid],
                pick_id=pick_id,
                amount=amount,
                is_system=is_system,
            )
            for pid, pick_id, amount, is_system in entries
        ],
    )


def _overview(data: _BettingData) -> BettingOverview:
    return BettingOverview(
        tournament_id=data.tournament.id,
        tournament_name=data.tournament.name,
        is_finished=data.tournament.status == TournamentStatus.finished,
        matches=[_match_view(data, match) for match in data.matches],
        rumble=_rumble_view(data),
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
    my_rumble_bet, my_rumble_winnings = _own_rumble_results(data, player.id)
    return MobileBettingResponse(
        **_overview(data).model_dump(),
        player_id=player.id,
        available=account.available_cents / 100,
        open_stakes=account.open_cents // 100,
        my_bets=my_bets,
        my_winnings=my_winnings,
        my_rumble_bet=my_rumble_bet,
        my_rumble_winnings=my_rumble_winnings,
    )


def _own_rumble_results(
    data: _BettingData, player_id: int
) -> tuple[MobileRumbleBet | None, float | None]:
    """The own bet on the Rumble, and the payout of the own system stake."""
    book = data.rumble_book
    if book is None:
        return None, None
    payouts = compute_rumble_payouts(book)
    winnings = payouts.get((player_id, True))
    own_bet = next((bet for bet in book.bets if bet.player_id == player_id), None)
    return (
        MobileRumbleBet(
            pick_id=own_bet.pick_id,
            amount=own_bet.amount,
            payout=payouts.get((player_id, False), 0) / 100 if payouts else None,
        )
        if own_bet is not None
        else None,
        winnings / 100 if winnings is not None else None,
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


async def _ensure_affordable(
    db: AsyncSession,
    tournament_id: int,
    player_id: int,
    amount: int,
    *,
    match_id: int | None = None,
) -> None:
    """Check the balance for a bet on this match, or on the Rumble without a match."""
    matches = await list_matches_by_tournament(db, tournament_id)
    bets = await list_bets_by_tournament(db, tournament_id)
    book = await _load_rumble_book(db, await load_tournament_rumble(db, tournament_id))
    # A changed bet replaces the old one, so its stake is available again.
    if match_id is not None:
        bets = [b for b in bets if (b.match_id, b.player_id) != (match_id, player_id)]
    elif book is not None:
        book.bets = [b for b in book.bets if b.player_id != player_id]
    account = compute_accounts([player_id], matches, bets, book)[player_id]
    if amount * 100 > account.available_cents:
        raise bad_request("Dein Guthaben reicht dafür nicht.", "insufficient_balance")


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
        await _ensure_affordable(
            db, match.tournament_id, player.id, body.amount, match_id=match_id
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


async def _get_open_rumble(db: AsyncSession, rumble_id: int) -> RumbleGame:
    """Rumble of the active tournament, if betting on it is still open."""
    tournament = await get_active_tournament(db)
    game = await load_rumble(db, rumble_id)
    if (
        game is None
        or tournament is None
        or game.rumble.tournament_id != tournament.id
    ):
        raise not_found("Rumble", rumble_id)
    if game.status != MatchStatus.pending:
        raise conflict(
            "Die Wetten für den Rumble sind geschlossen.", "betting_closed"
        )
    return game


@router.put("/mobile/rumbles/{rumble_id}/bet", status_code=204)
async def place_rumble_bet(
    rumble_id: int,
    body: RumbleBetRequest,
    player: Player = Depends(get_current_player),
    db: AsyncSession = Depends(get_db),
) -> None:
    """Bet on the winner, or change the existing bet. Participants may bet as well."""
    async with betting_lock:
        game = await _get_open_rumble(db, rumble_id)
        if body.pick_id not in game.player_ids:
            raise bad_request(
                "Diese Person spielt im Rumble nicht mit.", "unknown_pick"
            )
        tournament_id = game.rumble.tournament_id
        await _ensure_affordable(db, tournament_id, player.id, body.amount)
        await save_rumble_bet(db, rumble_id, player.id, body.pick_id, body.amount)
        await db.commit()
    await broadcast_betting_update(tournament_id)


@router.delete("/mobile/rumbles/{rumble_id}/bet", status_code=204)
async def withdraw_rumble_bet(
    rumble_id: int,
    player: Player = Depends(get_current_player),
    db: AsyncSession = Depends(get_db),
) -> None:
    async with betting_lock:
        game = await _get_open_rumble(db, rumble_id)
        await delete_rumble_bet(db, rumble_id, player.id)
        await db.commit()
    await broadcast_betting_update(game.rumble.tournament_id)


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
