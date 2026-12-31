# Camera Entry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Three USB cameras fill in the darts of a visit; the referee only checks and confirms.

**Architecture:** A worker process owns the cameras and OpenCV and reports darts and the emptied board as JSON lines. The backend starts it, assigns the darts to visits in memory and sends them over one WebSocket to the device that enters the visit. The frontend merges camera darts and manual entries with one pure set of slot rules, used by the phone, the main screen, the Rumble and the quickmatch.

**Tech Stack:** FastAPI, SQLAlchemy, numpy, pytest; React, TypeScript, Vitest + Testing Library. New backend dependencies: `opencv-python-headless>=5.1`, `cv2-enumerate-cameras>=1.4`.

**Spec:** `docs/superpowers/specs/2026-12-31-camera-entry-design.md`

## Global Constraints

- Two branches, each created from `development` and never pushed: `feature/camera-page` (Tasks 1–4), then, after its merge, `feature/camera-entry` (Tasks 5–8). Worktree: `git worktree add -b <branch> ../Dartstournament-camera-app development`, then `uv sync --extra dev` in `backend/` and `npm ci` in `frontend/`.
- **After Task 4 and after Task 8: stop, summarise, explain how to test. Never merge without the user's explicit approval.**
- The prototype in `../Dartstournament-camera/prototypes/camera_live_test` ("proto") is the source for Task 1. It is never merged. Its folder `data/` must not be changed or deleted.
- Without cameras (switch off, the default), the entry looks and behaves exactly as today. The existing tests of the entry pass unchanged.
- `cv2` and `cv2_enumerate_cameras` are imported only inside `app/camera/` and never by a module that `app.main` imports.
- No automatic test opens a camera or starts the real worker with cameras. No manual check opens the webcam of the laptop, except the preview in step "Choose" when the user operates it.
- Cameras: DirectShow, 1280x720, 15 fps, MJPG. Set width, height, fps, then the codec last.
- UI in German with the exact texts of the spec; code, comments and commits in English. Conventional Commits with the Claude co-author trailer.
- New code adds no ruff, ESLint or TypeScript findings. Note the test and lint counts on `development` before Task 1.
- Manual checks never use ports 8000 or 5173 and never the real `darts.db`: backend on 8011 from a temporary directory with a copy, Vite on 5181 with `VITE_API_URL=http://127.0.0.1:8011`.

**Full checks**, at the same time because they do not depend on each other: in `backend/` `uv run python -m pytest tests/ -q` and `uv run ruff check .`; in `frontend/` `npm run test:run`, `npm run lint` and `npx tsc -b`.

## Review Focus

1. The camera is still warming up or the light has changed since yesterday: the start must ask for an empty board instead of taking darts for the empty board (Task 1, 2).
2. The backend reloads during a visit: the old worker ends and frees the cameras before the new one opens them (Task 3).
3. The connection of the phone drops while darts land: after reconnecting they appear once, not twice (Task 6).
4. The referee confirms twice quickly, or saving fails: the darts of the confirmed visit do not appear in the next one, and after an error they are still there (Task 7).
5. Fewer than three darts because of a finish or a bust, then the board is emptied: the next visit starts with empty slots (Task 5).

## File Map

| File | Task | Responsibility |
|---|---|---|
| `backend/app/camera/__init__.py` (new, empty) | 1 | Package of the worker |
| `backend/app/camera/fields.py` (new) | 1 | Field labels, distance to the wire, neighbours |
| `backend/app/camera/calibration.py` (new) | 1 | Camera model, calibration, fit of a stored calibration, grid |
| `backend/app/camera/lines.py` (new) | 1 | Dart as a line, hit from several lines |
| `backend/app/camera/tracker.py` (new) | 1 | Landed, emptied, held after a fault |
| `backend/scripts/replay_camera.py` (new) | 1 | Check with the recorded darts |
| `backend/tests/camera_simulation.py` (new) | 1 | Simulated pictures (proto `sim.py`) |
| `backend/app/camera/devices.py` (new) | 2 | The only place that opens cameras |
| `backend/app/camera/worker.py` (new) | 2 | Modes, assignment of the cameras, JSON lines |
| `backend/app/models/camera_settings.py` (new) | 3 | One row of settings |
| `backend/app/services/camera_process.py` (new) | 3 | Child process |
| `backend/app/services/camera.py` (new) | 3, 5 | State, settings, visits; used by the routers |
| `backend/app/routers/camera.py`, `schemas/camera.py` (new) | 3, 5 | Setup endpoints, `/ws/camera` |
| `backend/app/main.py`, `models/__init__.py`, `pyproject.toml`, `.gitignore` | 1, 3 | Router, lifespan, table, dependencies, `camera_data/` |
| `frontend/src/camera/CamerasScreen.tsx`, `CalibrationStep.tsx`, `cameras.css` (new) | 4 | Camera page |
| `frontend/src/api/client.ts`, `types.ts`, `App.tsx`, `screens/HomeScreen.tsx` | 4 | Requests, route, button |
| `backend/app/services/camera_visits.py` (new) | 5 | Queue and table of visits, pure |
| `frontend/src/camera/slots.ts` (new) | 6 | Slot rules, pure |
| `frontend/src/camera/useCameraEntry.ts` (new) | 6 | Hook for `/ws/camera` |
| `frontend/src/camera/CameraStatus.tsx`, `UnsurePicker.tsx`, `CameraFieldSelector.tsx`, `entry.css` (new) | 7 | State line, neighbours, entry of the main screen |
| `frontend/src/components/DartFieldSelector.tsx` | 7 | Its field grid becomes `DartGrid`, shared with `CameraFieldSelector` |
| `mobile/referee/DartPad.tsx`, `DartEntry.tsx`, `RefereePage.tsx`, `RumbleRefereePage.tsx`; `screens/ScoreEntryScreen.tsx`, `RumbleScreen.tsx`; `quickmatch/QuickmatchScreen.tsx`, `engine.ts`, `storage.ts` | 7 | Use of the camera |
| `CLAUDE.md`, `DEPLOYMENT.md` | 8 | Documentation |

---

## Branch 1: `feature/camera-page`

### Task 1: Port the detection

**Test files:** `backend/tests/test_camera_detection.py`, `backend/tests/test_camera_tracker.py`

**Interfaces produced**

```python
# app/camera/fields.py — geometry from app.services.dartboard, labels as on the buttons
def polar(angle_deg, radius) -> np.ndarray: ...
def field_label(p) -> str: ...               # "T20", "5", "B", "BE", "0"
def wire_distance(p) -> float: ...           # mm
def neighbours(p, reach: float = 8.0, count: int = 3) -> list[str]:
    """Other fields within reach, nearest first."""

# app/camera/calibration.py — proto calibrate.py
class Camera: ...                            # unchanged
def calibrate(image, clicks) -> tuple[Camera, float, int]: ...
def fit(image, cam: Camera) -> tuple[int, float]:
    """Matching points and their median error in mm; (n, inf) below 30 points."""
def draw_grid(image, cam) -> np.ndarray: ...

# app/camera/lines.py — proto detect.py, names unchanged
@dataclass
class Hit: pos; field: str; sure: bool; reason: str; views: int; residual: float; axes: list

# app/camera/tracker.py
class Tracker:
    def __init__(self, cams: list[Camera]) -> None: ...
    empty: list[np.ndarray] | None           # reference; None: not known
    def set_empty(self) -> None:             # the next still picture is the empty board
    def start(self, reference: list[np.ndarray]) -> None:
        """Use a stored reference; ready only if the next still picture matches it."""
    def hold(self) -> None:                  # after a fault: no hits until empty
    restless: bool
    def feed(self, frames) -> Literal["dart", "empty"] | None: ...
    hits: list[Hit]; pictures: tuple | None  # as in the prototype
```

Changes compared with the prototype, everything else is ported as it is:

- `RINGS` and `SEGMENTS` come from `dartboard.py` (make the radii public there as `RINGS = (6.35, 15.9, 99.0, 107.0, 162.0, 170.0)`); `BULL` becomes `B`.
- The limit of three hits in `_new_still` is dropped.
- `start(reference)`: if the first still picture differs by `VISIBLE` or more in the second-most changed camera, `empty` stays `None` and `feed` returns `None` until a still picture matches or `set_empty()` is called.
- `hold()`: `feed` returns only `"empty"`, then works normally again. Becoming `restless` holds by itself.
- `"empty"` is also returned when the reference becomes known for the first time.

**Steps**

- [ ] Create the worktree and branch, add the two dependencies, `uv sync --extra dev`, note the counts of the full checks.
- [ ] Port `sim.py` to `tests/camera_simulation.py` and the tests of proto `test_live.py` that concern detection: `test_reflection_in_one_camera_does_not_block_the_next_visit` (both cases), `test_line_runs_through_the_middle_of_a_dark_barrel`, `test_second_line_of_a_camera_is_used_if_the_others_agree`, `test_click_order_matches_the_board`. Drive the `Tracker` directly instead of the `App`; calibrate the simulated cameras once per module.
- [ ] Write the new tests:

```python
def test_labels():
    assert [field_label(p) for p in ((0, 0), (10, 0), (0, 103), (0, 166), (0, 130), (0, 171))] == [
        "BE", "B", "T20", "D20", "20", "0"]

def test_neighbours_are_sorted_by_distance():
    assert neighbours(polar(8, 130))[0] == "1"      # 20, close to the wire of the 1
    assert neighbours(polar(0, 161))[0] == "D20"
    assert neighbours(polar(0, 130)) == []           # middle of a large field

def test_fit_tells_the_cameras_apart(simulated):     # pictures and cams of three cameras
    for i, picture in enumerate(simulated.pictures):
        for j, cam in enumerate(simulated.cams):
            points, error = fit(picture, cam)
            assert (points >= 150 and error < 1) == (i == j)

def test_fourth_dart_after_a_false_alarm():          # four darts in the board, one by one
    assert [h.field for h in tracker.hits] == ["T20", "19", "14", "6"]

def test_start_with_darts_in_the_board_waits():      # stored reference, one dart sticks
    assert events == [] and tracker.empty is None
    # pull the dart out
    assert events == ["empty"]

def test_start_in_other_light_waits_for_set_empty(): # reflection in two cameras
    assert events == []
    tracker.set_empty()
    assert events == ["empty"]                       # and the next dart is found

def test_after_hold_only_the_next_visit_counts():
    # one dart, hold(), one more dart, pull out, one dart
    assert events == ["dart", "empty", "dart"]
```

- [ ] Run `uv run python -m pytest tests/test_camera_detection.py tests/test_camera_tracker.py -q`: fails, the modules are missing.
- [ ] Port and change the modules; the command passes.
- [ ] Port proto `replay.py` to `scripts/replay_camera.py`; the folder `data` is its only argument. It compares labels after mapping `BULL` in the CSV files to `B`, and exits with 1 below 261 correct or with any wrong dart that is sure.
- [ ] Run `uv run python scripts/replay_camera.py ../../Dartstournament-camera/prototypes/camera_live_test/data`. Expected: `159/160`, `102/105`, no wrong sure dart, exit code 0.
- [ ] Full backend checks. Commit `feat: add the camera detection`.

### Task 2: Worker

**Test file:** `backend/tests/test_camera_worker.py`

**Interfaces**

- Consumes: Task 1.
- Produces:

```python
# app/camera/devices.py
@dataclass(frozen=True)
class DeviceInfo: index: int; name: str; kind: str      # kind: "0BDA:5844"
def list_devices() -> list[DeviceInfo]: ...
class Device:                                            # proto UsbCamera
    def __init__(self, info: DeviceInfo) -> None: ...
    def read(self) -> np.ndarray | None: ...             # newest picture, None after 2 s without
    def lock_exposure(self) -> float: ...                # fixes the current automatic value
    def set_exposure(self, value: float) -> None: ...
    def close(self) -> None: ...

# app/camera/worker.py
class Worker:
    def __init__(self, list_devices, open_device, send: Callable[[dict], None], data_dir: Path) -> None: ...
    def handle(self, command: dict) -> None: ...
    def step(self) -> None: ...                          # one round of the main loop
```

`python -m app.camera.worker <data_dir>` reads commands from stdin in a thread and calls `step` in a loop. When stdin closes, it closes all cameras and ends, after 3 s at the latest with `os._exit`, because a camera driver can block. Logs go to stderr, stdout carries only the protocol.

| Command | Effect |
|---|---|
| `{"cmd": "choose"}` | opens every device; pictures of all |
| `{"cmd": "align", "indexes": [..3]}` | opens exactly these, automatic exposure; pictures with sharpness |
| `{"cmd": "lock_exposure"}` | answers `exposures` |
| `{"cmd": "snapshot"}` | keeps the current pictures for the calibration and answers `pictures` with them |
| `{"cmd": "calibrate", "camera": 0..2, "clicks": [[x, y] x4]}` | answers `calibrated` |
| `{"cmd": "detect", "kinds", "exposures", "calibrations"}` | opens the devices of these kinds and starts the detection |
| `{"cmd": "board_empty"}` | `tracker.set_empty()` |
| `{"cmd": "off"}` | closes all cameras |

| Message | Fields |
|---|---|
| `state` | `state`: `off`, `starting`, `board_unknown`, `ready`, `no_picture`, `restless`, `recalibrate`; `cameras`: `[{index, name, ok}]`. Only after a change |
| `pictures` | `pictures: [{index, name, kind, jpeg (base64), sharpness}]`, at most three times per second, only in `choose` and `align` and after `snapshot` |
| `exposures` | `exposures: [float x3]` |
| `calibrated` | `camera`, `error` (text or null), `params`, `size`, `deviation` in mm, `jpeg` with the grid |
| `dart` | `field`, `sure`, `neighbours` |
| `empty` | — |
| `error` | `text`: "Kamera <name> lässt sich nicht öffnen. Benutzt sie ein anderes Programm?" |

Rules for `detect`:

- Devices whose kind is not in `kinds` are never opened. Fewer than three matching devices, or one that cannot be opened or has no picture: `no_picture`; it tries again every 5 s.
- With the first still pictures, `fit` is calculated for every picture and calibration. The assignment with at least 150 points and a median error below 1 mm for all three is used, otherwise `recalibrate`. Pictures are always handed to the tracker in the order of the calibrations. The exposures belong to the calibrations: they are set in the stored order when opening, and again if the assignment swaps cameras.
- Then `tracker.start` with `data_dir/empty_0.png` to `empty_2.png`, or `board_unknown` if they are missing. The three files are written again with every `empty`, but at most once a minute, and always after `board_empty`.
- A dart in the board can cover some points, but 150 of about 300 remain. A failed fit is repeated for 10 s before it counts.
- If a camera loses its picture or the tracker becomes restless: `tracker.hold()` and the state; back to `ready` when the pictures are there or quiet again.
- With the environment variable `DARTS_CAMERA_PICTURES`, the pictures before and after every dart are stored in that folder (names as in the prototype).

**Steps**

- [ ] Write the tests with fake devices that serve the pictures of the simulation:

```python
def test_detects_a_visit():
    # detect, stored reference; T20, 19, then pulled out
    assert states == ["starting", "ready"]
    assert messages("dart")[0] == {"type": "dart", "field": "T20", "sure": True, "neighbours": []}
    assert kinds_of_messages == ["dart", "dart", "empty"]

def test_swapped_cameras_give_the_same_fields(): ...      # devices in the order 2, 0, 1
def test_moved_camera_asks_for_a_new_calibration(): ...   # one device shows the picture turned by 5 degrees -> "recalibrate", no "dart"
def test_webcam_is_never_opened_for_the_detection():
    assert opened_kinds == ["0BDA:5844"] * 3              # list_devices also has "1BCF:28C4" at index 0
def test_without_a_reference_it_waits_for_the_button(): ...  # "board_unknown", board_empty -> "ready", files exist
def test_lost_picture_and_recovery():
    # one dart, camera 1 returns None, a dart lands, camera 1 is back, pulled out, one dart
    assert states[-2:] == ["no_picture", "ready"] and number_of_darts == 2
def test_calibrates_from_four_clicks(): ...               # deviation < 0.5, params have 10 values
def test_calibration_with_wrong_clicks_reports_the_error(): ...  # error is a German text, params None
def test_off_closes_every_device(): ...
def test_process_ends_when_stdin_closes():                # real subprocess, no command sent
    assert process.wait(timeout=10) == 0
```

- [ ] Run `uv run python -m pytest tests/test_camera_worker.py -q`: fails.
- [ ] Implement; the command passes.
- [ ] Full backend checks. Commit `feat: add the camera program`.

### Task 3: Backend: process, settings and setup endpoints

**Test file:** `backend/tests/test_api_camera.py`

**Interfaces**

- Consumes: commands and messages of Task 2.
- Produces:

```python
# app/models/camera_settings.py: table camera_settings, id = 1
enabled: bool = False
kinds: list[str]          # JSON
exposures: list[float]    # JSON
calibrations: list[dict]  # JSON, [{size, params}], empty: not calibrated

# app/services/camera_process.py
class CameraProcess:
    def __init__(self, on_message: Callable[[dict], None], on_exit: Callable[[], None], command: list[str] | None = None) -> None: ...
    def start(self) -> None: ...
    def send(self, command: dict) -> None: ...
    def stop(self) -> None: ...              # closes stdin, waits 5 s, then kills

# app/services/camera.py
class CameraService:
    state: str                               # states of the worker plus "stopped"
    async def start(self) -> None: ...       # reads the settings; starts the worker if enabled
    async def stop(self) -> None: ...
camera = CameraService()                     # module-level singleton
```

- `CameraProcess` uses `subprocess.Popen` with a reader thread, not asyncio subprocesses. Callbacks run in the event loop through `loop.call_soon_threadsafe`. No console window (`CREATE_NO_WINDOW`).
- After an unexpected end, it starts again after 2 s, three times in a row at most; ten minutes without a crash reset the count. Then the state is `stopped`.
- `lifespan` in `main.py` calls `camera.start()` after `init_db()` and `camera.stop()` at the end. A failure is logged and never stops the app.
- The command is `[sys.executable, "-m", "app.camera.worker", <data_dir>]` with `backend/` as its working directory. `data_dir` is the absolute path of `./camera_data`, relative to the working directory of the backend like `darts.db`. Add `camera_data/` to `.gitignore`.

All endpoints have the prefix `/camera` and need `require_admin`:

| Endpoint | Purpose |
|---|---|
| `GET /status` | `enabled`, `calibrated`, `state`, `cameras`, `error`, `darts` (since the last empty board) |
| `GET /pictures` | latest `pictures` message |
| `POST /mode` `{mode: "choose" \| "align" \| "off", indexes?}` | starts the worker if necessary; the detection rests until `off`. Without any request to `/camera` for 15 s, the service switches to `off` by itself, e.g. after the page was closed |
| `POST /exposure` | locks; keeps the values in memory |
| `POST /snapshot` | pictures for clicking |
| `POST /calibrate` `{camera, clicks}` | `error`, `deviation`, `jpeg`; keeps the result in memory |
| `PUT /calibration` | stores kinds, exposures and the three results together; 409 if one is missing |
| `PUT /enabled` `{enabled}` | stores; starts the detection or closes the cameras; 409 without a calibration |
| `POST /board-empty` | command `board_empty` |

Requests that wait for an answer of the worker give up after 10 s with 504 and "Das Kamera-Programm antwortet nicht."

**Steps**

- [ ] Write the tests. The worker is replaced by a small Python script that answers the protocol from a list; its path is passed as `command`.
  - `test_every_endpoint_needs_the_admin_pin` (parametrised, without the override of `conftest.py`): 401.
  - `test_calibration_is_stored_and_survives_a_restart`: a new `CameraService` sends `detect` with the stored values.
  - `test_enable_without_calibration`: 409.
  - `test_setup_changes_nothing_until_it_is_saved`: `choose`, `align`, `exposure`, one `calibrate`, `off` → the stored row is unchanged and the detection runs again.
  - `test_forgotten_setup_ends_by_itself`: no request for 15 s (time injected) → command `off`.
  - `test_silent_worker`: `POST /snapshot` without an answer (timeout shortened) → 504.
  - `test_crash_restarts_three_times_then_stops`: script that exits at once; state `stopped`, four starts; `PUT /enabled` with `true` starts it again.
  - `test_stop_ends_the_process`: the process is gone after `stop()`.
  - `test_app_does_not_import_opencv`: a subprocess imports `app.main` and asserts `"cv2" not in sys.modules`.
  - `test_existing_database_gets_the_table`: `init_db` on a database without `camera_settings`.
- [ ] Run `uv run python -m pytest tests/test_api_camera.py -q`: fails. Implement; it passes.
- [ ] Manual check with the real cameras, **only after asking the user to close other camera programs**: start the backend on 8011 with `--reload`, enable, touch a backend file three times. After each reload, `GET /camera/status` returns to `ready` or `board_unknown`, and only one worker process exists.
- [ ] Full backend checks. Commit `feat: run the camera program from the backend`.

### Task 4: Camera page

**Test files:** `frontend/src/__tests__/CamerasScreen.test.tsx`, `HomeScreen.test.tsx`

**Interfaces**

- Consumes: endpoints of Task 3.
- Produces: route `/cameras` inside `AdminGuard`; button "Kameras" on the start page below "Spieler verwalten"; `getCameraStatus`, `getCameraPictures`, `setCameraMode`, `lockCameraExposure`, `takeCameraSnapshot`, `calibrateCamera`, `saveCameraCalibration`, `setCameraEnabled`, `reportBoardEmpty` in `api/client.ts`, all with the admin token.

Behaviour:

- Overview: state in German, switch "Kameras einschalten", the darts in the board as large fields (unsure ones yellow with "?"), "Board ist leer", "Kameras einrichten". The status is loaded every second.
- Setup in three steps with "Zurück" and "Weiter":
  1. "Kameras auswählen": tap three pictures. The fourth tap does nothing until one is removed.
  2. "Ausrichten": three live pictures, "Schärfe" with the highest value so far, "Belichtung festlegen" ("Weiter" is disabled before, because the automatic exposure disturbs the detection), hint "Danach dürfen sich die Kameras nicht mehr bewegen."
  3. "Einmessen": hint "Das Board muss leer sein."; per camera four clicks on the enlarged snapshot. Text: "Klicke auf den Draht zwischen 20 und 1, am äußeren Rand des Doppelrings." (then 6 und 10, 3 und 19, 11 und 14). "Letzter Klick zurück". Then the grid with "Raster passt" and "Neu klicken"; above 0.8 mm deviation the value is red.
- Clicks are converted to pixels of the 1280x720 picture, independent of the displayed size.
- The last step stores the calibration and switches the cameras on. Leaving the setup sends `mode: "off"`; the detection then continues if it was on before.

**Steps**

- [ ] Write the tests: button and route; three of four cameras chosen, `indexes` sent; a click at the middle of a picture shown with half its size sends `[640, 360]`; error text of a failed calibration and clicking again; "Raster passt" three times → stored, then enabled; leaving in step 2 ends the mode; unsure dart shown with "?"; failed request shows an alert.
- [ ] Run `npm run test:run -- CamerasScreen HomeScreen`: fails. Implement in the style of `PlayersScreen`; it passes.
- [ ] Full checks. Commit `feat: add the camera page`.
- [ ] Update `DEPLOYMENT.md` with a section "Cameras" (USB hub, camera page, close other camera programs). Commit `docs: describe the camera setup`.
- [ ] **Stop.** Explain to the user how to set up the cameras in the app and how to compare the shown fields with the board. Wait for the approval, merge, tick the roadmap task.

---

## Branch 2: `feature/camera-entry`

### Task 5: Assign the darts to visits

**Test files:** `backend/tests/test_camera_visits.py`, `backend/tests/test_ws_camera.py`

**Interfaces produced**

```python
# app/services/camera_visits.py — pure, no I/O
@dataclass(frozen=True)
class CameraDart: id: int; field: str; sure: bool; neighbours: tuple[str, ...]

class CameraVisits:
    def enter(self, game: str, leg: int, visit: int) -> None: ...
    def dart(self, field: str, sure: bool, neighbours: Sequence[str]) -> None: ...
    def emptied(self) -> None: ...
    def interrupted(self) -> None: ...       # worker restarted: the open visit gets no more darts
    def remove(self, dart_id: int) -> None: ...
    @property
    def shown(self) -> list[CameraDart]: ...
```

Rules: a visit begins with its first dart and is open until `emptied`. `enter` follows the table of the spec: `assigned: dict[int, visit | None]` for the current game and leg, and the queue of visits without a number. Going to a higher number writes the shown visit, or `None`, for the old number if it has none yet, and freezes it. Another game or leg clears both; an open visit is dropped and stays closed until `emptied`.

`WS /ws/camera`:

| Direction | Message |
|---|---|
| client | `{type: "entry", client: <uuid>, opened: bool, game, leg, visit}` |
| client | `{type: "remove", dart: <id>}`, `{type: "board_empty"}`, `{type: "ping"}` |
| server | `{type: "camera", data: {state, game, leg, visit, darts: [{id, field, sure, neighbours}]}}`; `game`, `leg`, `visit` are those of the entry the darts belong to |

- `state` is that of the service, or `elsewhere` for a client that is not the owner; it gets no darts.
- `opened: true` makes the client the owner. `opened: false` is ignored for the owner role, except if there is no owner (after a restart of the backend).
- Without an `entry` message, a client only gets the state. `remove` and `board_empty` count only from the owner.
- Every change is sent to all clients.

**Steps**

- [ ] Write the tests of the rules:

```python
def fields(v): return [d.field for d in v.shown]

def test_darts_of_the_next_player_wait():
    v.enter("match:1", 1, 0); v.dart("T20", ...); v.emptied(); v.dart("5", ...)
    assert fields(v) == ["T20"]
    v.enter("match:1", 1, 1)
    assert fields(v) == ["5"]

def test_confirmed_before_the_board_is_emptied():        # also a finish or bust with fewer darts
    v.enter("match:1", 1, 0); v.dart("D20", ...); v.enter("match:1", 1, 1)
    v.dart("1", ...)
    assert fields(v) == []
    v.emptied(); v.dart("19", ...)
    assert fields(v) == ["19"]

def test_correction_brings_the_darts_back_and_forth(): ...      # 0 -> 1 -> 0 -> 1, the waiting visit stays with 1
def test_correction_of_a_visit_without_camera_darts(): ...      # visit 0 by hand, "5" waits; back to 0: []; again 1: ["5"]
def test_two_corrections_in_a_row(): ...
def test_numbers_jump_against_the_computer(): ...               # 0 -> 2 -> 0 -> 2
def test_new_leg_ignores_the_board_until_it_is_empty(): ...
def test_same_number_changes_nothing(): ...                     # reload of the page
def test_outdated_number_of_a_phone_that_wakes_up(): ...        # 2 -> 1 -> 2, no dart moves
def test_warm_up_does_not_count(): ...                          # darts before the first enter
def test_removed_dart_stays_away(): ...                         # also after going back
def test_interrupted_visit_gets_no_more_darts(): ...
```

- [ ] Write the tests of the WebSocket: first state; owner and `elsewhere`; a reconnecting device that is not the owner changes nothing; takeover by the main screen in the same visit keeps the darts; two clients after a dart; `board_empty` reaches the worker; a malformed message is ignored and the connection stays open.
- [ ] Run both files: fail. Implement, connect `CameraService` with `CameraVisits`; they pass.
- [ ] Full backend checks. Commit `feat: assign camera darts to visits`.

### Task 6: Slot rules and connection in the frontend

**Test files:** `frontend/src/__tests__/cameraSlots.test.ts`, `useCameraEntry.test.tsx`

**Interfaces produced**

```ts
// camera/slots.ts
export interface CameraDart { id: number; field: string; sure: boolean; neighbours: string[] }
export interface Slot { field: DartField; cameraId: number | null; isUnsure: boolean; neighbours: DartField[] }
export interface Slots { slots: Slot[]; active: number; seen: number[] } // no gaps, at most 3
export const NO_SLOTS: Slots
export function receive(state: Slots, darts: CameraDart[]): Slots
export function choose(state: Slots, field: DartField): Slots   // replaces or fills the active slot
export function select(state: Slots, index: number): Slots
export function remove(state: Slots, index: number): Slots
export function unsureCount(state: Slots): number

// camera/useCameraEntry.ts
export type CameraState = 'off' | 'starting' | 'board_unknown' | 'ready' | 'no_picture'
  | 'restless' | 'recalibrate' | 'stopped' | 'elsewhere'
export interface CameraEntry { state: CameraState; isOn: boolean; darts: CameraDart[]; removeDart(id: number): void; reportEmpty(): void }
export function useCameraEntry(entry: { game: string; leg: number; visit: number } | null): CameraEntry
```

- `receive` adds unseen darts to free slots in order; darts without a free slot stay unseen, so they move up after `remove`. `active` follows to the first free slot unless the user has selected a filled one.
- With three slots filled and none selected, `choose` does nothing.
- `choose` keeps `cameraId` and clears `isUnsure`, also for the same field.
- `isOn` is false for `off` and `elsewhere`. While the connection is lost, the last state stays.
- The hook sends `opened: true` when `entry` changes from `null` to a value or to another game, `opened: false` after a reconnect and for a new leg or visit. The client id is created once per page load. `darts` is empty until a message arrives whose `game`, `leg` and `visit` are those of the current entry.
- `dartFields.ts` gets `fieldByLabel(label: string): DartField`.

**Steps**

- [ ] Write the tests of the slots: three darts in order; the same list twice adds nothing; bounce by hand between two camera darts → order camera, bounce, camera; a corrected slot survives another `receive`; four darts, first one removed → 2, 3, 4; removing moves up without a gap; an unsure dart confirmed with its own field is sure; `receive` after a reload fills everything again.
- [ ] Write the tests of the hook with the fake `WebSocket` of `useWebSocket.test.tsx`: messages for opening, next visit, new leg and reconnect; no darts between a new visit and its answer; `null` → no entry message; `removeDart` and `reportEmpty`.
- [ ] Run `npm run test:run -- cameraSlots useCameraEntry`: fails. Implement; it passes.
- [ ] Full frontend checks. Commit `feat: merge camera darts with the manual entry`.

### Task 7: Entry on the phone, the main screen and in the quickmatch

**Test files:** `frontend/src/__tests__/CameraFieldSelector.test.tsx`, and new cases in `RefereePage`, `RumbleRefereePage`, `ScoreEntryScreen`, `RumbleScreen`, `QuickmatchScreen`, `quickmatchEngine`, `quickmatchStorage`

**Interfaces**

- Consumes: Task 6.
- Produces: optional prop `camera?: CameraEntry` for `DartPad` and `DartEntry`; `CameraFieldSelector` with the props of `DartFieldSelector` except `clearOnConfirm`, plus `camera: CameraEntry`; `CameraStatus({ camera })`; `UnsurePicker({ slot, onChoose })`; `Quickmatch.id: string`.

| Place | `game` | `leg` | `visit` | `null` (no entry) when |
|---|---|---|---|---|
| `RefereePage` | `match:<id>` | `current_leg` | `total_visits` | not in progress, leg result shown, role lost |
| `RumbleRefereePage` | `rumble:<id>` | 1 | `total_visits` | not in progress, role lost |
| `ScoreEntryScreen` | `match:<id>` | `current_leg` | `total_visits` | phone referee, finished, leg result shown |
| `RumbleScreen` | `rumble:<id>` | 1 | `total_visits` | phone referee, not in progress |
| `QuickmatchScreen` | `quickmatch:<id>` | `legNumber` | `visits.length` | computer throws, leg or match result shown |

- `camera.isOn` false: today's components and markup, unchanged. True: `CameraFieldSelector` with `key={visit}` on the main screens; it keeps the darts if saving fails.
- Slots are buttons with the label `Dart 2: 5, unsicher`. Tapping an unsure one opens `UnsurePicker`: detected field first, then the neighbours.
- The confirm button says "Bestätigen (1 unsicher)" with unsure darts. It is disabled while saving, so a second tap does nothing.
- "Löschen" and "DEL" remove the active filled slot, otherwise the last one, and call `removeDart` for a camera dart.
- `onDartsChange` is also called when camera darts arrive, so checkout suggestions, the remaining score and the display on the main screen follow.
- `CameraStatus` shows the texts of the spec and the button "Board ist leer" for `board_unknown` and, smaller, for `ready`.
- `createMatch` and `rematch` set a random `id` (`crypto.randomUUID` needs HTTPS or localhost, so use `Math.random`-based ids). `loadMatch` adds an id to a stored match without one and saves it.

**Steps**

- [ ] Write the tests:
  - Phone: camera darts appear, are sent as pending darts and confirmed with the right request; unsure → neighbour chosen → button without "unsicher"; bounce between two camera darts; "Löschen" sends `remove`; next visit starts empty although the old darts were still in the last message; failed saving keeps the darts; two quick taps on the confirm button send one request.
  - Phone and main screen with `off`: the slots are no buttons (phone), no state line, existing tests unchanged.
  - Main screen: with a phone referee, no entry message; after taking over, the darts of the visit appear.
  - Leg result shown: no entry message until the next leg is started.
  - Rumble on both devices: one visit.
  - Quickmatch: visit against the computer (0 → 2); correction goes back to 0; rematch has another id; old stored match gets an id.
  - Every state text of the spec; "Board ist leer" sends the message.
- [ ] Run the files: fail. Implement; they pass.
- [ ] Full checks. Commit in three steps: `feat: fill in camera darts on the phone`, `feat: fill in camera darts on the main screen`, `feat: fill in camera darts in the quickmatch`.

### Task 8: Check with the real cameras and documentation

- [ ] Run `scripts/replay_camera.py` again: still 261 of 265, no wrong sure dart.
- [ ] Update `CLAUDE.md`: a section "CAMERA" (what it does, the switch, unsure darts, states, non-goals), remove "Automatic dart detection via camera" and "Webcam-based recognition" from "OPTIONAL / FUTURE". Update `DEPLOYMENT.md` if the setup changed. Commit `docs: describe the camera entry`.
- [ ] Start backend and frontend on the test ports with a copy of the database. Check without darts being thrown: cameras `ready`, state line on phone and main screen, behaviour after `--reload`, after unplugging one camera and plugging it in again (the user does this).
- [ ] **Stop.** Give the user a list for the trial tournament: one match with a phone referee, one on the main screen, a correction, a finish with fewer than three darts, two legs (final), Rumble, quickmatch against the computer; with `DARTS_CAMERA_PICTURES` set. Wait for the approval, merge, tick the roadmap tasks.
