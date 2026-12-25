"""Tests for the money rules of the betting system."""

from __future__ import annotations

import random

import pytest

from app.models.bet import Bet
from app.models.match import Match, MatchStatus, RoundType
from app.models.rumble import RumbleBet
from app.services.betting import (
    Account,
    RumbleBook,
    compute_accounts,
    compute_odds,
    compute_payouts,
    compute_rumble_odds,
    compute_rumble_payouts,
    is_betting_open,
    rank_accounts,
    side_totals,
)

LARS, MIKE, JANNI, JENS, ANNA, BEN = 1, 2, 3, 4, 5, 6


def _match(
    winner_id: int | None = LARS,
    round_type: RoundType = RoundType.vorrunde,
    doubles: bool = False,
) -> Match:
    """Lars (+ Janni) against Mike (+ Jens); undecided without a winner."""
    return Match(
        id=1,
        round_type=round_type,
        player1_id=LARS,
        player2_id=MIKE,
        player3_id=JANNI if doubles else None,
        player4_id=JENS if doubles else None,
        winner_id=winner_id,
        status=MatchStatus.finished if winner_id else MatchStatus.pending,
        betting_closed=False,
    )


def _bet(player_id: int, side: int, amount: int) -> Bet:
    return Bet(match_id=1, player_id=player_id, side=side, amount=amount)


def test_example_from_the_spec():
    bets = [_bet(ANNA, 1, 100), _bet(BEN, 2, 50)]
    assert side_totals(_match(), bets) == {1: 110, 2: 60}
    odds = compute_odds(_match(), bets)
    assert odds == pytest.approx({1: 170 / 110, 2: 170 / 60})
    assert compute_payouts(_match(), bets) == {ANNA: 15455, LARS: 1545}


def test_single_small_bet_does_not_win_the_whole_pot():
    assert compute_payouts(_match(), [_bet(ANNA, 1, 1)]) == {ANNA: 191, LARS: 1909}


def test_winner_takes_the_pot_if_nobody_bet_on_them():
    assert compute_payouts(_match(), [_bet(BEN, 2, 50)]) == {LARS: 7000}


def test_system_stake_per_round_type():
    assert compute_payouts(_match(round_type=RoundType.ko), []) == {LARS: 10000}
    assert compute_payouts(_match(round_type=RoundType.lightning), []) == {LARS: 2000}


def test_doubles_partners_share_their_part():
    # winner_id holds only one player of the winning team.
    payouts = compute_payouts(_match(winner_id=JENS, doubles=True), [])
    assert payouts == {MIKE: 2000, JENS: 2000}


def test_undecided_match_pays_nothing():
    assert compute_payouts(_match(winner_id=None), [_bet(ANNA, 1, 100)]) == {}


def test_payouts_always_add_up_to_the_pot():
    rng = random.Random(1)
    for _ in range(2000):
        bets = [
            _bet(10 + i, rng.choice((1, 2)), rng.randint(1, 999))
            for i in range(rng.randint(0, 12))
        ]
        match = _match(rng.choice((LARS, MIKE)), rng.choice(list(RoundType)))
        pot = sum(side_totals(match, bets).values())
        assert sum(compute_payouts(match, bets).values()) == pot * 100


def test_accounts():
    bets = [_bet(ANNA, 1, 100), _bet(BEN, 2, 50)]

    undecided = compute_accounts([LARS], [_match(winner_id=None)], bets)
    assert undecided[LARS] == Account(100_000, 0)
    assert undecided[ANNA] == Account(90_000, 10_000)
    assert undecided[ANNA].total_cents == 100_000

    decided = compute_accounts([LARS, MIKE], [_match()], bets)
    assert decided[LARS] == Account(101_545, 0)
    assert decided[MIKE] == Account(100_000, 0)
    assert decided[ANNA] == Account(105_455, 0)
    assert decided[BEN] == Account(95_000, 0)


def test_equal_totals_share_a_rank():
    accounts = {LARS: Account(5), MIKE: Account(9), ANNA: Account(4, 5)}
    assert rank_accounts(accounts) == [(1, MIKE), (1, ANNA), (3, LARS)]


def test_betting_is_open_until_closed_or_started():
    match = _match(winner_id=None)
    assert is_betting_open(match)
    match.betting_closed = True
    assert not is_betting_open(match)
    match.betting_closed = False
    match.status = MatchStatus.bull_throw
    assert not is_betting_open(match)


# --- Rumble ---


def _book(
    winner_id: int | None, *bets: tuple[int, int, int], participants: int = 7
) -> RumbleBook:
    """Players 1 to n take part; the bets are (player, pick, amount)."""
    return RumbleBook(
        participant_ids=list(range(1, participants + 1)),
        winner_id=winner_id,
        bets=[RumbleBet(player_id=p, pick_id=k, amount=a) for p, k, a in bets],
    )


def test_rumble_odds():
    odds = compute_rumble_odds(_book(None, (9, 1, 100)))
    assert odds == pytest.approx({1: 170 / 110} | dict.fromkeys(range(2, 8), 17.0))


def test_rumble_winner_gets_both_shares():
    # Pot 320, of which 160 are on the winner
    book = _book(1, (1, 1, 100), (9, 1, 50), (8, 2, 100))
    payouts = {(1, True): 2000, (1, False): 20000, (9, False): 10000}
    assert compute_rumble_payouts(book) == payouts


def test_rumble_winner_takes_the_pot_if_nobody_bet_on_them():
    assert compute_rumble_payouts(_book(3, (9, 1, 100))) == {(3, True): 17000}


def test_undecided_rumble_pays_nothing():
    assert compute_rumble_payouts(_book(None, (9, 1, 100))) == {}


def test_rumble_payouts_add_up_to_the_pot():
    rng = random.Random(1)
    for _ in range(500):
        bets = [
            (player, rng.randint(1, 11), rng.randint(1, 1000))
            for player in range(1, 15)
        ]
        book = _book(rng.randint(1, 11), *bets, participants=11)
        pot = 11 * 10 + sum(amount for _, _, amount in bets)
        assert sum(compute_rumble_payouts(book).values()) == pot * 100


def test_accounts_include_the_rumble():
    bets = ((1, 1, 100), (9, 1, 50), (8, 2, 100))
    match_bets = [_bet(ANNA, 1, 100), _bet(BEN, 2, 50)]
    without = compute_accounts([1], [_match()], match_bets)

    accounts = compute_accounts([1], [_match()], match_bets, _book(None, *bets))
    assert (accounts[9].available_cents, accounts[9].open_cents) == (95_000, 5_000)
    assert accounts[LARS].available_cents == without[LARS].available_cents - 10_000
    assert accounts[BEN] == without[BEN]

    accounts = compute_accounts([1], [_match()], match_bets, _book(1, *bets))
    assert accounts[9] == Account(available_cents=95_000 + 10_000)
    assert accounts[8] == Account(available_cents=90_000)
    assert accounts[LARS].available_cents == (
        without[LARS].available_cents - 10_000 + 2_000 + 20_000
    )
