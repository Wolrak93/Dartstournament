"""Money rules of the betting system (blind pari-mutuel).

Pure functions without database access. Stakes are whole ¥$; payouts and
balances are integers in cents, so that nothing gets lost by rounding.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass

from app.models.bet import Bet
from app.models.match import Match, MatchStatus, RoundType

START_BALANCE_CENTS = 100_000

# Free stake per match player on themselves, in whole ¥$.
_SYSTEM_STAKES = {
    RoundType.vorrunde: 10,
    RoundType.lightning: 10,
    RoundType.ko: 50,
}


@dataclass
class Account:
    """Balance of one person within a tournament."""

    available_cents: int = START_BALANCE_CENTS
    open_cents: int = 0  # stakes of matches that are not decided yet

    @property
    def total_cents(self) -> int:
        return self.available_cents + self.open_cents


def system_stake(match: Match) -> int:
    return _SYSTEM_STAKES[match.round_type]


def team_ids(match: Match, side: int) -> list[int]:
    """Player ids of side 1 (player1 + player3) or side 2 (player2 + player4)."""
    ids = (
        (match.player1_id, match.player3_id)
        if side == 1
        else (match.player2_id, match.player4_id)
    )
    return [pid for pid in ids if pid is not None]


def side_of(match: Match, player_id: int) -> int | None:
    """Side the player plays on, or None if they do not take part."""
    for side in (1, 2):
        if player_id in team_ids(match, side):
            return side
    return None


def is_betting_open(match: Match) -> bool:
    return match.status == MatchStatus.pending and not match.betting_closed


def winning_side(match: Match) -> int | None:
    """Winning side of a finished match, None while it is undecided."""
    if match.status != MatchStatus.finished or match.winner_id is None:
        return None
    return side_of(match, match.winner_id)


def side_totals(match: Match, bets: Iterable[Bet]) -> dict[int, int]:
    """Stakes per side in whole ¥$, including the system stakes."""
    totals = {side: len(team_ids(match, side)) * system_stake(match) for side in (1, 2)}
    for bet in bets:
        totals[bet.side] += bet.amount
    return totals


def compute_odds(match: Match, bets: Iterable[Bet]) -> dict[int, float]:
    totals = side_totals(match, bets)
    pot = sum(totals.values())
    return {side: pot / total for side, total in totals.items()}


def compute_payouts(match: Match, bets: list[Bet]) -> dict[int, int]:
    """Payouts in cents by player id; empty while the match is undecided.

    Contains the bettors on the winning side and the winning players themselves
    (for their system stake). Nobody bets on an own match, so the ids are unique.
    Left-over cents go to the largest remainders: the sum is exactly the pot.
    """
    side = winning_side(match)
    if side is None:
        return {}
    totals = side_totals(match, bets)
    pot_cents = sum(totals.values()) * 100
    stakes = {pid: system_stake(match) for pid in team_ids(match, side)}
    stakes.update({bet.player_id: bet.amount for bet in bets if bet.side == side})

    payouts = {pid: pot_cents * stake // totals[side] for pid, stake in stakes.items()}
    missing = pot_cents - sum(payouts.values())
    by_remainder = sorted(
        stakes, key=lambda pid: (-(pot_cents * stakes[pid] % totals[side]), pid)
    )
    for pid in by_remainder[:missing]:
        payouts[pid] += 1
    return payouts


def compute_accounts(
    player_ids: Iterable[int], matches: Iterable[Match], bets: Iterable[Bet]
) -> dict[int, Account]:
    """Balances of the given players and of everybody else with a bet or a payout."""
    accounts = {pid: Account() for pid in player_ids}
    bets_by_match: dict[int, list[Bet]] = {}
    for bet in bets:
        bets_by_match.setdefault(bet.match_id, []).append(bet)

    for match in matches:
        match_bets = bets_by_match.get(match.id, [])
        decided = winning_side(match) is not None
        for bet in match_bets:
            account = accounts.setdefault(bet.player_id, Account())
            account.available_cents -= bet.amount * 100
            if not decided:
                account.open_cents += bet.amount * 100
        for pid, cents in compute_payouts(match, match_bets).items():
            accounts.setdefault(pid, Account()).available_cents += cents
    return accounts


def rank_accounts(accounts: dict[int, Account]) -> list[tuple[int, int]]:
    """(rank, player id) pairs, richest first. Equal totals share a rank."""
    totals = {pid: account.total_cents for pid, account in accounts.items()}
    ordered = sorted(totals, key=lambda pid: (-totals[pid], pid))
    return [
        (1 + sum(other > totals[pid] for other in totals.values()), pid)
        for pid in ordered
    ]
