# Deployment Guide — Backsberger Open

## Prerequisites

- Git
- [uv](https://docs.astral.sh/uv/) (downloads the required Python 3.13 if it is missing)
- Node.js 20.19+ or 22.12+ with npm

On a new Windows PC, run these commands in the Command Prompt and reopen it afterwards:

```bat
winget install Git.Git
winget install OpenJS.NodeJS.LTS
winget install astral-sh.uv
```

## Getting the Code

`master` holds the latest stable release:

```bash
git clone -b master https://github.com/Wolrak93/Dartstournament.git
cd Dartstournament
```

## Copying the Media Files

Photos, sounds and music are not part of the repository. Copy these three folders by
hand (about 70 MB, e.g. on a USB stick) from a PC that already has them:

```text
Dartstournament/
└── user_input/
    ├── pics/    # player photos
    ├── sound/   # score announcements
    └── music/   # walk-on music
```

The app also runs without them, but without pictures and audio. Photos and music that
are uploaded in the player management are stored in the same folders under new names;
the old files stay.

## Backend Setup

```bash
cd backend
uv sync
```

For development, also install the test tools and the linter (pytest, ruff):

```bash
uv sync --extra dev
```

After an update, run `uv sync` again (`uv run` also does it by itself). The first start
after the update with the cameras needs internet once, because OpenCV is downloaded.

## Frontend Setup

```bash
cd frontend
npm install
```

## Creating the Players

The database (`backend/darts.db`) is not part of the repository either. Create it with
all known players:

```bash
cd backend
uv run python seed.py
```

Run this only once per database: every further run adds all players again. Skip it if
you copy an existing `darts.db` from another PC. Copy that file only while the backend
is stopped.

## Setting Player PINs

Before the tournament starts, assign a 4-digit PIN to each player so they can log in on the mobile interface.
For single players, use "Spieler verwalten" on the start page. New players, titles, photos,
music and texts are maintained there as well. To set all PINs at once, use the script:

1. Open `backend/scripts/set_pins.py` and edit the `PINS` dictionary:

   ```python
   PINS: dict[str, str] = {
       "Lars":    "1234",
       "Mike":    "5678",
       "Philipp": "9012",
       # ...
   }
   ```

   Each key must match the player's exact name as stored in the database.

2. Run the script from the `backend/` directory:

   ```bash
   cd backend
   uv run python scripts/set_pins.py
   ```

3. The script prints which players were updated and warns about any names not found in the database.

Do not commit real PINs to the repository.

Spectators do not need a prepared PIN: they register themselves on the login page
("Als Zuschauer mitmachen") and choose name and PIN there. They never appear in the
player selection of a new tournament.

## Running the App

**Backend:**

```bash
cd backend
uv run uvicorn app.main:app --port 8000
```

**Frontend:**

```bash
cd frontend
npm run dev
```

The frontend forwards every request under `/api` (including WebSockets) to the
backend at `http://127.0.0.1:8000`. Only the frontend port has to be reachable
from other devices. Set `VITE_API_URL` only if the backend runs elsewhere.

Main screen: `http://localhost:5173`

### Admin PIN

The start page, "Neues Turnier", the player management, the setup of a quickmatch and the
camera page are protected by an admin PIN.
The first visitor sets it, so open the start page right after the installation. The
browser then stays unlocked for 24 hours; "Sperren" ends that at once.

A forgotten PIN can be removed on the PC. The start page then asks for a new one:

```bash
cd backend
uv run python scripts/reset_admin_pin.py
```

## Cameras

Optional: three USB cameras on the light ring recognise the darts. Without them, everything
works as before.

1. Connect the three cameras to the laptop, if necessary through one USB hub.
2. Close every other program that uses a camera (e.g. Teams, the Windows camera app):
   only one program at a time can open a camera.
3. Open "Kameras" on the start page, then "Kameras einrichten":
   1. Tap the pictures of the three cameras at the board, not the webcam of the laptop.
   2. Turn the cameras until each one shows the whole board, and focus them until the
      value is as high as possible. Switch on the light ring before "Belichtung festlegen".
      From now on, the cameras must not move.
   3. Empty the board. For each camera, click the four wires named on the page, each at
      the outer edge of the double ring. Accept the grid only if it lies exactly on the
      wires.
4. The cameras are now switched on. Empty the board and tap "Board ist leer" if the page
   asks for it. Then throw some darts and compare the fields on the page with the board.

The setup survives a restart of the app. If the page says "Bitte neu kalibrieren", first
check that the light ring is on and that nothing blocks the view of the cameras; the
detection then goes on by itself. Otherwise, or if a camera was moved, repeat the setup.
If the setup page is closed or the laptop sleeps for more than 15 seconds, an unfinished
setup is dropped.

During a game, a line at the entry shows the state of the cameras:

- "Board ist leer" helps if the detection got stuck. Tap it only when no dart is in the
  board: darts in it would not be recognised. If the board is already known to be empty, or
  the visit has darts of the cameras, the app asks again.
- Only one device gets the darts. If the device that should get them shows "Kamera wird an
  einem anderen Gerät benutzt", tap "Hier benutzen" there.
- "Keine Verbindung zur Kamera" means that this device has lost the connection to the
  laptop. Enter the darts by hand; the app connects again by itself.

The backend runs the cameras in a program of its own and stores pictures of the empty
board in `backend/camera_data/`.

To examine detection errors, set `DARTS_CAMERA_PICTURES` before starting the backend
(off by default), e.g. in the Command Prompt:

```bat
set DARTS_CAMERA_PICTURES=C:\darts-pictures
```

For every recognised dart, each camera then stores a picture before and after it: six
pictures of about 130 KB, so about 0.8 MB per dart. An evening with 3000 darts needs about
2.4 GB. Use an absolute path outside of the repository. The pictures can show people, so
delete them after the check.

## Phone Access (Same Network)

1. Start the frontend so that it accepts connections from the network:

   ```bash
   cd frontend
   npm run dev -- --host
   ```

2. Open the "Network" address printed by Vite on the phone and append
   `/mobile/login`, e.g. `http://192.168.1.20:5173/mobile/login`.

### Windows Firewall

Windows asks for permission when Node.js accepts connections for the first time. Allow
it for the network type that the Wi-Fi currently has ("Public" or "Private"). The
permission applies only to the selected types: if the Wi-Fi is switched to another type
later, the phones can no longer connect. So leave the type as it is once a phone works.

If phones cannot connect, allow the port for all network types. Run this once in
PowerShell as administrator:

```powershell
New-NetFirewallRule -DisplayName "Backsberger Open" -Direction Inbound -Protocol TCP -LocalPort 5173 -Action Allow
```

If it still does not work, look for blocking "Node.js" entries in the inbound rules of
the Windows firewall. They take precedence over the rule above and are created when the
permission request is declined.

Company-managed PCs may ignore local firewall rules. Use a private PC as the server
instead.

### Before the Tournament

- Phones and PC must be in the same network. Guest networks often separate the devices
  from each other. Test the access with a phone at the venue.
- Turn off standby on the PC, otherwise all phones lose the connection.
- The address of the PC can change, especially in another Wi-Fi. Use the address that
  Vite prints on the day, or reserve a fixed one in the router.
- Referee phones: set a long display timeout and keep them charged. If a phone fails,
  "Eingabe übernehmen" on the main screen brings the entry back to the PC.
- After reloading the main screen, click once on the page. Otherwise the browser blocks
  the sounds.
- Everyone in the network can open the screens of a running tournament, including the
  score entry. Only the start page needs the admin PIN.

## Remote Access (Cloudflare Tunnel)

To make the mobile interface reachable without a shared network:

```bash
cloudflared tunnel --url http://localhost:5173
```

Open the printed `https://….trycloudflare.com` address on the phone and append
`/mobile/login`. API calls and WebSockets go through the same tunnel. The URL is
public: anyone who knows it can reach the app, including the screens of a running
tournament. Set the admin PIN before starting the tunnel.
Do not run a tunnel on a company PC without approval from IT.
