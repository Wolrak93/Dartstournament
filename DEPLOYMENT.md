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

The app also runs without them, but without pictures and audio. The backend looks for
the folders only when it starts, so restart it after copying them.

## Backend Setup

```bash
cd backend
uv sync
```

For development, also install the test tools and the linter (pytest, ruff):

```bash
uv sync --extra dev
```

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

## Phone Access (Same Network)

1. Start the frontend so that it accepts connections from the network:

   ```bash
   cd frontend
   npm run dev -- --host
   ```

2. Open the "Network" address printed by Vite on the phone and append
   `/mobile/login`, e.g. `http://192.168.1.20:5173/mobile/login`.

The Windows firewall must allow inbound connections on port 5173. Set the Wi-Fi network
to "Private" in the Windows settings and allow access for private networks if Windows
asks. On company-managed PCs this may be blocked by policy; use a private PC instead.

Phones and PC must be in the same network. Guest networks often separate the devices
from each other. Test the access with a phone before the tournament.

## Remote Access (Cloudflare Tunnel)

To make the mobile interface reachable without a shared network:

```bash
cloudflared tunnel --url http://localhost:5173
```

Open the printed `https://….trycloudflare.com` address on the phone and append
`/mobile/login`. API calls and WebSockets go through the same tunnel. The URL is
public: anyone who knows it can reach the whole app, including the main screen.
Do not run a tunnel on a company PC without approval from IT.
