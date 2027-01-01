"""The quickmatch of the main screen, seen and controlled by the phones."""

from __future__ import annotations

import asyncio
import json
from concurrent.futures import Future, ThreadPoolExecutor
from contextlib import ExitStack

import pytest
from anyio import WouldBlock
from anyio.from_thread import start_blocking_portal
from fastapi import Header
from fastapi.testclient import TestClient

import app.routers.quickmatch_live as live_router
import app.routers.ws as ws_router
import app.services.quickmatch_live as live_service
from app.main import app
from app.models.player import Player
from app.routers.mobile import get_current_player
from app.services.quickmatch_live import QuickmatchLive

NAMES = {1: "Lars", 2: "Mike"}
MISS = {"value": 0, "band": "miss"}
VISIT = [{"value": 60, "band": "triple"}, {"value": 5, "band": "single"}, MISS]
T20 = {"label": "T20", "value": 60}


def state(match: str = "a", total_visits: int = 0, **values) -> dict:
    def side(name: str, player_id: int | None) -> dict:
        return {"kind": "human", "name": name, "player_id": player_id}

    return {
        "match": match,
        "rematch_of": None,
        "status": "playing",
        "total_visits": total_visits,
        "leg": 1,
        "sides": [side("Lars", 1), side("Gast", None)],
        "current": total_visits % 2,
        "remaining": [301, 301],
        "legs": [0, 0],
        "sets": [0, 0],
        "legs_to_win": 1,
        "sets_to_win": 1,
        "single_out": False,
        "can_undo": total_visits > 0,
        "winner": None,
        "computer_darts": [],
        **values,
    }


class Connection:
    """Reads without blocking, with private parts of Starlette's test client."""

    def __init__(self, ws) -> None:
        self._ws = ws

    async def _settle(self) -> None:
        for _ in range(30):  # the other tasks of the event loop go on
            await asyncio.sleep(0)

    def send(self, message: dict | str) -> None:
        text = message if isinstance(message, str) else json.dumps(message)
        self._ws.send_text(text)
        self._ws.portal.call(self._settle)

    def news(self) -> list[dict]:
        """All messages since the last call."""

        async def read() -> list[dict]:
            await self._settle()
            messages = []
            while True:
                try:
                    message = self._ws._send_rx.receive_nowait()
                except WouldBlock:
                    return messages
                messages.append(json.loads(message["text"]))

        return self._ws.portal.call(read)

    def close(self) -> None:
        self._ws.close()
        self._ws.portal.call(self._settle)


class MainScreen(Connection):
    def publish(self, *args, **values) -> None:
        self.send({"type": "state", "state": state(*args, **values)})

    def control(self) -> tuple[str | None, list[str]]:
        """Controller and darts of the newest message. It must be a new one."""
        message = [m for m in self.news() if m["type"] == "control"][-1]
        return message["controller"], [dart["label"] for dart in message["darts"]]

    def next_action(self) -> dict:
        while True:
            message = self._ws.receive_json()
            if message["type"] == "action":
                return message

    def answer(self, action_id: int, done: bool = True) -> None:
        self.send({"type": "answer", "id": action_id, "done": done})


class Phone:
    def __init__(self, client: TestClient, pool: ThreadPoolExecutor, player_id: int):
        self._client = client
        self._pool = pool
        self._headers = {"X-Player": str(player_id)}

    def _send(self, method: str, path: str = "", body: dict | None = None):
        url = f"/mobile/quickmatch{path}"
        return self._client.request(method, url, headers=self._headers, json=body)

    def sees(self) -> dict | None:
        return self._send("GET").json()["quickmatch"]

    def claim(self):
        return self._send("PUT", "/control")

    def release(self):
        return self._send("DELETE", "/control")

    def show(self, *darts: dict, match: str = "a", total_visits: int = 0):
        body = {"match": match, "total_visits": total_visits, "darts": list(darts)}
        return self._send("POST", "/darts", body)

    def act(self, action: str = "visit", match: str = "a", total_visits: int = 0):
        darts = VISIT if action == "visit" else []
        body = {"match": match, "total_visits": total_visits, "action": action}
        return self._send("POST", "/actions", {**body, "darts": darts})

    def start_act(self, *args, **values) -> Future:
        """The answer needs the main screen, that is the thread of the test."""
        return self._pool.submit(self.act, *args, **values)


@pytest.fixture
def client(monkeypatch):
    service = QuickmatchLive()
    monkeypatch.setattr(ws_router, "quickmatch_live", service)
    monkeypatch.setattr(live_router, "quickmatch_live", service)
    monkeypatch.setattr(live_service, "HOST_GRACE_S", 0.05)

    def player(x_player: int = Header()) -> Player:
        return Player(id=x_player, name=NAMES[x_player])

    app.dependency_overrides[get_current_player] = player
    with start_blocking_portal() as portal:
        client = TestClient(app)
        client.portal = portal
        yield client
    app.dependency_overrides.pop(get_current_player)


@pytest.fixture
def connect(client):
    with ExitStack() as connections:

        def _connect(kind: type[Connection], path: str) -> Connection:
            url = f"/ws/quickmatch/{path}"
            return kind(connections.enter_context(client.websocket_connect(url)))

        yield _connect


@pytest.fixture
def open_main_screen(connect):
    return lambda: connect(MainScreen, "host")


@pytest.fixture
def main(open_main_screen) -> MainScreen:
    main = open_main_screen()
    main.publish()
    return main


@pytest.fixture
def phones(client):
    with ThreadPoolExecutor() as pool:
        yield [Phone(client, pool, player_id) for player_id in NAMES]


@pytest.fixture
def lars(phones) -> Phone:
    return phones[0]


@pytest.fixture
def mike(phones) -> Phone:
    return phones[1]


def code(response) -> tuple[int, str]:
    return response.status_code, response.json()["code"]


def wait_until_closed(client) -> None:
    client.portal.call(asyncio.sleep, 0.15)


def test_needs_a_login(client):
    app.dependency_overrides.pop(get_current_player)
    for method, path in [
        ("GET", ""),
        ("PUT", "/control"),
        ("DELETE", "/control"),
        ("POST", "/darts"),
        ("POST", "/actions"),
    ]:
        response = client.request(method, f"/mobile/quickmatch{path}")
        assert response.status_code in (401, 403)
    app.dependency_overrides[get_current_player] = None


def test_without_a_quickmatch(open_main_screen, lars):
    assert lars.sees() is None
    assert code(lars.claim()) == (409, "not_open")
    assert code(lars.act()) == (403, "not_controller")
    main = open_main_screen()  # has not published anything yet
    assert lars.sees() is None
    assert main.news() == []


def test_shows_the_state_of_the_main_screen(main, lars):
    extra = {"is_open": True, "controller_id": None, "controller_name": None}
    assert lars.sees() == {**state(), **extra}
    main.publish(total_visits=1, remaining=[241, 301])
    assert lars.sees()["remaining"] == [241, 301]


def test_phone_hears_of_every_change(connect, main, lars):
    phone = connect(Connection, "live")
    update = [{"type": "quickmatch_update"}]
    assert phone.news() == update  # on connect
    main.publish(total_visits=1)
    assert phone.news() == update
    lars.claim()
    assert phone.news() == update
    lars.claim()  # nothing new
    assert phone.news() == []
    lars.release()
    assert phone.news() == update


class TestControl:
    def test_one_phone_at_a_time(self, main, lars, mike):
        assert main.control() == (None, [])
        assert lars.claim().status_code == 204
        assert main.control() == ("Lars", [])
        assert lars.sees()["controller_id"] == 1
        mike.claim()
        assert main.control() == ("Mike", [])
        assert code(lars.act()) == (403, "not_controller")
        assert code(lars.show(T20)) == (403, "not_controller")

    def test_only_the_controller_hands_back(self, main, lars, mike):
        lars.claim()
        mike.release()
        assert main.control() == ("Lars", [])
        lars.release()
        assert main.control() == (None, [])

    def test_main_screen_takes_over(self, main, lars):
        lars.claim()
        main.send({"type": "take_over"})
        assert main.control() == (None, [])
        assert lars.sees()["controller_id"] is None

    def test_rematch_keeps_it_but_a_new_match_does_not(self, main, lars):
        lars.claim()
        main.publish("b", rematch_of="a", status="versus")
        assert lars.sees()["controller_name"] == "Lars"
        main.publish("c", rematch_of="x")
        assert main.control() == (None, [])
        assert lars.sees()["controller_id"] is None


class TestPendingDarts:
    def test_are_shown_until_the_visit_changes(self, main, open_main_screen, lars):
        lars.claim()
        assert lars.show(T20).status_code == 204
        assert main.control() == ("Lars", ["T20"])
        reloaded = open_main_screen()
        reloaded.publish()
        assert reloaded.control() == ("Lars", ["T20"])
        reloaded.publish(total_visits=1)
        again = open_main_screen()
        again.publish(total_visits=1)
        assert again.control() == ("Lars", [])

    def test_of_an_earlier_visit_are_refused(self, main, lars):
        lars.claim()
        main.publish(total_visits=1)
        assert code(lars.show(T20)) == (409, "stale_visit")
        assert main.control() == ("Lars", [])

    def test_do_not_come_back_after_a_correction(self, main, lars):
        lars.claim()
        lars.show(T20)
        main.publish(total_visits=1)
        assert main.control() == ("Lars", [])
        main.publish(total_visits=0)
        assert main.news() == []

    def test_end_with_the_control(self, main, lars, mike):
        lars.claim()
        lars.show(T20)
        mike.claim()
        assert main.control() == ("Mike", [])


class TestActions:
    def test_is_answered_by_the_main_screen(self, main, lars):
        lars.claim()
        answer = lars.start_act()
        action = main.next_action()
        assert action == {
            "type": "action",
            "id": action["id"],
            "match": "a",
            "total_visits": 0,
            "action": "visit",
            "darts": VISIT,
        }
        assert not answer.done()
        main.publish(total_visits=1)
        main.answer(action["id"])
        assert answer.result(5).status_code == 204
        # The same request again must not count twice
        assert code(lars.act()) == (409, "stale_visit")
        assert [m["type"] for m in main.news()] == []

    @pytest.mark.parametrize("name", ["undo", "next_leg", "rematch"])
    def test_other_actions_have_no_darts(self, main, lars, name):
        lars.claim()
        answer = lars.start_act(name)
        action = main.next_action()
        assert (action["action"], action["darts"]) == (name, [])
        main.answer(action["id"])
        assert answer.result(5).status_code == 204

    def test_refused_by_the_main_screen(self, main, lars):
        lars.claim()
        answer = lars.start_act("next_leg")
        main.answer(main.next_action()["id"], done=False)
        assert code(answer.result(5)) == (409, "stale_visit")

    def test_of_another_match_is_refused(self, main, lars):
        lars.claim()
        assert code(lars.act(match="b")) == (409, "stale_visit")

    def test_no_answer(self, main, lars, monkeypatch):
        monkeypatch.setattr(live_service, "ANSWER_TIMEOUT_S", 0.05)
        lars.claim()
        answer = lars.start_act()
        action = main.next_action()
        assert code(answer.result(5)) == (503, "no_answer")
        main.answer(action["id"])  # too late, but harmless
        assert lars.sees() is not None

    def test_main_screen_is_closed_meanwhile(self, main, lars):
        lars.claim()
        answer = lars.start_act()
        main.next_action()
        main.close()
        assert code(answer.result(2)) == (503, "no_answer")
        assert code(lars.act()) == (503, "no_answer")  # perhaps only a reload

    @pytest.mark.parametrize(
        "change",
        [
            {"darts": VISIT[:2]},
            {"action": "undo"},
            {"action": "finish", "darts": []},
            {"darts": [*VISIT[:2], {"value": 61, "band": "triple"}]},
            {"darts": [*VISIT[:2], {"value": 1, "band": "wire"}]},
        ],
    )
    def test_invalid(self, client, main, lars, change):
        lars.claim()
        body = {"match": "a", "total_visits": 0, "action": "visit", "darts": VISIT}
        response = client.post(
            "/mobile/quickmatch/actions",
            json={**body, **change},
            headers={"X-Player": "1"},
        )
        assert response.status_code == 422


class TestConnectionOfTheMainScreen:
    def test_closed(self, client, connect, main, lars):
        lars.claim()
        phone = connect(Connection, "live")
        phone.news()
        main.close()
        assert lars.sees()["is_open"] is True  # perhaps only a reload
        wait_until_closed(client)
        assert phone.news() == [{"type": "quickmatch_update"}]
        assert lars.sees()["is_open"] is False
        assert code(lars.act()) == (409, "not_open")
        assert code(lars.claim()) == (409, "not_open")

    def test_reload_keeps_the_control(self, client, main, open_main_screen, lars):
        lars.claim()
        main.close()
        reloaded = open_main_screen()
        reloaded.publish()
        assert reloaded.control() == ("Lars", [])
        wait_until_closed(client)
        assert lars.sees()["is_open"] is True

    def test_goes_on_after_a_longer_break(self, client, main, open_main_screen, lars):
        lars.claim()
        main.close()
        wait_until_closed(client)
        open_main_screen().publish()
        view = lars.sees()
        assert (view["is_open"], view["controller_name"]) == (True, "Lars")

    def test_newest_one_counts(self, client, main, open_main_screen, lars):
        lars.claim()
        second = open_main_screen()
        second.publish()
        assert main.control() == (None, [])  # can be used without the phone
        main.publish(total_visits=5)
        main.send({"type": "take_over"})
        view = lars.sees()
        assert (view["total_visits"], view["controller_name"]) == (0, "Lars")
        answer = lars.start_act()
        action = second.next_action()
        main.answer(action["id"], done=False)
        second.answer(action["id"])
        assert answer.result(5).status_code == 204

        main.close()
        wait_until_closed(client)
        assert lars.sees()["is_open"] is True

    def test_replaced_one_goes_on_alone(self, main, open_main_screen, lars):
        second = open_main_screen()
        second.publish()
        second.close()
        main.publish(total_visits=1)
        assert lars.sees()["total_visits"] == 1

    @pytest.mark.parametrize(
        "message",
        [
            "no json",
            {"type": "unknown"},
            {"type": "state", "state": {**state(), "status": "paused"}},
            {"type": "state", "state": {**state(), "remaining": [301]}},
            {"type": "answer", "id": 99, "done": True},
        ],
    )
    def test_ignores_malformed_messages(self, main, lars, message):
        main.send(message)
        assert lars.sees()["status"] == "playing"
        main.publish(total_visits=1)
        assert lars.sees()["total_visits"] == 1
