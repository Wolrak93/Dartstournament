"""WS /ws/camera: who gets the darts, and when."""

from __future__ import annotations

import asyncio
import json
from contextlib import ExitStack
from itertools import count

import pytest
from anyio import WouldBlock, fail_after
from anyio.from_thread import start_blocking_portal
from fastapi import WebSocketDisconnect
from fastapi.testclient import TestClient

import app.routers.ws as ws_router
import app.services.camera as camera_service
from app.main import app
from app.services.camera import CameraService


class NoProgram:
    """Instead of the camera program: notes its commands, the test sends messages."""

    def __init__(self, on_message, on_exit, _command) -> None:
        self.on_message = on_message
        self.on_exit = on_exit
        self.commands: list[str] = []

    def start(self) -> None:
        pass

    def send(self, command: dict) -> None:
        self.commands.append(command["cmd"])

    def stop(self) -> None:
        pass


@pytest.fixture
def service(monkeypatch) -> CameraService:
    monkeypatch.setattr(camera_service, "CameraProcess", NoProgram)
    service = CameraService()
    monkeypatch.setattr(ws_router, "camera", service)
    return service


class Cameras:
    """The service as seen from the thread of the test."""

    def __init__(self, service: CameraService, portal) -> None:
        self.service = service
        self.call = portal.call

    def send(self, *messages: dict) -> None:
        for message in messages:
            self.call(self.service._process.on_message, message)

    def crash(self) -> None:
        self.call(self.service._process.on_exit)

    def switch(self, enabled: bool) -> None:
        self.service._settings.enabled = enabled
        self.call(self.service._resume)

    def stop(self) -> None:
        self.call(self.service.stop)

    @property
    def commands(self) -> list[str]:
        return self.service._process.commands


@pytest.fixture
def portal():
    # One event loop for all connections, as in the running app
    with start_blocking_portal() as portal:
        yield portal


@pytest.fixture
def client(portal) -> TestClient:
    client = TestClient(app)
    client.portal = portal
    return client


@pytest.fixture
def cameras(service, portal):
    cameras = Cameras(service, portal)
    cameras.switch(True)
    cameras.send({"type": "empty"}, state("ready"))
    yield cameras
    cameras.stop()


def state(name: str) -> dict:
    return {"type": "state", "state": name, "cameras": []}


def dart(field: str, sure: bool = True) -> dict:
    return {"type": "dart", "field": field, "sure": sure, "neighbours": ["5"]}


class Device:
    """A connection to /ws/camera. The client stays the same after a reconnect.

    Uses private parts of Starlette's test client: its public receive() blocks until
    there is a message, so a test could neither read all news that are there nor find
    out that there are none.
    """

    def __init__(self, ws, client: str) -> None:
        self._ws = ws
        self._client = client
        self._received: list[dict] = []

    def send(self, message: dict | str | bytes) -> None:
        """Returns when the backend has dealt with the message."""
        for data in (message, {"type": "ping"}):
            if isinstance(data, dict):
                data = json.dumps(data)
            kind = "text" if isinstance(data, str) else "bytes"
            self._ws.send({"type": "websocket.receive", kind: data})
        self._ws.portal.call(self._read_until_pong)

    async def _read_until_pong(self) -> None:
        with fail_after(5):
            while True:
                message = json.loads((await self._ws._send_rx.receive())["text"])
                if message == {"type": "pong"}:
                    return
                self._received.append(message)

    async def _read_all(self) -> None:
        for _ in range(20):  # the other tasks of the event loop go on
            await asyncio.sleep(0)
        while True:
            try:
                message = self._ws._send_rx.receive_nowait()
            except WouldBlock:
                return
            self._received.append(json.loads(message["text"]))

    def close(self) -> None:
        self._ws.close()
        self._ws.portal.call(self._read_all)

    def enter(self, opened: bool = True, **values) -> None:
        self.send(entry(self._client, opened, **values))

    def remove(self, dart_id: int) -> None:
        self.send({"type": "remove", "dart": dart_id})

    def news(self) -> list[dict]:
        """All messages since the last call."""
        self._ws.portal.call(self._read_all)
        received, self._received = self._received, []
        assert {message["type"] for message in received} <= {"camera"}
        return [message["data"] for message in received]

    def sees(self) -> tuple[str, int | None, list[str]]:
        """State, visit and fields of the newest message. It must be a new one."""
        data = self.news()[-1]
        return data["state"], data["visit"], [d["field"] for d in data["darts"]]


def entry(client: str, opened: bool = True, **values) -> dict:
    message = {"type": "entry", "client": client, "opened": opened}
    return {**message, "game": "match:1", "leg": 1, "visit": 0, **values}


@pytest.fixture
def connect(client):
    """Connects a device. The test may close the connection itself."""
    with ExitStack() as stack:

        def connect(name: str = "phone") -> Device:
            ws = stack.enter_context(client.websocket_connect("/ws/camera"))
            return Device(ws, name)

        yield connect


ELSEWHERE = ("elsewhere", None, [])


# ---- state and darts ----


def test_state_without_cameras(service, connect):
    phone = connect()
    nobody = {"game": None, "leg": None, "visit": None, "darts": []}
    assert phone.news() == [{"state": "off", **nobody}]
    phone.enter()
    entered = {"game": "match:1", "leg": 1, "visit": 0, "darts": []}
    assert phone.news() == [{"state": "off", **entered}]


def test_open_throw_confirm_correct(cameras, connect):
    phone = connect()
    assert phone.sees() == ("ready", None, [])
    phone.enter()
    assert phone.sees() == ("ready", 0, [])
    cameras.send(dart("T20"), dart("5", sure=False))
    data = phone.news()[-1]
    first = data["darts"][0]["id"]
    assert data == {
        "state": "ready",
        "game": "match:1",
        "leg": 1,
        "visit": 0,
        "darts": [
            {"id": first, "field": "T20", "sure": True, "neighbours": ["5"]},
            {"id": first + 1, "field": "5", "sure": False, "neighbours": ["5"]},
        ],
    }
    cameras.send({"type": "empty"}, dart("19"))
    assert phone.sees() == ("ready", 0, ["T20", "5"])
    phone.enter(opened=False, visit=1)
    assert phone.sees() == ("ready", 1, ["19"])
    phone.enter(opened=False, visit=0)
    assert phone.sees() == ("ready", 0, ["T20", "5"])


def test_removed_dart_is_gone_for_a_page_loaded_again(cameras, connect):
    phone = connect()
    phone.enter()
    cameras.send(dart("1"), dart("T20"))
    phone.remove(phone.news()[-1]["darts"][0]["id"])
    assert phone.sees() == ("ready", 0, ["T20"])
    reloaded = connect("phone after the reload")
    reloaded.enter()
    assert reloaded.sees() == ("ready", 0, ["T20"])


def test_same_entry_is_answered_again(cameras, connect):
    phone = connect()
    phone.enter()
    cameras.send(dart("T20"))
    phone.news()
    phone.enter(opened=False)
    assert phone.sees() == ("ready", 0, ["T20"])


def test_ids_differ_after_a_restart_of_the_backend(monkeypatch):
    """The entry remembers the ids it has already seen."""
    times = count(1_800_000_000_000_000_000, 1_000_000_000)
    monkeypatch.setattr(camera_service.time, "time_ns", lambda: next(times))
    ids = set()
    for _ in range(2):
        service = CameraService()
        service._on_message({"type": "empty"})
        service._on_message(state("ready"))
        service.enter("phone", True, "match:1", 1, 0)
        service._on_message(dart("T20"))
        ids.add(service.entry_view("phone")["darts"][0]["id"])
    assert len(ids) == 2


# ---- changes that do not come from the entry ----


def test_every_client_gets_every_change_of_the_state(cameras, connect):
    devices = [connect("phone"), connect("screen"), connect("without entry")]
    devices[1].enter()
    devices[0].enter()
    for device in devices:
        device.news()
    cameras.send(state("no_picture"))
    views = [device.sees() for device in devices]
    assert views == [("no_picture", 0, []), ELSEWHERE, ("no_picture", None, [])]


def test_switch_setup_and_end_reach_the_clients(cameras, connect):
    phone = connect()
    phone.enter()
    cameras.send(dart("T20"))
    phone.news()
    cameras.call(cameras.service.choose)
    assert phone.sees() == ("off", 0, ["T20"])
    cameras.call(cameras.service.end_setup)
    assert phone.sees() == ("starting", 0, ["T20"])
    cameras.switch(False)
    assert phone.sees() == ("off", 0, ["T20"])
    cameras.switch(True)
    assert phone.sees() == ("starting", 0, ["T20"])
    cameras.stop()
    assert phone.sees() == ("off", 0, ["T20"])


def test_crashes_reach_the_clients(cameras, connect):
    phone = connect()
    phone.enter()
    phone.news()
    for _ in range(camera_service.MAX_RESTARTS):
        cameras.crash()
        assert phone.sees() == ("starting", 0, [])
        cameras.call(cameras.service._restart.cancel)
        cameras.call(cameras.service._launch)
    cameras.crash()
    assert phone.sees() == ("stopped", 0, [])


def test_after_a_crash_the_visit_gets_no_more_darts(cameras, connect):
    phone = connect()
    phone.enter()
    cameras.send(dart("T20"))
    cameras.crash()
    cameras.call(cameras.service._restart.cancel)
    cameras.call(cameras.service._launch)
    cameras.send(state("ready"), dart("1"), {"type": "empty"}, dart("5"))
    assert phone.sees() == ("ready", 0, ["T20"])
    phone.enter(opened=False, visit=1)
    assert phone.sees() == ("ready", 1, ["5"])


def test_late_dart_of_the_last_detection_does_not_count(cameras, connect):
    phone = connect()
    phone.enter()
    cameras.switch(True)
    cameras.send({"type": "empty"}, dart("1"), state("ready"), dart("T20"))
    assert phone.sees() == ("ready", 0, ["T20"])


def test_game_goes_on_while_the_cameras_are_off(cameras, connect):
    phone = connect()
    phone.enter()
    cameras.send(dart("T20"), {"type": "empty"}, dart("5"))
    cameras.switch(False)
    phone.news()
    phone.enter(opened=False, visit=1)
    phone.enter(opened=False, visit=2)
    cameras.switch(True)
    cameras.send({"type": "empty"}, state("ready"), dart("19"))
    assert phone.sees() == ("ready", 2, ["19"])
    phone.enter(opened=False, visit=1)
    assert phone.sees() == ("ready", 1, ["5"])


def test_darts_of_the_status_do_not_depend_on_the_visits(cameras):
    cameras.send(dart("T20"))
    shown = {"field": "T20", "sure": True, "neighbours": ["5"]}
    assert cameras.service.darts == [shown]


# ---- owner ----


def test_the_entry_opened_last_gets_the_darts(cameras, connect):
    phone, screen = connect("phone"), connect("screen")
    phone.enter()
    cameras.send(dart("T20"))
    screen.enter()  # takes over in the same visit
    assert screen.sees() == ("ready", 0, ["T20"])
    assert phone.sees() == ELSEWHERE
    cameras.send(dart("5"))
    assert screen.sees() == ("ready", 0, ["T20", "5"])
    assert phone.sees() == ELSEWHERE
    phone.enter()  # and gives back
    assert phone.sees() == ("ready", 0, ["T20", "5"])
    assert screen.sees() == ELSEWHERE


def test_two_devices_take_over_from_each_other(cameras, connect):
    devices = [connect("phone"), connect("screen")]
    for visit in range(4):
        device, other = devices[visit % 2], devices[1 - visit % 2]
        device.enter(visit=visit)
        cameras.send({"type": "empty"}, dart(str(visit + 1)))
        assert device.sees() == ("ready", visit, [str(visit + 1)])
        # The other one goes on with the same match, but no longer gets the darts
        other.enter(opened=False, visit=visit)
        assert other.sees() == ELSEWHERE


@pytest.mark.parametrize("opened", [False, True])
def test_visits_confirmed_without_the_cameras_get_no_darts(cameras, connect, opened):
    """During an outage, or by another device before it was taken over."""
    phone, screen = connect("phone"), connect("screen")
    phone.enter()
    cameras.send(dart("1"), {"type": "empty"}, dart("2"), {"type": "empty"}, dart("3"))
    device = screen if opened else phone
    device.enter(opened=opened, visit=2)
    assert device.sees() == ("ready", 2, [])
    cameras.send(dart("4"), {"type": "empty"}, dart("5"))
    assert device.sees() == ("ready", 2, ["5"])
    device.enter(opened=False, visit=1)
    assert device.sees() == ("ready", 1, [])


def test_quickmatch_jumps_over_the_visit_of_the_computer(cameras, connect):
    screen = connect("screen")
    screen.enter(game="quickmatch:a")
    cameras.send(dart("1"), {"type": "empty"}, dart("2"))
    screen.enter(game="quickmatch:a", visit=2)
    assert screen.sees() == ("ready", 2, ["2"])
    screen.enter(opened=False, game="quickmatch:a", visit=0)
    assert screen.sees() == ("ready", 0, ["1"])


def test_without_cameras_nobody_is_told_of_the_other_device(cameras, connect):
    phone, screen = connect("phone"), connect("screen")
    phone.enter()
    screen.enter()
    assert phone.sees() == ELSEWHERE
    cameras.switch(False)
    assert phone.sees() == ("off", None, [])
    assert screen.sees() == ("off", 0, [])
    phone.enter(opened=False)
    assert phone.sees() == ("off", None, [])
    cameras.switch(True)
    assert phone.sees() == ELSEWHERE
    assert screen.sees() == ("starting", 0, [])


def test_a_device_that_is_not_the_owner_changes_nothing(cameras, connect):
    phone, screen = connect("phone"), connect("screen")
    phone.enter()
    screen.enter(game="quickmatch:a", visit=3)
    cameras.send({"type": "empty"}, dart("T20"))
    dart_id = screen.news()[-1]["darts"][0]["id"]
    phone.news()
    phone.enter(opened=False, visit=1)
    assert phone.sees() == ELSEWHERE
    phone.remove(dart_id)
    phone.send({"type": "board_empty"})
    assert "board_empty" not in cameras.commands
    screen.enter(opened=False, game="quickmatch:a", visit=3)
    assert screen.sees() == ("ready", 3, ["T20"])


def test_a_connection_without_entry_changes_nothing(cameras, connect):
    phone, other = connect("phone"), connect("phone")
    phone.enter()
    cameras.send(dart("T20"))
    other.remove(phone.news()[-1]["darts"][0]["id"])
    other.send({"type": "board_empty"})
    assert "board_empty" not in cameras.commands
    phone.enter(opened=False)
    assert phone.sees() == ("ready", 0, ["T20"])
    assert other.sees() == ("ready", None, [])


def test_owner_reconnects(cameras, connect):
    """Also if the old connection is still open, as after a lost network."""
    phone, screen = connect("phone"), connect("screen")
    screen.enter()
    phone.enter()
    cameras.send(dart("T20"))
    again = connect("phone")
    again.enter(opened=False)
    assert again.sees() == ("ready", 0, ["T20"])
    assert screen.sees() == ELSEWHERE


def test_owner_disappears(cameras, connect):
    phone, screen = connect("phone"), connect("screen")
    screen.enter()
    phone.enter()
    cameras.send(dart("T20"))
    phone.close()
    cameras.send(dart("5"))
    screen.enter(opened=False)
    assert screen.sees() == ELSEWHERE
    screen.enter()
    assert screen.sees() == ("ready", 0, ["T20", "5"])


def test_after_a_restart_of_the_backend_the_first_device_gets_the_darts(
    cameras, connect
):
    phone, screen = connect("phone"), connect("screen")
    phone.enter(opened=False, visit=5)
    screen.enter(opened=False, visit=4)
    cameras.send({"type": "empty"}, dart("T20"))
    assert phone.sees() == ("ready", 5, ["T20"])
    assert screen.sees() == ELSEWHERE


def test_button_reaches_the_program(cameras, connect):
    phone = connect()
    phone.enter()
    phone.send({"type": "board_empty"})
    assert cameras.commands[-1] == "board_empty"


# ---- connection ----


@pytest.mark.parametrize(
    "message",
    [
        "no json",
        "",
        "[]",
        "null",
        "[" * 100_000,
        b"\xff\x00",
        {"type": "unknown"},
        {"client": "phone"},
        {"type": "entry"},
        entry("", visit=1),
        entry("p" * 101, visit=1),
        entry("phone", opened="yes", visit=1),
        entry("phone", visit=1, game=""),
        entry("phone", visit=1, game="g" * 101),
        entry("phone", visit=1, game=12),
        entry("phone", visit=-1),
        entry("phone", visit=10**9),
        entry("phone", visit=1.5),
        entry("phone", visit="1"),
        entry("phone", visit=True),
        entry("phone", visit=None),
        entry("phone", visit=1, leg=-1),
        entry("phone", visit=1, leg=10**9),
        {"type": "remove"},
        {"type": "remove", "dart": "1"},
        {"type": "remove", "dart": [1]},
    ],
    ids=lambda message: repr(message)[:60],
)
def test_malformed_message_is_ignored(cameras, connect, message):
    phone = connect()
    phone.enter()
    cameras.send(dart("T20"))
    phone.news()
    phone.send(message)
    assert phone.news() == []
    phone.enter(opened=False)
    assert phone.sees() == ("ready", 0, ["T20"])


def test_closed_connections_are_forgotten(cameras, connect):
    phone, screen = connect("phone"), connect("screen")
    phone.close()
    cameras.send(state("no_picture"))
    assert screen.sees() == ("no_picture", None, [])
    screen.close()
    assert cameras.service.clients == set()


class SlowSocket:
    """A client that does not read, until it is told to."""

    closed_with: int | None = None

    def __init__(self) -> None:
        self.reads = asyncio.Event()
        self.incoming: asyncio.Queue[dict] = asyncio.Queue()
        self.sent: list[dict] = []

    async def accept(self) -> None:
        pass

    async def receive(self) -> dict:
        return await self.incoming.get()

    async def send_json(self, message: dict) -> None:
        await self.reads.wait()
        self.sent.append(message["data"])

    async def close(self, code: int) -> None:
        self.closed_with = code
        self.incoming.put_nowait({"type": "websocket.disconnect", "code": code})


async def test_slow_client_delays_nobody_and_gets_the_newest_state(service):
    slow, normal = SlowSocket(), SlowSocket()
    normal.reads.set()
    handlers = [asyncio.create_task(ws_router.ws_camera(s)) for s in (slow, normal)]

    async def settle() -> None:
        for _ in range(20):
            await asyncio.sleep(0)

    await settle()
    names = [f"state {number}" for number in range(50)]
    for name in names:
        service._on_message(state(name))
        await settle()
    assert [data["state"] for data in normal.sent] == ["off", *names]
    assert slow.sent == []
    slow.reads.set()
    await settle()
    assert [data["state"] for data in slow.sent] == ["off", names[-1]]
    for socket in (slow, normal):
        socket.incoming.put_nowait({"type": "websocket.disconnect", "code": 1006})
    async with asyncio.timeout(5):
        await asyncio.gather(*handlers)


async def test_an_error_in_the_news_ends_the_connection(service, monkeypatch, caplog):
    """Otherwise the device would wait for darts for ever. Now it connects again."""
    monkeypatch.setattr(service, "entry_view", lambda client: {}["state"])
    socket = SlowSocket()
    async with asyncio.timeout(5):
        await ws_router.ws_camera(socket)
    assert socket.closed_with == 1011
    assert "KeyError: 'state'" in caplog.text


@pytest.mark.parametrize("error", [WebSocketDisconnect(1006), RuntimeError("closed")])
async def test_a_lost_connection_is_no_error(service, caplog, error):
    class LostSocket(SlowSocket):
        async def send_json(self, message: dict) -> None:
            raise error

    async with asyncio.timeout(5):
        await ws_router.ws_camera(LostSocket())
    assert caplog.text == ""
