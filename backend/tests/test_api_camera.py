"""Settings, setup and child process of the cameras. A script replaces the program."""

from __future__ import annotations

import asyncio
import json
import subprocess
import sys
import time
from collections.abc import Callable
from pathlib import Path

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

import app.database as database
import app.main as main
import app.routers.camera as camera_router
import app.services.camera as camera_service
import app.services.camera_process as camera_process
from app.database import Base
from app.main import app
from app.models.camera_settings import CameraSettings
from app.routers.admin import require_admin
from app.services.camera import CameraService
from app.services.camera_process import CameraProcess

BACKEND = Path(__file__).parent.parent
KIND = "0BDA:5844"
CLICKS = [[600, 100], [900, 500], [600, 600], [200, 300]]
NO_ANSWER = "Das Kamera-Programm antwortet nicht."

# Logs every command and answers it with the messages in answers.json. The messages
# "exit" and "sleep" end the script or keep it busy. "start" is the answer to the start.
FAKE_WORKER = """
import json, os, sys, time
from pathlib import Path

folder = Path(sys.argv[1])
run = None  # as the real program, it tells to which command the pictures belong

def log(entry):
    with open(folder / "log", "a") as file:
        file.write(json.dumps(entry) + "\\n")

def answer(cmd):
    for message in json.loads((folder / "answers.json").read_text()).get(cmd, []):
        if message == "exit":
            os._exit(1)
        if message == "sleep":
            time.sleep(60)
        elif message["type"] == "pictures":
            message["run"] = run
        print(json.dumps(message), flush=True)

log({"cmd": "start", "pid": os.getpid()})
answer("start")
for line in sys.stdin:
    command = json.loads(line)
    run = command.get("run", run)
    log(command)
    answer(command["cmd"])
log({"cmd": "end"})
"""


def state(name: str, cameras: int = 3) -> dict:
    infos = [
        {"index": i, "name": f"USB {i}", "number": i + 1, "ok": True}
        for i in range(cameras)
    ]
    return {"type": "state", "state": name, "cameras": infos}


def pictures(snapshot: bool, jpeg: str = "live") -> dict:
    shown = [
        {
            "index": i,
            "name": f"USB {i}",
            "kind": KIND,
            "jpeg": jpeg,
            "sharpness": 400.5,
        }
        for i in range(3)
    ]
    return {"type": "pictures", "snapshot": snapshot, "pictures": shown}


def params(camera: int) -> list[float]:
    return [camera + 0.5] * 10


def calibrated(camera: int, error: str | None = None) -> dict:
    result = {
        "params": params(camera),
        "size": [1280, 720],
        "deviation": 0.2,
        "jpeg": f"grid {camera}",
    }
    if error:
        result = dict.fromkeys(result)
    return {"type": "calibrated", "camera": camera, "error": error, **result}


def dart(field: str) -> dict:
    return {"type": "dart", "field": field, "sure": True, "neighbours": ["5"]}


EXPOSURES = {"type": "exposures", "exposures": [-5.0, -6.0, -7.0]}
NORMAL = {
    "detect": [state("starting", 0), state("ready")],
    "choose": [state("off"), pictures(False)],
    "align": [state("off"), pictures(False)],
    "off": [state("off", 0)],
    "lock_exposure": [EXPOSURES],
    "snapshot": [pictures(False), pictures(True, "snapshot")],
}
STORED = {
    "kinds": [KIND] * 3,
    "exposures": [-5.0, -6.0, -7.0],
    "calibrations": [{"size": [1280, 720], "params": params(i)} for i in range(3)],
}
DETECT = {"cmd": "detect", **STORED}


async def until(condition: Callable[[], object]) -> None:
    async with asyncio.timeout(20):
        while not condition():
            await asyncio.sleep(0.01)


async def settle() -> None:
    """Long enough for the script to answer, or for a shortened delay to pass."""
    await asyncio.sleep(0.3)


def is_running(pid: int) -> bool:
    command = ["tasklist", "/FI", f"PID eq {pid}", "/NH", "/FO", "CSV"]
    output = subprocess.run(command, capture_output=True).stdout
    return f'"{pid}"'.encode() in output


class Program:
    """The script: what it answers and what it has received."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder
        folder.mkdir()
        script = folder / "fake_worker.py"
        script.write_text(FAKE_WORKER)
        self.command = [sys.executable, str(script), str(folder)]
        self.answer(**NORMAL)

    def answer(self, **answers: list) -> None:
        self._answers = {**getattr(self, "_answers", {}), **answers}
        new = self.folder / "answers.tmp"
        new.write_text(json.dumps(self._answers))
        while True:
            try:
                new.replace(self.folder / "answers.json")
                return
            except PermissionError:  # the script is reading it
                time.sleep(0.01)

    @property
    def log(self) -> list[dict]:
        file = self.folder / "log"
        if not file.exists():
            return []
        # The last line may be incomplete
        return [json.loads(line) for line in file.read_text().split("\n")[:-1]]

    @property
    def received(self) -> list[str]:
        return [entry["cmd"] for entry in self.log]

    @property
    def pids(self) -> list[int]:
        return [entry["pid"] for entry in self.log if entry["cmd"] == "start"]


@pytest.fixture
def program(tmp_path):
    return Program(tmp_path / "program")


@pytest.fixture
async def sessions(tmp_path):
    url = f"sqlite+aiosqlite:///{(tmp_path / 'test.db').as_posix()}"
    engine = create_async_engine(url, poolclass=NullPool)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


@pytest.fixture
async def service(sessions, program, monkeypatch):
    monkeypatch.setattr(camera_service, "RESTART_DELAY", 0.05)
    service = CameraService(program.command, sessions)
    monkeypatch.setattr(camera_router, "camera", service)
    yield service
    await service.stop()


@pytest.fixture
async def api(service):
    transport = httpx.ASGITransport(app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as api:
        yield api


async def store(sessions, **values) -> None:
    async with sessions() as db:
        db.add(CameraSettings(id=1, **{"enabled": True, **STORED, **values}))
        await db.commit()


async def stored(sessions) -> dict | None:
    async with sessions() as db:
        row = await db.get(CameraSettings, 1)
        if row is None:
            return None
        return {key: getattr(row, key) for key in ("enabled", *STORED)}


async def get_status(api) -> dict:
    response = await api.get("/camera/status")
    assert response.status_code == 200
    return response.json()


async def set_mode(api, mode: str, **values) -> None:
    response = await api.post("/camera/mode", json={"mode": mode, **values})
    assert response.status_code == 200


async def align(api) -> None:
    await set_mode(api, "align", indexes=[1, 2, 3])


async def calibrate(api, program, camera: int, error: str | None = None):
    program.answer(calibrate=[calibrated(camera, error)])
    body = {"camera": camera, "clicks": CLICKS}
    return await api.post("/camera/calibrate", json=body)


async def set_up(api, program) -> None:
    """Everything up to the last step, without saving."""
    await set_mode(api, "choose")
    await align(api)
    assert (await api.post("/camera/exposure")).status_code == 200
    assert (await api.post("/camera/snapshot")).status_code == 200
    for camera in range(3):
        assert (await calibrate(api, program, camera)).status_code == 200


def assert_no_answer(response) -> None:
    assert response.status_code == 504
    assert response.json() == {"detail": NO_ANSWER, "code": "camera_no_answer"}


# ---- access and database ----


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/status"),
        ("GET", "/pictures"),
        ("POST", "/mode"),
        ("POST", "/exposure"),
        ("POST", "/snapshot"),
        ("POST", "/calibrate"),
        ("PUT", "/calibration"),
        ("PUT", "/enabled"),
        ("POST", "/board-empty"),
    ],
)
def test_every_endpoint_needs_the_admin_pin(client, method, path):
    app.dependency_overrides.pop(require_admin)
    response = client.request(method, f"/camera{path}")
    assert (response.status_code, response.json()["code"]) == (401, "admin_required")


async def test_existing_database_gets_the_table(tmp_path, monkeypatch):
    url = f"sqlite+aiosqlite:///{(tmp_path / 'old.db').as_posix()}"
    engine = create_async_engine(url, poolclass=NullPool)
    monkeypatch.setattr(database, "engine", engine)
    await database.init_db()
    async with engine.begin() as conn:
        await conn.execute(text("DROP TABLE camera_settings"))
    await database.init_db()
    sessions = async_sessionmaker(engine)
    assert await stored(sessions) is None
    await store(sessions)
    assert await stored(sessions) == {"enabled": True, **STORED}
    await engine.dispose()


def test_app_does_not_import_opencv():
    code = (
        "import sys, app.main; "
        "assert not {'cv2', 'cv2_enumerate_cameras'} & set(sys.modules)"
    )
    subprocess.run([sys.executable, "-c", code], cwd=BACKEND, check=True, timeout=60)


# ---- status and switch ----


async def test_status_without_settings(api, service, program):
    await service.start()
    assert await get_status(api) == {
        "enabled": False,
        "calibrated": False,
        "state": "off",
        "cameras": [],
        "error": None,
        "darts": [],
    }
    assert (await api.post("/camera/board-empty")).status_code == 200
    assert program.received == []


async def test_status_follows_the_program(api, service, program, sessions):
    error = "Kamera USB 1 lässt sich nicht öffnen. Benutzt sie ein anderes Programm?"
    program.answer(
        detect=[
            state("starting", 0),
            {"type": "error", "text": error},
            state("no_picture"),
        ],
        board_empty=[state("ready"), dart("T20"), dart("5")],
    )
    await store(sessions)
    await service.start()
    assert service.state == "starting"
    await until(lambda: service.state == "no_picture")
    status = await get_status(api)
    assert (status["enabled"], status["calibrated"]) == (True, True)
    assert status["cameras"] == state("no_picture")["cameras"]
    assert status["error"] == error

    await api.post("/camera/board-empty")
    await until(lambda: len(service.darts) == 2)
    status = await get_status(api)
    assert (status["state"], status["error"]) == ("ready", None)
    assert status["darts"] == [
        {"field": field, "sure": True, "neighbours": ["5"]} for field in ("T20", "5")
    ]

    program.answer(board_empty=[{"type": "empty"}])
    await api.post("/camera/board-empty")
    await until(lambda: service.darts == [])


async def test_enable_without_calibration(api, program):
    response = await api.put("/camera/enabled", json={"enabled": True})
    assert (response.status_code, response.json()["code"]) == (409, "not_calibrated")
    assert program.received == []


async def test_switch_on_and_off(api, service, program, sessions):
    await store(sessions, enabled=False)
    await service.start()
    assert (await get_status(api))["state"] == "off"
    assert program.received == []

    response = await api.put("/camera/enabled", json={"enabled": True})
    assert response.json()["state"] == "starting"
    await until(lambda: service.state == "ready")
    assert program.log[-1] == DETECT
    assert (await stored(sessions))["enabled"] is True

    response = await api.put("/camera/enabled", json={"enabled": False})
    assert response.json()["state"] == "off"
    await until(lambda: program.received[-1:] == ["off"])
    assert await stored(sessions) == {"enabled": False, **STORED}


async def test_a_new_detection_begins_without_darts(api, service, program, sessions):
    program.answer(detect=[state("ready"), dart("T20")])
    await store(sessions)
    await service.start()
    await until(lambda: service.darts)
    program.answer(detect=[])
    await api.put("/camera/enabled", json={"enabled": True})
    assert service.darts == []
    # This dart was on its way when the new detection was ordered.
    service._on_message(dart("5"))
    assert service.darts == []


async def test_unusable_calibrations_are_reported(api, service, program, sessions):
    error = "Die gespeicherte Einmessung ist unbrauchbar. Bitte neu einrichten."
    program.answer(detect=[{"type": "error", "text": error}, state("off", 0)])
    await store(sessions)
    await service.start()
    await until(lambda: service.state == "off")
    status = await get_status(api)
    assert (status["enabled"], status["error"]) == (True, error)


async def test_a_solved_error_disappears(service):
    service._on_message({"type": "error", "text": "Nur 2 von 3 Kameras gefunden."})
    assert service.error == "Nur 2 von 3 Kameras gefunden."
    service._on_message({"type": "error", "text": None})
    assert service.error is None


# ---- setup ----


async def test_setup_answers(api, service, program):
    await set_mode(api, "choose")
    await until(lambda: service.pictures)
    assert (await api.get("/camera/pictures")).json() == {
        "pictures": pictures(False)["pictures"]
    }
    await align(api)
    response = await api.post("/camera/exposure")
    assert response.json() == {"exposures": [-5.0, -6.0, -7.0]}
    response = await api.post("/camera/snapshot")
    assert response.json() == {"pictures": pictures(True, "snapshot")["pictures"]}

    response = await calibrate(api, program, 1)
    assert response.json() == {"error": None, "deviation": 0.2, "jpeg": "grid 1"}
    response = await calibrate(api, program, 1, "bitte neu klicken")
    assert response.status_code == 200
    assert response.json() == {
        "error": "bitte neu klicken",
        "deviation": None,
        "jpeg": None,
    }
    assert program.log[1:] == [
        {"cmd": "choose", "run": 1},
        {"cmd": "align", "indexes": [1, 2, 3], "run": 2},
        {"cmd": "lock_exposure"},
        {"cmd": "snapshot"},
        {"cmd": "calibrate", "camera": 1, "clicks": CLICKS},
        {"cmd": "calibrate", "camera": 1, "clicks": CLICKS},
    ]


@pytest.mark.parametrize(
    ("path", "body"),
    [
        ("mode", {"mode": "detect"}),
        ("mode", {"mode": "align"}),
        ("mode", {"mode": "align", "indexes": [1, 2]}),
        ("mode", {"mode": "align", "indexes": [1, 2, 2]}),
        ("calibrate", {"camera": 3, "clicks": CLICKS}),
        ("calibrate", {"camera": 0, "clicks": CLICKS[:3]}),
    ],
)
async def test_wrong_values_do_not_reach_the_program(api, program, path, body):
    response = await api.post(f"/camera/{path}", json=body)
    assert response.status_code == 422
    assert program.received == []


async def test_calibration_is_stored_and_survives_a_restart(
    api, service, program, sessions
):
    await set_up(api, program)
    assert (await api.put("/camera/calibration")).json()["calibrated"] is True
    await until(lambda: program.received[-1:] == ["off"])
    assert await stored(sessions) == {"enabled": False, **STORED}
    await api.put("/camera/enabled", json={"enabled": True})
    await until(lambda: service.state == "ready")
    await service.stop()

    again = CameraService(program.command, sessions)
    await again.start()
    try:
        await until(lambda: again.state == "ready")
    finally:
        await again.stop()
    detections = [entry for entry in program.log if entry["cmd"] == "detect"]
    assert detections == [DETECT, DETECT]


async def test_a_saved_calibration_starts_the_detection(
    api, service, program, sessions
):
    await store(sessions, exposures=[-1.0] * 3)
    await service.start()
    await set_up(api, program)
    assert (await api.put("/camera/calibration")).json()["state"] == "starting"
    await until(lambda: program.received[-1:] == ["detect"])
    assert program.log[-1] == DETECT


@pytest.mark.parametrize("missing", ["exposure", "one camera", "rejected"])
async def test_an_incomplete_calibration_is_not_stored(api, program, sessions, missing):
    await align(api)
    if missing != "exposure":
        await api.post("/camera/exposure")
    await api.post("/camera/snapshot")
    for camera in range(2 if missing == "one camera" else 3):
        await calibrate(api, program, camera)
    if missing == "rejected":  # the user was not content with the grid
        await calibrate(api, program, 0, "bitte neu klicken")
    response = await api.put("/camera/calibration")
    assert response.status_code == 409
    assert response.json()["code"] == "calibration_incomplete"
    assert await stored(sessions) is None


async def test_setup_changes_nothing_until_it_is_saved(api, service, program, sessions):
    await store(sessions, exposures=[-1.0] * 3)
    before = await stored(sessions)
    await service.start()
    await set_mode(api, "choose")
    await align(api)
    await api.post("/camera/exposure")
    await api.post("/camera/snapshot")
    await calibrate(api, program, 0)
    await set_mode(api, "off")
    await until(lambda: service.state == "ready")
    assert program.log[-1] == {**DETECT, "exposures": [-1.0] * 3}
    assert await stored(sessions) == before
    assert (await api.put("/camera/calibration")).status_code == 409


async def test_saving_stores_what_the_user_has_accepted(
    api, service, program, sessions
):
    """Also if somebody begins to calibrate a camera again while it is stored."""
    await set_up(api, program)
    original = service._store

    async def store_slowly(**values):
        program.answer(calibrate=[])
        body = {"camera": 0, "clicks": CLICKS}
        again = asyncio.create_task(api.post("/camera/calibrate", json=body))
        await until(lambda: program.received.count("calibrate") == 4)
        await original(**values)
        again.cancel()

    service._store = store_slowly
    assert (await api.put("/camera/calibration")).status_code == 200
    assert await stored(sessions) == {"enabled": False, **STORED}


async def test_late_pictures_of_an_earlier_command_are_ignored(
    api, service, program, sessions
):
    program.answer(choose=[], align=[], detect=[], off=[])
    await store(sessions, enabled=False)
    await service.start()
    late = []
    # The second "choose" is the button "Kameras neu suchen"
    for mode in ("choose", "choose", "align", "align"):
        await set_mode(api, mode, indexes=[1, 2, 3])
        for message in late:
            service._on_message(message)
            assert service.pictures == []
        late.append({**pictures(False), "run": service._wanted["run"]})
        service._on_message(late[-1])
        assert service.pictures
    for enabled in (True, False):
        await api.put("/camera/enabled", json={"enabled": enabled})
        for message in late:
            service._on_message(message)
            assert service.pictures == []


async def test_off_without_a_setup_does_not_disturb(api, service, program, sessions):
    await set_mode(api, "off")
    assert program.received == []
    await store(sessions)
    await service.start()
    await until(lambda: service.state == "ready")
    await set_mode(api, "off")
    await settle()
    assert program.received == ["start", "detect"]


async def test_pictures_tell_that_no_setup_is_running(api):
    """Otherwise the page would wait for them for ever, e.g. after a sleep."""
    for mode, expected in (("off", 409), ("choose", 200), ("off", 409)):
        await set_mode(api, mode)
        response = await api.get("/camera/pictures")
        assert response.status_code == expected
    assert response.json()["code"] == "no_setup"


async def test_forgotten_setup_ends_by_itself(api, service, program, monkeypatch):
    monkeypatch.setattr(camera_service, "SETUP_TIME", 0.6)
    await set_mode(api, "choose")
    for _ in range(4):  # requests of the setup keep it alive
        await asyncio.sleep(0.3)
        assert (await api.get("/camera/pictures")).status_code == 200
    assert "off" not in program.received
    # Only the overview is open, e.g. after the page was loaded again
    async with asyncio.timeout(5):
        while program.received[-1] != "off":
            await get_status(api)
            await asyncio.sleep(0.1)


async def test_forgotten_setup_ends_after_a_crash(api, service, program, monkeypatch):
    monkeypatch.setattr(camera_service, "SETUP_TIME", 0.5)
    monkeypatch.setattr(camera_service, "RESTART_DELAY", 1.0)
    program.answer(choose=["exit"])
    await set_mode(api, "choose")
    await until(lambda: service._restart)
    await until(lambda: service._setup_end is None)
    await until(lambda: service._restart is None)
    await settle()
    assert program.received == ["start", "choose"]


async def test_setup_goes_on_after_a_crash(api, service, program):
    await align(api)
    program.answer(calibrate=["exit"])
    body = {"camera": 0, "clicks": CLICKS}
    assert_no_answer(await api.post("/camera/calibrate", json=body))
    await until(lambda: program.received.count("align") == 2)
    await until(lambda: service.pictures)


# ---- requests that wait ----


async def test_silent_worker(api, program, monkeypatch):
    monkeypatch.setattr(camera_service, "ANSWER_TIME", 0.3)
    await align(api)
    program.answer(snapshot=[pictures(False)])  # a live picture is no answer
    assert_no_answer(await api.post("/camera/snapshot"))


async def test_a_dying_worker_ends_the_request(api, program):
    await align(api)
    program.answer(snapshot=["exit"])
    async with asyncio.timeout(5):  # not only after ten seconds
        assert_no_answer(await api.post("/camera/snapshot"))


async def test_stop_ends_the_request(api, service, program):
    await align(api)
    program.answer(snapshot=[])
    request = asyncio.create_task(api.post("/camera/snapshot"))
    await until(lambda: program.received[-1:] == ["snapshot"])
    async with asyncio.timeout(5):
        await service.stop()
        assert_no_answer(await request)


@pytest.mark.parametrize("path", ["exposure", "snapshot"])
async def test_an_error_ends_the_request(api, program, path):
    error = {"type": "error", "text": "Erst müssen alle drei Kameras ..."}
    program.answer(snapshot=[error], lock_exposure=[error])
    await align(api)
    response = await api.post(f"/camera/{path}")
    assert response.status_code == 409
    assert response.json() == {"detail": error["text"], "code": "camera_error"}


async def test_two_requests_get_their_own_answers(api, program):
    await align(api)
    body = {"camera": 0, "clicks": CLICKS}
    # Answers of an earlier request that nobody waits for any more come first.
    program.answer(calibrate=[calibrated(2), calibrated(0)], lock_exposure=[EXPOSURES])
    answers = await asyncio.gather(
        api.post("/camera/calibrate", json=body),
        api.post("/camera/exposure"),
        api.post("/camera/calibrate", json=body),
    )
    assert [answer.status_code for answer in answers] == [200] * 3
    assert answers[0].json()["jpeg"] == answers[2].json()["jpeg"] == "grid 0"
    assert "exposures" in answers[1].json()


@pytest.mark.parametrize("path", ["exposure", "snapshot", "calibrate"])
async def test_requests_outside_of_the_setup(api, program, path):
    body = {"camera": 0, "clicks": CLICKS}
    response = await api.post(f"/camera/{path}", json=body)
    assert (response.status_code, response.json()["code"]) == (409, "no_setup")
    assert program.received == []


# ---- process ----


async def test_crash_restarts_three_times_then_stops(api, service, program, sessions):
    program.answer(start=["exit"])
    await store(sessions)
    await service.start()
    await until(lambda: service.state == "stopped")
    await settle()
    assert program.received == ["start"] * 4
    assert (await get_status(api))["state"] == "stopped"

    program.answer(start=[])
    await api.put("/camera/enabled", json={"enabled": True})
    await until(lambda: service.state == "ready")
    assert program.log[-1] == DETECT


async def test_a_crash_long_ago_does_not_count(service, program, sessions, monkeypatch):
    monkeypatch.setattr(camera_service, "CRASH_MEMORY", 0.0)
    program.answer(start=["exit"])
    await store(sessions)
    await service.start()
    await until(lambda: program.received.count("start") == 6)


async def test_a_program_that_ends_while_switched_off_stays_off(
    api, service, program, sessions
):
    await store(sessions)
    await service.start()
    await until(lambda: service.state == "ready")
    program.answer(off=["exit"])
    await api.put("/camera/enabled", json={"enabled": False})
    await until(lambda: service._process is None)
    await settle()
    assert (service.state, program.received.count("start")) == ("off", 1)
    # It is only started when it is needed again
    await api.put("/camera/enabled", json={"enabled": True})
    await until(lambda: service.state == "ready")
    assert program.received.count("start") == 2


async def test_switched_off_while_a_restart_waits(
    api, service, program, sessions, monkeypatch
):
    monkeypatch.setattr(camera_service, "RESTART_DELAY", 0.5)
    program.answer(detect=["exit"])
    await store(sessions)
    await service.start()
    await until(lambda: service._restart)
    await api.put("/camera/enabled", json={"enabled": False})
    await until(lambda: service._restart is None)
    await settle()
    assert (service.state, program.received) == ("off", ["start", "detect"])
    # It is only started when it is needed again
    program.answer(**NORMAL)
    await api.put("/camera/enabled", json={"enabled": True})
    await until(lambda: service.state == "ready")
    assert program.received.count("start") == 2


async def test_leaving_the_setup_does_not_start_a_stopped_program(
    api, service, program, sessions
):
    await store(sessions)
    await service.start()
    await until(lambda: service.state == "ready")
    program.answer(choose=["exit"])
    await set_mode(api, "choose")
    await until(lambda: service.state == "stopped")
    await set_mode(api, "off")
    await settle()
    assert (service.state, program.received.count("start")) == ("stopped", 4)


async def test_a_program_that_cannot_be_started(service, sessions, program):
    service = CameraService([str(program.folder / "missing.exe")], sessions)
    await store(sessions)
    await service.start()
    await until(lambda: service.state == "stopped")
    await service.stop()


async def test_no_restart_after_stop(service, program, sessions):
    program.answer(start=["exit"])
    await store(sessions)
    await service.start()
    await until(lambda: service._restart)
    await service.stop()
    await settle()
    assert program.received == ["start"]


async def test_no_restart_after_a_crash_during_stop(service, program, sessions):
    await store(sessions)
    await service.start()
    end = asyncio.create_task(service.stop())
    await asyncio.sleep(0)  # stop() waits for the process now
    service._on_exit()
    await end
    assert (service._restart, service._process) == (None, None)


async def test_stop_ends_the_process(service, program, sessions):
    await store(sessions)
    await service.start()
    await until(lambda: service.state == "ready")
    await service.stop()
    assert program.received[-1] == "end"  # by itself, so the cameras are closed
    assert not is_running(program.pids[0])
    assert service.state == "off"


async def test_a_failed_stop_does_not_stop_the_shutdown(
    service, program, sessions, monkeypatch
):
    await store(sessions)
    await service.start()
    await until(lambda: service.state == "ready")
    original = CameraProcess.stop

    def stop(process):
        original(process)
        raise OSError("access denied")

    monkeypatch.setattr(CameraProcess, "stop", stop)
    await service.stop()
    assert service.state == "off"


async def test_stop_kills_a_process_that_hangs(program, monkeypatch):
    monkeypatch.setattr(camera_process, "STOP_TIME", 0.3)
    program.answer(off=["sleep"])
    process = CameraProcess(print, print, program.command)
    process.start()
    process.send({"cmd": "off"})
    await until(lambda: "off" in program.received)
    assert is_running(program.pids[0])
    await asyncio.to_thread(process.stop)
    # The python.exe of the environment is only a launcher; its child has to end, too.
    await until(lambda: not is_running(program.pids[0]))


async def test_nothing_arrives_after_stop(program):
    calls = []
    process = CameraProcess(calls.append, lambda: calls.append("exit"), program.command)
    program.answer(start=[state("ready")] * 50)
    process.start()
    await until(lambda: program.received)
    process.stop()  # blocks the event loop, so the messages wait there
    calls.clear()
    await settle()
    assert calls == []


async def test_output_beside_the_protocol_does_not_block(program, capsys):
    script = (
        "import sys\n"
        "sys.stderr.write(('x' * 99 + '\\n') * 5000)\n"
        "print('no json')\n"
        'print(\'{"type": "empty"}\', flush=True)\n'
        "sys.stdin.read()\n"
    )
    messages = []
    process = CameraProcess(messages.append, print, [sys.executable, "-c", script])
    process.start()
    await until(lambda: messages)
    await asyncio.to_thread(process.stop)
    assert messages == [{"type": "empty"}]
    assert capsys.readouterr().err.count("x" * 99) == 5000


async def test_command_of_the_real_program(tmp_path, monkeypatch):
    """Without starting it."""
    started = []

    def popen(command, **options):
        started.append((command, options))
        raise OSError

    monkeypatch.setattr(subprocess, "Popen", popen)
    monkeypatch.chdir(tmp_path)
    with pytest.raises(OSError):
        CameraProcess(print, print).start()
    command, options = started[0]
    folder = str(tmp_path / "camera_data")
    assert command == [sys.executable, "-m", "app.camera.worker", folder]
    assert Path(options["cwd"]) == BACKEND


# ---- start of the app ----


async def test_app_starts_and_ends_the_program(service, program, sessions, monkeypatch):
    async def no_database():
        pass

    monkeypatch.setattr(main, "init_db", no_database)
    monkeypatch.setattr(main, "camera_service", service)
    await store(sessions)
    async with main.lifespan(app):
        await until(lambda: service.state == "ready")
    assert program.received[-1] == "end"


async def test_camera_problem_does_not_stop_the_app(monkeypatch, tmp_path):
    async def no_database():
        pass

    url = f"sqlite+aiosqlite:///{(tmp_path / 'empty.db').as_posix()}"
    engine = create_async_engine(url, poolclass=NullPool)  # without any table
    broken = CameraService([], async_sessionmaker(engine))
    monkeypatch.setattr(main, "init_db", no_database)
    monkeypatch.setattr(main, "camera_service", broken)
    async with main.lifespan(app):
        assert broken.state == "off"
