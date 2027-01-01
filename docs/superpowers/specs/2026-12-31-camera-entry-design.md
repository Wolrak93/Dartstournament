# Camera Entry — Design

## Intent

Three USB cameras on the light ring recognise the darts and fill in the visit. The referee
only checks and confirms instead of typing every dart. In a quickmatch, nobody has to walk
to the screen to type three fields.

## Starting Point

The throwaway prototype (branch `feature/camera-live-test`, folder
`prototypes/camera_live_test`) was tested on 2026-12-31 with real darts:

| | Correct | Wrong although reported as sure |
|---|---|---|
| Round 1, live | 153 of 160 | 0 |
| Round 2, live, different darts and flights | 99 of 105 | 0 |
| Both rounds replayed with the final prototype | 261 of 265 | 0 |

Round 2 missed the go/no-go limit of the roadmap (95 of the first 100) by one dart. Joachim
decided to build it in anyway, because the referee confirms every visit. The replayed
result is too optimistic: the detection was improved with these darts.

## Goals

### Camera page (`/cameras`)

Button "Kameras" on the start page, behind the admin PIN like the other pages there. All
texts are German.

1. **Choose** the three cameras from preview pictures. The preview may also show the
   webcam of the laptop; no other step opens it.
2. **Align:** live pictures with a sharpness value per camera. "Belichtung festlegen" fixes
   the exposure; the value is stored and set again at every start.
3. **Calibrate:** the board must be empty. For each camera, click the outer corner of the
   double ring at four wires (20/1, 6/10, 3/19, 11/14). The grid is drawn over the picture;
   accept it or click again.
4. **Switch on and off.** The page shows the state of each camera and the fields of the
   darts in the board, as a quick test without a game.

Calibration, exposure and the switch survive a restart of the app.

**Check at every start:** the program compares the stored grid with the picture of the
empty board. The cameras all have the same serial number, so Windows can swap them after a
restart. It therefore tries every assignment of cameras to calibrations and takes the one
that fits. If none fits, the state is "Bitte neu kalibrieren" and no darts are filled in.
Measured with the recorded pictures: about 300 matching points for the right assignment, at
most 22 for a wrong one; the median error of the right one is below 0.5 mm.

Only cameras of the same type (USB vendor and product id) as the three chosen ones are
opened, so the webcam of the laptop stays off even if Windows numbers the cameras anew.

**Is the board empty?** While the program runs, also between games, it always knows this. After
a start it cannot tell darts from the empty board by itself. It therefore stores the last
picture of the empty board and compares it at the start. If the pictures match, it is ready
at once. If not (darts in the board, other light), the state is "Board leeren, dann tippen" with
the button "Board ist leer", at the entry and on the camera page. The button is also there in
the state "ready", as a way out if the detection got stuck.

### Entry

Applies to matches and the Rumble, on the phone of the referee or on the main screen, and
to the quickmatch on the main screen.

- Every recognised dart appears in the next free slot.
- Every visit is confirmed by hand, also if all darts are sure. An unsure dart does not
  block the confirmation, but the button then says "Bestätigen (1 unsicher)".
- An **unsure dart** is yellow with a question mark. Tapping it offers the detected field and
  up to three neighbouring fields as large buttons, the nearest first; the normal fields
  stay usable. Choosing any field, also the detected one, makes the slot normal.

```
 Dart 1     Dart 2     Dart 3
 [ T20 ]    [ 5 ? ]    [ 20 ]
             yellow
 Dart 2:  ( 5 )  ( 20 )
```

- Any slot can be tapped and corrected. A slot changed by hand is never overwritten.
- Bounce, Robin Hood and darts that were not recognised are entered by hand as today; they
  take the next free slot, and later camera darts follow after them.
- Deleting a camera dart removes it for good, e.g. a false alarm, also after a reload.
- While the cameras are switched on, there are no gaps: after deleting, the later darts move
  up. The order matters, because the last dart decides about a finish.
- If all three slots are full, further camera darts of this visit wait. They move up if a dart
  is deleted, so a false alarm never costs a real dart.
- With a phone referee, the main screen shows the darts as it does today, because the
  phone sends its slots on. It does not mark unsure darts.

### Visits

The camera only knows "a dart landed" and "the board is empty". The backend assigns the
darts to visits:

- The darts between two empty boards are one **camera visit**. Camera visits wait in a queue.
- The entry shows the oldest waiting camera visit. Confirming closes it: darts that still
  land before the board is emptied belong to the closed visit and are ignored.
- If the darts are pulled out before the visit is confirmed, the slots stay as they are.
  If the next player already throws, those darts wait and appear after the confirmation.
- **Correcting the last visit** ("Letzten Wurf korrigieren") brings its camera darts back
  into the slots; the visit that was waiting moves back behind it. This works for all
  visits of the same leg.
- A **new game or a new leg** starts with an empty queue. Darts thrown before the entry is
  open (warm-up, bull throw) do not count. Darts still in the board at this moment are
  ignored until it is empty.
- A visit that was entered completely by hand is remembered as "no camera darts". Correcting it
  later does not pull in the darts of the next player.
- Reloading the page, or moving the entry between phone and main screen, keeps the camera
  darts. Corrections that were not confirmed are lost, as today.
- Visits of the computer opponent have no camera darts.
- There is one board: the darts go to the game whose entry was opened last. A device that only
  reconnects, e.g. a phone that wakes up, does not take the darts away from another one.

### State during a game

A small line at the entry, only if the cameras are switched on:

| State | Text |
|---|---|
| ready | "Kamera bereit" |
| starting | "Kamera startet ..." |
| board not known to be empty | "Board leeren, dann tippen" with the button "Board ist leer" |
| a camera has no picture | "Kamera ohne Bild – bitte von Hand eingeben" |
| the picture never gets quiet | "Kamera sieht zu viel Bewegung – bitte von Hand eingeben" |
| no assignment fits | "Kamera neu kalibrieren – bitte von Hand eingeben" |
| program stopped | "Kamera ausgefallen – bitte von Hand eingeben" |
| this device has no connection to the backend | "Keine Verbindung zur Kamera – bitte von Hand eingeben" |
| another device gets the darts | "Kamera wird an einem anderen Gerät benutzt" with the button "Hier benutzen" |

In the state "ready", and if camera darts are in the slots, "Board ist leer" first asks
"Board wirklich leer?" with the buttons "Ja" and "Nein".

In every state, the entry by hand works as before. After every fault, also after too much
movement, no further darts of the running visit are filled in; otherwise a dart that was typed
in the meantime would appear twice. The detection goes on by itself with the next empty board.
After a lost connection, the darts that landed meanwhile are filled in unless a dart typed
meanwhile is still in a slot, and if several visits were confirmed meanwhile, they count as
"no camera darts" and the running visit is entered by hand.

## Non-Goals

- Confirming visits automatically
- Bull throw, bounce and Robin Hood by camera
- Recognising that a player threw while it was another player's turn. If the first player
  misses the board with all darts and the visit is confirmed only after the next player has
  thrown, the darts of the next player appear one visit too early; the referee deletes them
  and types them in the next visit
- Automatic scoring of darts that hang on each other or fall out: after a dart falls out,
  the rest of the visit is entered by hand
- Two darts that land within about one second: the camera may see them as one, and the missing one is
  entered by hand. In the live test, two seconds between the darts were enough
- Other numbers of cameras than three, and other boards or positions than the current one
  (the calibration does not depend on them, but nobody has tested it)

## Anti-Goals

- An unsure dart that looks like a sure one
- A camera problem that stops or delays a match
- Any change for somebody who does not use the cameras: without them, the entry looks and
  behaves exactly as today

## Constraints

- Offline on the Windows laptop. All three cameras run together on one USB hub only with
  compressed video (MJPG at 1280x720), and the format has to be set after size and frame rate.
- Another program that uses a camera (e.g. the Windows camera app) blocks it. The camera page
  says so if a camera cannot be opened.
- The dev server reloads on every change of the backend. The camera program must end together
  with the backend process that started it, so that it never blocks the cameras.
- On Windows, `uvicorn --reload` uses an event loop without asyncio subprocesses.
- An existing `darts.db` must keep working without a manual step.
- No camera may be needed to run the tests or the app.

## Approaches

**1. Detection as a separate program that the backend starts (chosen).** Reading three
cameras and calculating takes noticeable computing time. In its own process, it slows
nothing down, and a crash does not affect the tournament. Price: messages between two
programs. Joachim approved this in the conversation.

**2. Detection inside the backend.** Fewer parts, but a fault in a camera driver could take
down the running tournament.

**3. A separate program that the user starts.** Simplest to build, but one more window to
think of on tournament day.

For the owner of the queue, the backend was chosen over the entry device: a reload or a
change between phone and main screen would otherwise lose the darts.

## Building Blocks

### Backend

- `app/camera/`: detection, ported from the prototype (board geometry, calibration, line
  search, tracker) plus the worker program. OpenCV is imported only by the worker, so the
  app still starts if it is missing.
- The worker is a child process with JSON lines on stdin and stdout. It ends when its stdin
  closes. The backend reads it in a thread and restarts it after a crash, at most three
  times in a row; then the state is "program stopped" until it is switched on again.
- `camera_settings`: new table with one row (switch, type of the chosen cameras, exposures,
  calibrations). It is created automatically like all tables. The pictures of the empty board are
  files next to the database and not part of git.
- The tracker of the prototype ignores everything after three hits. This limit is dropped.
- A service holds the queue in memory. A restart of the backend starts with an empty queue.
- Setup endpoints under `/camera` need the admin PIN.
- `WS /ws/camera`: the entry device sends which visit it is entering, and receives the state
  and the darts of that visit after every change. It has the same access rules as the
  other WebSocket channels, i.e. none.

The entry identifies itself with game (`match:12`, `rumble:3`, `quickmatch:<id>`), leg and
number of the visits already recorded. A quickmatch has no id today; it gets a random one, and a
new one for a rematch.

The service keeps a queue of camera visits and, for the current game and leg, a table "visit
number → camera visit or none". It shows the entry of the table for the current number, or the
front of the queue if the number is not in the table.

| Message of the entry, compared with the current one | Effect |
|---|---|
| other game or leg | empty queue and table, wait for an empty board |
| same number | nothing, the shown camera visit is sent again |
| higher number | the shown camera visit, or "none", is written into the table for the old number, unless it is already there; it no longer changes |
| lower number | nothing is moved: the table already has the camera visit of this number |

So a correction, a repeated correction, and an outdated number of a phone that wakes up need
no special treatment. The number can jump by two in a quickmatch against the computer.

A message says whether the entry was opened or only reconnected. Opening makes the device the
owner of the camera; a reconnected device that is not the owner only gets the answer that the camera
is in use elsewhere. The entry of the main screen counts as opened when it appears,
also after taking over from the phone.

Further messages of the entry: a camera dart was deleted, and "Board ist leer".

A dart in a message has an id, the field in the notation of the buttons (`T20`, `B`, `BE`,
`0`), `sure`, and the neighbouring fields. Neighbours are the fields within 8 mm of the
calculated point, nearest first. In the replay, the right field was the first neighbour for all
four remaining errors.

### Frontend

- One hook for `/ws/camera` and one shared set of rules that merges camera darts and manual
  entries into three slots. The entries of the main screen (`DartFieldSelector`) and of the
  phone (`DartPad`) both use them; they keep their own look.
- On the phone, slots can be tapped only while the cameras are switched on.
- The camera page.

## Acceptance

- The ported detection reaches at least 261 of 265 on the recorded darts, with none wrong
  although sure. The number comes from `replay.py` in the prototype, which also documents which
  calibration belongs to which picture. It moves to `backend/scripts`. The pictures stay outside of
  git, in `prototypes/camera_live_test/data` of the camera worktree. **Do not delete this
  folder with the branch.**
- Automatic tests use simulated camera pictures and cover: detection, reflection in one
  camera, swapped cameras, a start with darts in the board, a fourth hit after a false alarm, every
  row of the table above, opened and reconnected devices, crash and restart of the worker, and the
  slot rules on both entries.
- A trial tournament with the cameras: Vorrunde, KO, Rumble with a phone referee and on the main
  screen, and a quickmatch against the computer.

## Left to the Builder

- Message format between backend and worker, and the names of the endpoints
- Look of the camera page within the style of the player management
- How the pictures get to the camera page; a few per second are enough
- For the trial tournament: an environment variable with a folder in which the pictures of
  every dart are stored, so that errors can be examined. Off by default
