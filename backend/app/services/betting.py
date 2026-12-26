"""Money rules of the betting system (blind pari-mutuel).

Pure functions without database access. Stakes are whole ¥$; payouts and
balances are integers in cents, so that nothing gets lost by rounding.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass

from app.models.bet import Bet
from app.models.match import Match, MatchStatus, RoundType
from app.models.rumble import RumbleBet

START_BALANCE_CENTS = 100_000

# Free stake per match player on themselves, in whole ¥$.
_SYSTEM_STAKES = {
    RoundType.vorrunde: 10,
    RoundType.lightning: 10,
    RoundType.ko: 50,
}
RUMBLE_SYSTEM_STAKE = 10


@dataclass
class Account:
    """Balance of one person within a tournament."""

    available_cents: int = START_BALANCE_CENTS
    open_cents: int = 0  # stakes of matches that are not decided yet

    @property
    def total_cents(self) -> int:
        return self.available_cents + self.open_cents


@dataclass
class RumbleBook:
    """All bets on the Rumble. Everybody may bet, participants also on themselves."""

    participant_ids: list[int]
    winner_id: int | None  # None while the Rumble is undecided
    bets: list[RumbleBet]

    @property
    def pot(self) -> int:
        """Whole ¥$, including the system stakes."""
        return len(self.participant_ids) * RUMBLE_SYSTEM_STAKE + sum(
            bet.amount for bet in self.bets
        )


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


def distribute_pot[K](pot_cents: int, stakes: dict[K, int]) -> dict[K, int]:
    """Split the pot among the winning stakes in proportion to their size.

    Left-over cents go to the largest remainders: the sum is exactly the pot.
    """
    total = sum(stakes.values())
    payouts = {key: pot_cents * stake // total for key, stake in stakes.items()}
    missing = pot_cents - sum(payouts.values())
    by_remainder = sorted(
        stakes, key=lambda key: (-(pot_cents * stakes[key] % total), key)
    )
    for key in by_remainder[:missing]:
        payouts[key] += 1
    return payouts


def compute_payouts(match: Match, bets: list[Bet]) -> dict[int, int]:
    """Payouts in cents by player id; empty while the match is undecided.

    Contains the bettors on the winning side and the winning players themselves
    (for their system stake). Nobody bets on an own match, so the ids are unique.
    """
    side = winning_side(match)
    if side is None:
        return {}
    stakes = {pid: system_stake(match) for pid in team_ids(match, side)}
    stakes.update({bet.player_id: bet.amount for bet in bets if bet.side == side})
    return distribute_pot(sum(side_totals(match, bets).values()) * 100, stakes)


def compute_rumble_odds(book: RumbleBook) -> dict[int, float]:
    totals = dict.fromkeys(book.participant_ids, RUMBLE_SYSTEM_STAKE)
    for bet in book.bets:
        totals[bet.pick_id] += bet.amount
    return {pid: book.pot / total for pid, total in totals.items()}


def compute_rumble_payouts(book: RumbleBook) -> dict[tuple[int, bool], int]:
    """Payouts in cents by (player id, is system stake); empty while undecided.

    The winner has two entries if they have also bet on themselves.
    """
    if book.winner_id is None:
        return {}
    stakes = {(book.winner_id, True): RUMBLE_SYSTEM_STAKE}
    for bet in book.bets:
        if bet.pick_id == book.winner_id:
            stakes[(bet.player_id, False)] = bet.amount
    return distribute_pot(book.pot * 100, stakes)


def compute_accounts(
    player_ids: Iterable[int],
    matches: Iterable[Match],
    bets: Iterable[Bet],
    rumble: RumbleBook | None = None,
) -> dict[int, Account]:
    """Balances of the given players and of everybody else with a bet or a payout."""
    accounts = {pid: Account() for pid in player_ids}

    def settle(
        game_bets: Iterable[Bet | RumbleBet],
        payouts: Iterable[tuple[int, int]],
        *,
        decided: bool,
    ) -> None:
        for bet in game_bets:
            account = accounts.setdefault(bet.player_id, Account())
            account.available_cents -= bet.amount * 100
            if not decided:
                account.open_cents += bet.amount * 100
        for pid, cents in payouts:
            accounts.setdefault(pid, Account()).available_cents += cents

    bets_by_match: dict[int, list[Bet]] = {}
    for bet in bets:
        bets_by_match.setdefault(bet.match_id, []).append(bet)

    for match in matches:
        match_bets = bets_by_match.get(match.id, [])
        settle(
            match_bets,
            compute_payouts(match, match_bets).items(),
            decided=winning_side(match) is not None,
        )
    if rumble is not None:
        payouts = compute_rumble_payouts(rumble)
        settle(
            rumble.bets,
            [(pid, cents) for (pid, _is_system), cents in payouts.items()],
            decided=rumble.winner_id is not None,
        )
    return accounts


def rank_accounts(accounts: dict[int, Account]) -> list[tuple[int, int]]:
    """(rank, player id) pairs, richest first. Equal totals share a rank."""
    totals = {pid: account.total_cents for pid, account in accounts.items()}
    ordered = sorted(totals, key=lambda pid: (-totals[pid], pid))
    return [
        (1 + sum(other > totals[pid] for other in totals.values()), pid)
        for pid in ordered
    ]
