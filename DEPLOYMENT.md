# Deployment Guide — Backsberger Open

## Prerequisites

- Python 3.12+ with [uv](https://docs.astral.sh/uv/) installed
- Node.js 20+ with npm

## Backend Setup

```bash
cd backend
uv sync
```

## Frontend Setup

```bash
cd frontend
npm install
```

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

The Windows firewall must allow inbound connections on port 5173. On
company-managed PCs this may be blocked by policy; use a private PC instead.

## Remote Access (Cloudflare Tunnel)

To make the mobile interface reachable without a shared network:

```bash
cloudflared tunnel --url http://localhost:5173
```

Open the printed `https://….trycloudflare.com` address on the phone and append
`/mobile/login`. API calls and WebSockets go through the same tunnel. The URL is
public: anyone who knows it can reach the whole app, including the main screen.
Do not run a tunnel on a company PC without approval from IT.
