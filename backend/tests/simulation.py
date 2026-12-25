"""Plays whole tournaments through the API and checks them against the rules.

The expected results come from the rules in CLAUDE.md, written down here a second time.
Nothing is imported from app.services on purpose: an error there must not hide itself.
"""

from __future__ import annotations

import random
from collections import Counter
from dataclasses import dataclass, field
from fractions import Fraction

from fastapi.testclient import TestClient

from app.auth import create_mobile_token

DOUBLES_COUNTS = (10, 12)
SYSTEM_STAKES = {"vorrunde": 10, "lightning": 10, "ko": 50}
# Share of the matches that last until Single-Out applies
BAD_DAY_RATE = 0.12
BOGEYS = {159, 162, 163, 165, 166, 168, 169}
BONUS = {
    "26_geworfen": 26,
    "180_geworfen": 1800,
    "170_rest": 170,
    "kack_rest": 32,
    "bogey": -25,
    "tripel": 3,
    "tripel_20": 17,
    "bull": 25,
    "bullseye": 50,
    "bounce": -10,
    "robin_hood": 65,
    "be_finish": 50,
    "odd_finish": 34,
    "double_double": 80,
    "mad_house": 17,
    "shanghai": 120,
    "bust": -1,
    "doppel_treffer": 8,
    "gleiche_zahl": 12,
}

# --- Darts ---


@dataclass(frozen=True)
class Throw:
    """A dart as the entry screens send it."""

    band: str
    number: int = 0
    is_bounce: bool = False
    is_robin_hood: bool = False

    @property
    def score(self) -> int:
        factors = {"miss": 0, "single": 1, "bull": 1, "bullseye": 2}
        return self.number * (factors | {"double": 2, "triple": 3})[self.band]

    @property
    def is_double(self) -> bool:
        return self.band in ("double", "bullseye")


MISS = Throw("miss")
BOUNCE = Throw("miss", is_bounce=True)
ROBIN_HOOD = Throw("miss", is_robin_hood=True)
BULL = Throw("bull", 25)
BULLSEYE = Throw("bullseye", 25)


@dataclass(frozen=True)
class Visit:
    darts: tuple[Throw, ...]  # 1 to 3
    before: int
    after: int  # same as before after a bust
    is_bust: bool

    @property
    def total(self) -> int:
        return self.before - self.after


def _aim(remaining: int, single_out: bool) -> Throw:
    if single_out and remaining <= 20:
        return Throw("single", remaining)
    if remaining == 50:
        return BULLSEYE
    if remaining <= 40:
        if remaining % 2 == 0:
            return Throw("double", remaining // 2)
        return Throw("single", 1 if remaining < 20 else remaining - 20)
    if remaining <= 60:
        return Throw("single", remaining - 40)
    return Throw("triple", 20)


def _throw_dart(rng: random.Random, skill: float, target: Throw) -> Throw:
    """skill: share of darts that hit the target; 0 on a bad day with many misses."""
    if skill == 0 and rng.random() < 0.6:
        return MISS
    if rng.random() < 0.01:
        return rng.choice((BOUNCE, ROBIN_HOOD))
    if rng.random() < skill:
        return target
    if rng.random() < 0.1:
        return rng.choice((MISS, BULL, BULLSEYE))
    number = target.number if target.number <= 20 else rng.randint(1, 20)
    if rng.random() < 0.3:
        number = rng.randint(1, 20)
    band = rng.choices(("single", "double", "triple"), (10, 1, 1))[0]
    return Throw(band, number)


def throw_visit(
    rng: random.Random, skill: float, before: int, single_out: bool
) -> Visit:
    """Up to three darts; the visit ends with a finish or a bust."""
    darts: list[Throw] = []
    remaining = before
    for _ in range(3):
        darts.append(_throw_dart(rng, skill, _aim(remaining, single_out)))
        remaining -= darts[-1].score
        is_wrong_finish = remaining == 0 and not (single_out or darts[-1].is_double)
        if remaining < 0 or (remaining == 1 and not single_out) or is_wrong_finish:
            return Visit(tuple(darts), before, before, is_bust=True)
        if remaining == 0:
            break
    return Visit(tuple(darts), before, remaining, is_bust=False)


def visit_events(visit: Visit) -> Counter[str]:
    """How often each special event is triggered."""
    darts = visit.darts
    events = Counter(
        bounce=sum(d.is_bounce for d in darts),
        robin_hood=sum(d.is_robin_hood for d in darts),
        bust=int(visit.is_bust),
    )
    if visit.is_bust:
        return +events
    bands = Counter(d.band for d in darts)
    doubles = bands["double"] + bands["bullseye"]
    last = darts[-1]
    has_finished = visit.after == 0
    has_odd_finish = has_finished and last.band == "double" and last.number % 2 == 1
    is_same_number = (
        len(darts) == 3 and len({d.number for d in darts}) == 1 and darts[0].number > 0
    )
    events.update(
        {
            "26_geworfen": visit.total == 26,
            "180_geworfen": visit.total == 180,
            "170_rest": visit.after == 170,
            "kack_rest": visit.after in (2, 3) and visit.total > 0,
            "bogey": visit.after in BOGEYS and visit.total > 0,
            "tripel": bands["triple"],
            "tripel_20": darts.count(Throw("triple", 20)),
            "bull": bands["bull"],
            "bullseye": bands["bullseye"],
            "be_finish": has_finished and last.band == "bullseye",
            "odd_finish": has_odd_finish,
            "mad_house": has_odd_finish and last.number == 1,
            "double_double": doubles >= 2,
            "doppel_treffer": doubles,
            "shanghai": is_same_number
            and set(bands) == {"single", "double", "triple"},
            "gleiche_zahl": is_same_number,
        }
    )
    return Counter({name: int(count) for name, count in events.items() if count})


def visit_body(player_id: int, darts: tuple[Throw, ...], known_visits: int) -> dict:
    three = [*darts, MISS, MISS][:3]
    return {
        "player_id": player_id,
        **{f"dart{i}": dart.score for i, dart in enumerate(three, start=1)},
        "dart_bands": [d.band for d in three],
        "bounce_flags": [d.is_bounce for d in three],
        "robin_hood_flags": [d.is_robin_hood for d in three],
        "known_visits": known_visits,
    }


# --- People ---


@dataclass
class Person:
    id: int
    name: str
    auth: dict[str, str]
    is_guest: bool
    titles: int = 0
    skill: float = 0.0
    # Expected results
    wins: int = 0
    losses: int = 0
    preliminary_wins: int = 0
    preliminary_totals: list[int] = field(default_factory=list)  # without busts
    totals: list[int] = field(default_factory=list)  # all matches, without busts
    bonus: int = 0
    events: Counter[str] = field(default_factory=Counter)
    cents: Fraction = Fraction(100_000)  # not rounded
    payouts: int = 0  # number of payouts, each rounded by less than a cent

    @property
    def ranking(self) -> tuple[float, int]:
        totals = self.preliminary_totals
        average = round(sum(totals) / len(totals), 2)
        return round(self.preliminary_wins + average / 100, 6), self.bonus


def handicap(own: int, others: list[int]) -> int:
    """Extra points of a side per opponent, for one player."""
    return sum(100 + (own - o - 3) * 40 for o in others if own - o >= 3)


# --- The tournament ---


class Simulation:
    def __init__(
        self,
        client: TestClient,
        player_count: int,
        mode: str,
        seed: int,
        *,
        has_lightning: bool = True,
    ) -> None:
        self.client = client
        self.mode = mode
        self.has_lightning = has_lightning
        self.rng = random.Random(seed)
        random.seed(seed)  # the draws of the app
        self.players: dict[int, Person] = {}
        self.guests: list[Person] = []
        self.system_money = 0
        self._register(player_count)

    # Requests

    def _call(
        self,
        method: str,
        url: str,
        body: dict | None = None,
        *,
        auth: dict | None = None,
        status: int | tuple[int, ...] = (200, 201, 204),
    ):
        response = self.client.request(method, url, json=body, headers=auth)
        expected = (status,) if isinstance(status, int) else status
        assert response.status_code in expected, (method, url, body, response.text)
        return response.json() if response.content else None

    def _get(self, url: str, auth: dict | None = None):
        return self._call("GET", url, auth=auth)

    def _register(self, player_count: int) -> None:
        for index in range(player_count):
            name = "Joachim" if index == 0 else f"Spieler {index}"
            titles = self.rng.choice((0, 0, 0, 1, 2, 3, 4, 9))
            created = self._call(
                "POST", "/players", {"name": name, "championship_count": titles}
            )
            auth = {
                "Authorization": f"Bearer {create_mobile_token(created['id'], name)}"
            }
            self.players[created["id"]] = Person(
                created["id"],
                name,
                auth,
                is_guest=False,
                titles=titles,
                skill=self.rng.choice((0.1, 0.2, 0.3, 0.5)),
            )
        for name in ("Anna", "Bert"):
            created = self._call(
                "POST", "/mobile/auth/register", {"name": name, "pin": "1234"}
            )
            auth = {"Authorization": f"Bearer {created['token']}"}
            self.guests.append(Person(created["player_id"], name, auth, is_guest=True))

    @property
    def everybody(self) -> list[Person]:
        return [*self.players.values(), *self.guests]

    # Course of the tournament

    def run(self) -> None:
        body = {
            "player_ids": list(self.players),
            "mode": self.mode,
            "has_lightning": self.has_lightning,
        }
        self.id = self._call("POST", "/tournaments", body)["id"]
        self.url = f"/tournaments/{self.id}"
        self._call("POST", f"{self.url}/start")
        rounds = {10: 8, 12: 6}.get(len(self.players), 4)
        rounds_left = rounds - 1 if self.mode == "swiss" else 0
        assert self._get(self.url)["swiss_rounds_left"] == rounds_left
        self._play_open_matches()
        if self.mode == "swiss":
            while self._call("POST", f"{self.url}/next-round"):
                rounds_left -= 1
                assert self._get(self.url)["swiss_rounds_left"] == rounds_left
                self._play_open_matches()
            assert rounds_left == 0
        else:
            self._call("POST", f"{self.url}/ko/start")
        self._check_schedule()
        qualified = self._check_standings()
        self._play_knockout(qualified)
        self._check_result()

    def _matches(self, round_type: str, round_number: int | None = None) -> list[dict]:
        return [
            m
            for m in self._get(f"{self.url}/matches")
            if m["round_type"] == round_type
            and round_number in (None, m["round_number"])
        ]

    def _play_open_matches(self) -> None:
        for match in self._get(f"{self.url}/matches/next"):
            self._play_match(match)
        assert self._get(f"{self.url}/matches/next") == []

    def _play_knockout(self, qualified: list[int]) -> None:
        pairs = [(qualified[i], qualified[7 - i]) for i in range(4)]
        self._check_ko_round(1, pairs)
        self._check_side_matches(1, set(self.players) - set(qualified))
        self._play_open_matches()

        winners = [m["winner_id"] for m in self._matches("ko", 1)]
        self._call("POST", f"{self.url}/ko/next-round")
        self._check_ko_round(2, [(winners[0], winners[3]), (winners[1], winners[2])])
        self._check_side_matches(2, set(self.players) - set(winners))
        self._play_open_matches()

        self.finalists = [m["winner_id"] for m in self._matches("ko", 2)]
        self._call("POST", f"{self.url}/ko/next-round")
        self._check_ko_round(3, [tuple(self.finalists)])
        assert self._get(self.url)["status"] == "ko"
        # The bets on the Rumble are open while the final is played, or already paid.
        games = [self._play_rumble, self._play_open_matches]
        if self.rng.random() < 0.5:
            games.reverse()
        self._bet_on_rumble()
        games[0]()
        assert self._get(self.url)["status"] == "ko"
        games[1]()
        assert self._get(self.url)["status"] == "finished"

    # Schedule and qualification

    def _check_schedule(self) -> None:
        matches = self._matches("vorrunde")
        count = len(self.players)
        is_doubles = count in DOUBLES_COUNTS
        games = Counter()
        partners = Counter()
        opponents = Counter()
        rounds: dict[int, list[int]] = {}
        for match in matches:
            sides = self._sides(match)
            assert [len(side) for side in sides] == [1 + is_doubles] * 2
            rounds.setdefault(match["round_number"], []).extend(sides[0] + sides[1])
            games.update(sides[0] + sides[1])
            if is_doubles:
                partners.update(frozenset(side) for side in sides)
            else:
                opponents[frozenset(sides[0] + sides[1])] += 1
        for ids in rounds.values():
            assert len(ids) == len(set(ids)), "somebody plays twice in a round"
        assert max(partners.values(), default=1) == 1, "partners must rotate"
        assert max(opponents.values(), default=1) == 1, "pairing played twice"
        assert set(games) == set(self.players)
        assert set(games.values()) <= ({6} if is_doubles else {3, 4}), games

    def _check_standings(self) -> list[int]:
        """Compare both tables with the own calculation; returns seeds 1 to 8."""
        standings = self._get(f"{self.url}/standings")
        for entry in standings:
            player = self.players[entry["player_id"]]
            total, bonus = player.ranking
            assert entry["wins"] == player.preliminary_wins
            assert entry["bonus_points"] == bonus, (player.name, player.events)
            assert abs(entry["total_points"] - total) < 1e-6
        rankings = [self.players[e["player_id"]].ranking for e in standings]
        ordered = sorted(rankings, reverse=True)
        assert rankings[:6] == ordered[:6]
        bonus_only = [bonus for _, bonus in rankings[6:]]
        assert bonus_only == sorted(bonus_only, reverse=True)

        phone = self._get("/mobile/standings", self.guests[0].auth)["entries"]
        ids = [entry["player_id"] for entry in standings]
        assert [entry["player_id"] for entry in phone] == ids
        assert [e["player_id"] for e in phone if e["ko_qualified"]] == ids[:8]
        return ids[:8]

    def _check_ko_round(self, number: int, pairs: list[tuple[int, int]]) -> None:
        matches = self._matches("ko", number)
        assert [(m["player1_id"], m["player2_id"]) for m in matches] == pairs
        assert {m["legs_to_win"] for m in matches} == {2 if number == 3 else 1}

    def _check_side_matches(self, number: int, eliminated: set[int]) -> None:
        """Everybody who is out has a match in parallel; an odd one sits out."""
        ids = [
            pid
            for match in self._matches("lightning", number)
            for pid in (match["player1_id"], match["player2_id"])
        ]
        expected = len(eliminated) // 2 * 2 if self.has_lightning else 0
        assert len(ids) == len(set(ids)) == expected
        assert set(ids) <= eliminated

    # A match

    @staticmethod
    def _sides(match: dict) -> list[list[int]]:
        return [
            [pid for pid in (match[a], match[b]) if pid is not None]
            for a, b in (("player1_id", "player3_id"), ("player2_id", "player4_id"))
        ]

    def _starting_scores(self, match: dict, sides: list[list[int]]) -> list[int]:
        base = 501 if match["round_type"] == "ko" else 301
        if match["round_type"] == "lightning":
            return [base, base]
        titles = [[self.players[pid].titles for pid in side] for side in sides]
        comparisons = len(sides[0]) * len(sides[1])
        return [
            base + round(sum(handicap(t, titles[1 - i]) for t in side) / comparisons)
            for i, side in enumerate(titles)
        ]

    def _play_match(self, match: dict) -> None:
        sides = self._sides(match)
        kind = match["round_type"]
        starts = self._starting_scores(match, sides)
        assert [match["starting_score_p1"], match["starting_score_p2"]] == starts
        url = f"/matches/{match['id']}"
        in_match = {*sides[0], *sides[1]}
        bets = self._bet_on_match(match["id"], in_match)

        if kind != "vorrunde":
            self._call("POST", f"{url}/close-betting")
        self._call("POST", f"{url}/open")

        auth = None  # the main screen
        if self.rng.random() < 0.5:
            others = [p for pid, p in self.players.items() if pid not in in_match]
            auth = self.rng.choice(others).auth
            self._call("PUT", f"/mobile{url}/referee", auth=auth)
            self._call("POST", f"{url}/start", status=409)  # the main screen is locked

        order = [list(side) for side in self.rng.sample(sides, 2)]
        for side in order:
            self.rng.shuffle(side)
        turns = [pid for pair in zip(*order, strict=True) for pid in pair]
        throw = {
            "winner_id": turns[0],
            "best_player_id": turns[0],
            "best_opponent_id": turns[1],
        }
        self._call("POST", f"{url}/bull-throw", throw, auth=auth)
        self._call(
            "PUT",
            f"/mobile/bets/{match['id']}",
            {"side": 1, "amount": 1},
            auth=self.guests[0].auth,
            status=409,
        )
        self._call("POST", f"{url}/start", auth=auth)
        winner = self._play_legs(match, sides, starts, turns, auth)

        assert self._get(url)["winner_id"] in sides[winner]
        for index, side in enumerate(sides):
            for pid in side:
                player = self.players[pid]
                player.wins += index == winner
                player.losses += index != winner
                if kind == "vorrunde":
                    player.preliminary_wins += index == winner
        stake = SYSTEM_STAKES[kind]
        stakes = [
            (self.players[pid], index, stake)
            for index, side in enumerate(sides)
            for pid in side
        ]
        self._settle([*stakes, *bets], winner, len(in_match) * stake)

    def _play_legs(
        self,
        match: dict,
        sides: list[list[int]],
        starts: list[int],
        turns: list[int],
        auth: dict | None,
    ) -> int:
        """Play until the match is decided; returns the index of the winning side."""
        kind, url = match["round_type"], f"/matches/{match['id']}"
        is_bad_day = self.rng.random() < BAD_DAY_RATE
        legs = [0, 0]
        known_visits = 0
        while True:
            remaining, visits = list(starts), [0, 0]
            leg = sum(legs)
            while min(remaining) > 0:
                pid = turns[(leg + sum(visits)) % len(turns)]
                side = 0 if pid in sides[0] else 1
                limit = {"vorrunde": 15, "ko": 25, "lightning": 0}[kind]
                single_out = visits[side] >= limit
                state = self._get(f"{url}/state")
                assert {
                    "current_player_id": pid,
                    "remaining_p1": remaining[0],
                    "remaining_p2": remaining[1],
                    "legs_p1": legs[0],
                    "legs_p2": legs[1],
                    "single_out_mode": single_out,
                    "total_visits": known_visits,
                }.items() <= state.items(), (state, pid, remaining, legs, single_out)

                player = self.players[pid]
                before = remaining[side]
                skill = 0 if is_bad_day else player.skill
                visit = throw_visit(self.rng, skill, before, single_out)
                body = visit_body(pid, visit.darts, known_visits)
                result = self._call("POST", f"{url}/visits", body, auth=auth)
                self._check_visit(kind, visit, result)
                if self.rng.random() < (0.2 if visit.after == 0 else 0.02):
                    # A typo: the visit is taken back and thrown again.
                    self._call(
                        "DELETE",
                        f"{url}/visits/last?known_visits={known_visits + 1}",
                        auth=auth,
                    )
                    continue

                known_visits += 1
                visits[side] += 1
                remaining[side] = visit.after
                self._count(player, kind, visit)
            winner = remaining.index(0)
            legs[winner] += 1
            assert result["leg_finished"]
            assert result["match_finished"] == (legs[winner] == match["legs_to_win"])
            if result["match_finished"]:
                return winner

    def _check_visit(self, kind: str, visit: Visit, result: dict) -> None:
        assert (result["total"], result["is_bust"], result["remaining_after"]) == (
            visit.total,
            visit.is_bust,
            visit.after,
        ), visit
        events = result["special_events"]
        expected = visit_events(visit)
        assert {e["event_type"]: e["count"] for e in events} == expected, visit
        factor = 1 if kind == "vorrunde" else 0
        for event in events:
            value = BONUS[event["event_type"]] * event["count"] * factor
            assert event["bonus_value"] == value, visit

    @staticmethod
    def _count(player: Person, kind: str, visit: Visit) -> None:
        events = visit_events(visit)
        player.events.update(events)
        if not visit.is_bust:
            player.totals.append(visit.total)
        if kind == "vorrunde":
            player.bonus += sum(BONUS[name] * n for name, n in events.items())
            if not visit.is_bust:
                player.preliminary_totals.append(visit.total)

    # Bets

    def _stake(self, person: Person) -> int:
        """Mostly small, sometimes everything; 0 if the person is broke."""
        # The app rounds every payout to whole cents.
        available = max(0, int((person.cents - person.payouts) / 100))
        if self.rng.random() < 0.05:
            return available
        return min(available, self.rng.randint(1, 200))

    def _bet_on_match(
        self, match_id: int, in_match: set[int]
    ) -> list[tuple[Person, int, int]]:
        bettors = [p for p in self.everybody if p.id not in in_match]
        url = f"/mobile/bets/{match_id}"
        bets = []
        for person in self.rng.sample(bettors, self.rng.randint(0, 4)):
            amount = self._stake(person)
            if amount == 0:
                continue
            side = self.rng.randint(0, 1)
            too_much = {"side": 1, "amount": int(person.cents / 100) + 2}
            self._call("PUT", url, too_much, auth=person.auth, status=400)
            self._call("PUT", url, {"side": 1, "amount": 1}, auth=person.auth)
            body = {"side": side + 1, "amount": amount}  # replaces the first bet
            self._call("PUT", url, body, auth=person.auth)
            bets.append((person, side, amount))
        own = self.players[min(in_match)]
        self._call("PUT", url, {"side": 1, "amount": 1}, auth=own.auth, status=403)
        return bets

    def _settle(
        self, stakes: list[tuple[Person, int, int]], winner: int, system_money: int
    ) -> None:
        """Split the pot among the winning stakes; the system stakes are a gift."""
        pot = sum(amount for *_, amount in stakes)
        winning = sum(amount for _, pick, amount in stakes if pick == winner)
        self.system_money += system_money
        # The bets of the people come after the system stakes in the list.
        for person, pick, amount in stakes:
            if system_money > 0:
                system_money -= amount
            else:
                person.cents -= amount * 100
            if pick == winner:
                person.cents += Fraction(pot * 100 * amount, winning)
                person.payouts += 1

    # The Rumble

    def _bet_on_rumble(self) -> None:
        state = self._get(f"{self.url}/rumble")
        order = [p["player_id"] for p in state["players"]]
        assert sorted(order) == sorted(set(self.players) - set(self.finalists))
        self.rumble_id = state["rumble_id"]
        self.rumble_bets = []
        for person in self.everybody:
            amount = self._stake(person)
            if amount == 0 or self.rng.random() < 0.3:
                continue
            body = {"pick_id": self.rng.choice(order), "amount": amount}
            url = f"/mobile/rumbles/{self.rumble_id}/bet"
            self._call("PUT", url, body, auth=person.auth)
            self.rumble_bets.append((person, body["pick_id"], amount))
            # Not available for the final any more; the payout follows in _settle().
            person.cents -= amount * 100

    def _play_rumble(self) -> None:
        url = f"/rumbles/{self.rumble_id}"
        state = self._call("POST", f"{url}/start")
        late_bet = {"pick_id": state["players"][0]["player_id"], "amount": 1}
        bet_url = f"/mobile{url}/bet"
        self._call("PUT", bet_url, late_bet, auth=self.guests[0].auth, status=409)
        while state["status"] != "finished":
            assert state["total_visits"] < 3000, "the Rumble does not end"
            state = self._play_rumble_visit(url, state)
        still_in = [p for p in state["players"] if p["out_position"] is None]
        assert [p["player_id"] for p in still_in] == [state["winner_id"]]
        self.rumble_winner = state["winner_id"]

        ids = [p["player_id"] for p in state["players"]]
        stakes = [(self.players[pid], pid, 10) for pid in ids]
        for person, _, amount in self.rumble_bets:
            person.cents += amount * 100  # taken again by _settle()
        self._settle([*stakes, *self.rumble_bets], self.rumble_winner, len(stakes) * 10)

    def _play_rumble_visit(self, url: str, state: dict) -> dict:
        pid = state["current_player_id"]
        thrower = next(p for p in state["players"] if p["player_id"] == pid)
        player = self.players[pid]
        in_finish_mode = thrower["target"] is not None
        if in_finish_mode:
            remaining = thrower["remaining"]
            darts = throw_visit(self.rng, player.skill, remaining, False).darts
        else:
            aim = Throw("triple", 20)
            darts = tuple(_throw_dart(self.rng, player.skill, aim) for _ in range(3))
        body = visit_body(pid, darts, state["total_visits"])
        result = self._call("POST", f"{url}/visits", body)
        for event in result["special_events"]:
            player.events[event["event_type"]] += event["count"]
        if not in_finish_mode:
            total = sum(dart.score for dart in darts)
            expected = total if total > state["hurdle"] else None
            assert result["new_target"] == expected
        assert bool(result["eliminated_ids"]) == result["is_checkout"]
        assert pid not in result["eliminated_ids"]
        return self._get(f"{url}/state")

    # Result

    def _check_result(self) -> None:
        champion = self._get(f"{self.url}/ko/bracket")["final"]["winner_id"]
        results = {
            pid: self._get("/mobile/me", player.auth)
            for pid, player in self.players.items()
        }
        assert results[champion]["ko_standing"] == "Turniersieg"
        runner_up = next(pid for pid in self.finalists if pid != champion)
        assert results[runner_up]["ko_standing"] == "Platz 2"
        winners = [pid for pid, me in results.items() if me["is_rumble_winner"]]
        assert winners == [self.rumble_winner]

        stats = self._get("/mobile/stats", self.guests[0].auth)["players"]
        assert {entry["player_id"] for entry in stats} == set(self.players)
        for entry in stats:
            player = self.players[entry["player_id"]]
            assert (entry["wins"], entry["losses"]) == (player.wins, player.losses)
            average = sum(player.totals) / len(player.totals)
            assert abs(entry["avg_score"] - average) < 1e-6
            assert +Counter(entry["event_counts"]) == player.events
            assert entry["bonus_points"] == player.bonus
        self._check_money()

    def _check_money(self) -> None:
        board = self._get(f"{self.url}/betting")["leaderboard"]
        totals = {entry["player_id"]: entry["total"] for entry in board}
        for person in self.everybody:
            mine = self._get("/mobile/betting", person.auth)
            assert mine["open_stakes"] == 0
            assert mine["available"] == totals.get(person.id, 1000.0)
            # Every payout may be rounded by less than one cent.
            difference = abs(round(mine["available"] * 100) - person.cents)
            assert difference <= person.payouts, person.name
            assert mine["available"] >= 0
        # No cent appears or gets lost.
        expected = 1000 * len(totals) + self.system_money
        assert round(sum(totals.values()) * 100) == expected * 100
        assert [e["total"] for e in board] == sorted(totals.values(), reverse=True)
