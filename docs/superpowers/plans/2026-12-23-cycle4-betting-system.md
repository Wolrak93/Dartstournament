# Cycle 4 — Betting System (¥$) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Players and spectators bet ¥$ on matches from their phones; the main screen shows pots, odds, the leaderboard and printable certificates.

**Architecture:** All money rules live in one pure module (`services/betting.py`). Balances are never stored: they are derived from bets and match results on every request, so an undo corrects them automatically. A new router serves phones and the main screen; a `betting_update` WebSocket event makes both reload.

**Tech Stack:** FastAPI, SQLAlchemy (async, SQLite), pytest; React, TypeScript, Vite, Vitest + Testing Library. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-23-cycle4-betting-system-design.md`

---

## Working Rules

- One feature branch per task, created from `development`: `git switch development && git switch -c <branch>`.
- **Never merge without the user's explicit approval.** Each task ends with a summary and a request to test. After approval: `git switch development && git merge --no-ff <branch>`, `git branch -d <branch>`, `git push origin development`, tick the task in `TODO.md`. Feature branches are never pushed.
- Commit messages end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
- Code, comments and docs in English; UI texts in German.
- Baseline before Cycle 4: 459 backend tests, 187 frontend tests, 0 ESLint errors (1 known warning), 31 `ruff` findings (all E501, in files that existed before). New code must not add findings.

**Full backend test run** (about 100 s in one process, so run two halves in parallel; both must report `passed`):

```bash
cd backend
uv run python -m pytest tests -q --ignore-glob='*test_api_*' &
uv run python -m pytest tests -q -k test_api &
wait
uv run ruff check . --statistics
```

**Full frontend check:**

```bash
cd frontend
npm run test:run & npm run lint & npx tsc -b & wait
```

**Manual checks:** never use ports 8000 or 5173 (the user's own servers, real database). Copy `backend/darts.db` into a temporary directory, start the backend from that directory on port 8011 and Vite on port 5181 with `VITE_API_URL=http://127.0.0.1:8011`. Confirm in the backend log that it listens on 8011 before any write request.

---

## File Map

| File | Task | Responsibility |
|---|---|---|
| `backend/app/models/player.py`, `schemas/player.py` | 30 | `is_spectator` |
| `backend/app/routers/mobile.py`, `schemas/mobile.py` | 30, 31 | Registration; helpers made public |
| `frontend/src/mobile/screens/RegisterForm.tsx` + `.css` | 30 | Registration form |
| `backend/app/models/bet.py` | 31 | New `Bet`, `BettingAccount` removed |
| `backend/app/services/betting.py` | 31 | Money rules (pure) |
| `backend/app/repositories/bet_repo.py` | 31 | Bet storage, betting lock |
| `backend/app/schemas/betting.py` | 31 | API types (`schemas/bet.py` removed) |
| `backend/app/routers/betting.py` | 31 | All betting endpoints |
| `backend/app/database.py` | 30, 31 | Migrations |
| `frontend/src/utils/money.ts` | 32 | ¥$ and odds formatting |
| `frontend/src/components/BettingLeaderboard.tsx` + `.css` | 32 | Leaderboard for phone and main screen |
| `frontend/src/mobile/betting/*` | 32 | Bet card, running match, own bets |
| `frontend/src/mobile/screens/WettenPage.tsx` + `.css` | 32 | Page with three tabs |
| `frontend/src/hooks/useBetting.ts` | 33 | Loads the betting overview for the main screen |
| `frontend/src/components/OddsBar.tsx` + `.css` | 33 | Odds bar |
| `frontend/src/screens/BettingScreen.tsx` + `.css` | 33 | "¥$" tab |
| `frontend/src/screens/CertificatesScreen.tsx` + `.css` | 34 | Print view |

---

## Task 30: Spectator Registration

**Branch:** `feature/spectator-registration`

**Files:**
- Modify: `backend/app/models/player.py`, `backend/app/database.py`, `backend/app/schemas/player.py`, `backend/app/schemas/mobile.py`, `backend/app/routers/mobile.py`
- Test: `backend/tests/test_mobile.py`
- Create: `frontend/src/mobile/screens/RegisterForm.tsx`, `frontend/src/mobile/screens/RegisterForm.css`
- Modify: `frontend/src/mobile/screens/LoginScreen.tsx`, `frontend/src/screens/SetupScreen.tsx`, `frontend/src/api/types.ts`, `frontend/src/api/client.ts`, `DEPLOYMENT.md`
- Test: `frontend/src/__tests__/LoginScreen.test.tsx`, `frontend/src/__tests__/SetupScreen.test.tsx`

- [ ] **Step 1: Write the failing backend tests**

Append to `backend/tests/test_mobile.py`:

```python
# --- POST /mobile/auth/register ---


def _register(client: TestClient, name: str, pin: str = "4711"):
    return client.post("/mobile/auth/register", json={"name": name, "pin": pin})


def test_register_creates_spectator_who_can_log_in(client: TestClient):
    resp = _register(client, "  Anna ")
    assert resp.status_code == 201
    body = resp.json()
    assert body["name"] == "Anna"

    me = client.get("/mobile/me", headers={"Authorization": f"Bearer {body['token']}"})
    assert me.json()["name"] == "Anna"

    login = {"player_id": body["player_id"], "pin": "4711"}
    assert client.post("/mobile/auth/login", json=login).status_code == 200

    players = client.get("/players").json()
    assert [(p["name"], p["is_spectator"]) for p in players] == [("Anna", True)]


def test_register_rejects_taken_name(client: TestClient):
    client.post("/players", json={"name": "Jörg"})
    resp = _register(client, " JÖRG ")
    assert resp.status_code == 409
    assert resp.json()["code"] == "name_taken"


@pytest.mark.parametrize(
    ("name", "pin"), [("Anna", "123"), ("Anna", "12a4"), ("   ", "1234")]
)
def test_register_validates_input(client: TestClient, name: str, pin: str):
    assert _register(client, name, pin).status_code == 422


def test_regular_players_are_no_spectators(client: TestClient):
    created = client.post("/players", json={"name": "Lars"}).json()
    assert created["is_spectator"] is False
```

- [ ] **Step 2: Run them to verify they fail**

Run (in `backend/`): `uv run python -m pytest tests/test_mobile.py -q -k "register or spectators"`
Expected: FAIL (404 for the endpoint, `KeyError: 'is_spectator'`).

- [ ] **Step 3: Implement the backend**

`backend/app/models/player.py` — import `Boolean` and add after `pin`:

```python
    # Registered on the phone as a guest; hidden in the player selection.
    is_spectator: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
```

`backend/app/database.py` — in `init_db()`, directly after the `pin` migration (`columns` still holds the columns of `players`):

```python
        if "is_spectator" not in columns:
            await conn.execute(
                text(
                    "ALTER TABLE players "
                    "ADD COLUMN is_spectator BOOLEAN NOT NULL DEFAULT 0"
                )
            )
```

`backend/app/schemas/player.py` — add to `PlayerRead`:

```python
    is_spectator: bool
```

`backend/app/schemas/mobile.py` — replace the import line and add the request after `MobileLoginRequest`:

```python
from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints
```

```python
class MobileRegisterRequest(BaseModel):
    name: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=30)
    ]
    pin: str = Field(..., pattern=r"^[0-9]{4}$")
```

`backend/app/routers/mobile.py` — import `conflict` from `app.exceptions`, `list_all_players` from `app.repositories.player_repo`, `MobileRegisterRequest` from the schemas, and add after `mobile_login`:

```python
@router.post("/auth/register", response_model=MobileLoginResponse, status_code=201)
async def mobile_register(
    body: MobileRegisterRequest, db: AsyncSession = Depends(get_db)
):
    """Create a spectator account and log in directly."""
    # Compared in Python: SQLite ignores the case of ASCII letters only.
    taken = {p.name.strip().casefold() for p in await list_all_players(db)}
    if body.name.casefold() in taken:
        raise conflict("Dieser Name ist schon vergeben.", "name_taken")
    player = Player(name=body.name, pin=body.pin, is_spectator=True)
    db.add(player)
    await db.commit()
    token = create_mobile_token(player_id=player.id, name=player.name)
    return MobileLoginResponse(token=token, player_id=player.id, name=player.name)
```

- [ ] **Step 4: Run the backend tests**

Run: `uv run python -m pytest tests/test_mobile.py tests/test_api_players.py -q`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend
git commit -m "feat: add spectator self-registration endpoint"
```

- [ ] **Step 6: Write the failing frontend tests**

`frontend/src/api/types.ts` — add to `Player`:

```ts
  is_spectator: boolean
```

Update all fixtures so that they match the type:

```bash
cd frontend
sed -i -E 's/championship_count: ([0-9]+)/championship_count: \1, is_spectator: false/' src/__tests__/*.test.tsx
```

`frontend/src/__tests__/LoginScreen.test.tsx` — add `mobileRegister: vi.fn(),` to the client mock and these tests:

```tsx
  const openForm = async () => {
    render(<MemoryRouter><LoginScreen /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: /als zuschauer mitmachen/i }))
    fireEvent.change(screen.getByLabelText('Dein Name'), { target: { value: ' Anna ' } })
    fireEvent.change(screen.getByLabelText(/wähle eine pin/i), { target: { value: '4711' } })
  }

  it('registers a new spectator and logs in', async () => {
    const { mobileRegister } = await import('../api/client')
    vi.mocked(mobileRegister).mockResolvedValue({ token: 'tok', player_id: 11, name: 'Anna' })
    await openForm()
    fireEvent.click(screen.getByRole('button', { name: /mit 1000 ¥\$ starten/i }))
    await waitFor(() => expect(getStoredPlayerName()).toBe('Anna'))
    expect(mobileRegister).toHaveBeenCalledWith('Anna', '4711')
    expect(getStoredPlayerId()).toBe(11)
  })

  it('shows why a registration failed', async () => {
    const { mobileRegister } = await import('../api/client')
    vi.mocked(mobileRegister).mockRejectedValue(new Error('Dieser Name ist schon vergeben.'))
    await openForm()
    fireEvent.click(screen.getByRole('button', { name: /mit 1000 ¥\$ starten/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Dieser Name ist schon vergeben.')
  })
```

`frontend/src/__tests__/SetupScreen.test.tsx` — add:

```tsx
  it('does not offer spectators as players', async () => {
    const [first, second] = makePlayers(2)
    vi.mocked(getPlayers).mockResolvedValue([first, { ...second, is_spectator: true }])

    renderSetup()

    expect(await screen.findByText('Player 1')).toBeInTheDocument()
    expect(screen.queryByText('Player 2')).not.toBeInTheDocument()
  })
```

- [ ] **Step 7: Run them to verify they fail**

Run (in `frontend/`): `npx vitest run src/__tests__/LoginScreen.test.tsx src/__tests__/SetupScreen.test.tsx`
Expected: the three new tests FAIL.

- [ ] **Step 8: Implement the frontend**

`frontend/src/api/client.ts` — after `mobileLogin`:

```ts
export const mobileRegister = (name: string, pin: string): Promise<MobileLoginResponse> =>
  apiPost<MobileLoginResponse>('/mobile/auth/register', { name, pin })
```

Create `frontend/src/mobile/screens/RegisterForm.tsx`:

```tsx
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { mobileRegister } from '../../api/client'
import { setToken } from '../mobileAuth'
import './RegisterForm.css'

/** Lets a guest create an own account and logs in directly. */
export default function RegisterForm({ onCancel }: { onCancel: () => void }) {
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const trimmedName = name.trim()
  const isComplete = trimmedName !== '' && pin.length === 4

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (!isComplete) return
    setLoading(true)
    setError(null)
    try {
      const response = await mobileRegister(trimmedName, pin)
      setToken(response.token, response.player_id, response.name)
      navigate('/mobile')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registrierung fehlgeschlagen.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <form className="register-form" onSubmit={(event) => void handleSubmit(event)}>
      <h1 className="register-title">Als Zuschauer mitmachen</h1>
      <label className="register-field">
        Dein Name
        <input
          value={name}
          maxLength={30}
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label className="register-field">
        Wähle eine PIN (4 Ziffern)
        <input
          value={pin}
          inputMode="numeric"
          autoComplete="off"
          onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 4))}
        />
      </label>
      {error !== null && (
        <p className="register-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="register-submit" disabled={!isComplete || loading}>
        {loading ? 'Lädt…' : 'Mit 1000 ¥$ starten'}
      </button>
      <p className="register-hint">Merk dir die PIN, du brauchst sie beim nächsten Login.</p>
      <button type="button" className="register-cancel" onClick={onCancel}>
        ← Zurück zum Login
      </button>
    </form>
  )
}
```

Create `frontend/src/mobile/screens/RegisterForm.css`:

```css
/* RegisterForm — spectator registration on the login page */

.register-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
  max-width: 320px;
  margin: 60px auto;
}

.register-title {
  margin: 0;
  font-size: 1.35rem;
  letter-spacing: normal;
  text-align: center;
}

.register-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.85rem;
}

.register-field input {
  padding: 11px;
  background: #1a1a2e;
  border: 1px solid #374151;
  border-radius: 8px;
  color: #f3f4f6;
  font: inherit;
  font-size: 1.1rem;
}

.register-submit {
  padding: 13px;
  background: #fbbf24;
  border: none;
  border-radius: 9px;
  color: #1a1a2e;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}

.register-submit:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.register-hint {
  font-size: 0.8rem;
  text-align: center;
}

.register-error {
  color: #fecaca;
}

.register-cancel {
  padding: 10px;
  background: none;
  border: none;
  color: #4fc3f7;
  font: inherit;
  cursor: pointer;
}
```

`frontend/src/mobile/screens/LoginScreen.tsx` — import `RegisterForm from './RegisterForm'`, add the state `const [registering, setRegistering] = useState(false)`, add before `return (`:

```tsx
  if (registering) return <RegisterForm onCancel={() => setRegistering(false)} />
```

and after the "Anmelden" button:

```tsx
      <p style={{ margin: '24px 0 10px' }}>Zum ersten Mal hier?</p>
      <button
        type="button"
        onClick={() => setRegistering(true)}
        style={{ width: '100%', padding: 12, background: 'none', color: '#4fc3f7', border: '1px solid #4fc3f7', borderRadius: 8, fontSize: 14, fontWeight: 'bold', cursor: 'pointer' }}
      >
        Als Zuschauer mitmachen
      </button>
```

`frontend/src/screens/SetupScreen.tsx` — replace `.then(setPlayers)`:

```tsx
      .then((all) => setPlayers(all.filter((player) => !player.is_spectator)))
```

`DEPLOYMENT.md` — add at the end of "Setting Player PINs":

```markdown
Spectators do not need a prepared PIN: they register themselves on the login page
("Als Zuschauer mitmachen") and choose name and PIN there. They never appear in the
player selection of a new tournament.
```

- [ ] **Step 9: Run the full frontend check**

Expected: all tests pass, no type errors, no new lint findings.

- [ ] **Step 10: Commit, full backend run, ask for approval**

```bash
git add frontend DEPLOYMENT.md
git commit -m "feat: let spectators register on the login page"
```

Run the full backend test run. Then summarise and ask the user to test. Merge only after approval.

---

## Task 31: Betting Backend

**Branch:** `feature/betting-backend`

**Files:**
- Modify: `backend/app/models/bet.py`, `models/__init__.py`, `models/player.py`, `models/match.py`, `database.py`, `schemas/__init__.py`, `exceptions.py`, `websocket.py`, `main.py`, `repositories/match_repo.py`, `repositories/tournament_repo.py`, `routers/matches.py`, `routers/mobile.py`, `routers/tournaments.py`
- Create: `backend/app/services/betting.py`, `repositories/bet_repo.py`, `schemas/betting.py`, `routers/betting.py`
- Delete: `backend/app/schemas/bet.py`
- Test: `backend/tests/test_models.py`, create `backend/tests/test_betting.py`, `test_betting_migration.py`, `test_api_betting.py`

### Part A: Data model and migration

- [ ] **Step 1: Write the failing model and migration tests**

In `backend/tests/test_models.py`: change the import to `from app.models.bet import Bet`, add `from sqlalchemy.exc import IntegrityError`, and replace the whole class `TestBettingModels`:

```python
class TestBettingModels:
    async def test_only_one_bet_per_person_and_match(self, db_session: AsyncSession):
        p1 = await _create_player(db_session, "BetP1")
        p2 = await _create_player(db_session, "BetP2")
        bettor = await _create_player(db_session, "Bettor")
        tournament = await _create_tournament(db_session)
        match = Match(
            tournament_id=tournament.id,
            round_type=RoundType.vorrunde,
            round_number=1,
            player1_id=p1.id,
            player2_id=p2.id,
            starting_score_p1=301,
            starting_score_p2=301,
        )
        db_session.add(match)
        await db_session.flush()
        assert match.betting_closed is False

        bet = {"match_id": match.id, "player_id": bettor.id}
        db_session.add(Bet(**bet, side=1, amount=100))
        await db_session.flush()

        db_session.add(Bet(**bet, side=2, amount=50))
        with pytest.raises(IntegrityError):
            await db_session.flush()
```

Create `backend/tests/test_betting_migration.py`:

```python
"""The unused betting tables of Cycle 1 are replaced at startup."""

from __future__ import annotations

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

import app.database as database
import app.models  # noqa: F401

_LEGACY_TABLES = [
    "CREATE TABLE players (id INTEGER PRIMARY KEY, name VARCHAR(100) NOT NULL)",
    "CREATE TABLE betting_accounts (id INTEGER PRIMARY KEY, name VARCHAR(100))",
    "CREATE TABLE bets (id INTEGER PRIMARY KEY, account_id INTEGER, amount FLOAT)",
]


@pytest.fixture
async def legacy_engine(tmp_path, monkeypatch):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path.as_posix()}/old.db")
    async with engine.begin() as conn:
        for statement in _LEGACY_TABLES:
            await conn.execute(text(statement))
    monkeypatch.setattr(database, "engine", engine)
    yield engine
    await engine.dispose()


async def _columns(engine, table: str) -> set[str]:
    async with engine.connect() as conn:
        result = await conn.execute(text(f"PRAGMA table_info({table})"))
        return {row[1] for row in result.fetchall()}


async def test_empty_legacy_tables_are_replaced(legacy_engine):
    await database.init_db()
    await database.init_db()  # a second start must not change anything

    assert await _columns(legacy_engine, "betting_accounts") == set()
    assert await _columns(legacy_engine, "bets") == {
        "id", "match_id", "player_id", "side", "amount",
    }
    assert "is_spectator" in await _columns(legacy_engine, "players")
    assert "betting_closed" in await _columns(legacy_engine, "matches")


async def test_legacy_rows_are_never_dropped(legacy_engine):
    async with legacy_engine.begin() as conn:
        await conn.execute(text("INSERT INTO betting_accounts (name) VALUES ('Lars')"))

    with pytest.raises(RuntimeError, match="betting_accounts"):
        await database.init_db()
    assert "name" in await _columns(legacy_engine, "betting_accounts")
    assert "account_id" in await _columns(legacy_engine, "bets")
```

- [ ] **Step 2: Run them to verify they fail**

Run: `uv run python -m pytest tests/test_models.py tests/test_betting_migration.py -q`
Expected: FAIL (`betting_closed` and the new `Bet` columns do not exist).

- [ ] **Step 3: Implement models and migration**

Replace `backend/app/models/bet.py`:

```python
from sqlalchemy import ForeignKey, Integer, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class Bet(Base):
    """Bet of one person on one side of a match.

    Payouts and balances are not stored, see app/services/betting.py.
    """

    __tablename__ = "bets"
    __table_args__ = (UniqueConstraint("match_id", "player_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    match_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("matches.id"), nullable=False
    )
    # The person who bets (player or spectator)
    player_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("players.id"), nullable=False
    )
    # 1: player1 (+ player3), 2: player2 (+ player4)
    side: Mapped[int] = mapped_column(Integer, nullable=False)
    amount: Mapped[int] = mapped_column(Integer, nullable=False)  # whole ¥$
```

- `backend/app/models/__init__.py`: import only `Bet`, remove `"BettingAccount"` from `__all__`.
- `backend/app/models/player.py`: remove the `betting_account` relationship.
- `backend/app/models/match.py`: add to `Match` after `status`:

```python
    # Set at the walk-on, while the status is still pending.
    betting_closed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
```

- Delete `backend/app/schemas/bet.py`; remove its import block and the six `Bet…` names from `backend/app/schemas/__init__.py`.

`backend/app/database.py`: import `AsyncConnection` from `sqlalchemy.ext.asyncio`, add before `init_db()`:

```python
async def _drop_legacy_betting_tables(conn: AsyncConnection) -> None:
    """Remove the betting tables of Cycle 1, which no code ever wrote to."""
    result = await conn.execute(
        text("SELECT name FROM sqlite_master WHERE type = 'table'")
    )
    existing = {row[0] for row in result.fetchall()}
    if "betting_accounts" not in existing:
        return
    legacy = [table for table in ("bets", "betting_accounts") if table in existing]
    for table in legacy:
        rows = await conn.execute(text(f"SELECT COUNT(*) FROM {table}"))
        if rows.scalar_one() > 0:
            raise RuntimeError(
                f"The old table '{table}' contains data and cannot be replaced. "
                "Back up the database and empty the table first."
            )
    for table in legacy:
        await conn.execute(text(f"DROP TABLE {table}"))
```

In `init_db()`, call `await _drop_legacy_betting_tables(conn)` as the first statement (before `create_all`), and add at the end:

```python
        # Migration: betting closes before the match leaves the status 'pending'
        result = await conn.execute(text("PRAGMA table_info(matches)"))
        if "betting_closed" not in [row[1] for row in result.fetchall()]:
            await conn.execute(
                text(
                    "ALTER TABLE matches "
                    "ADD COLUMN betting_closed BOOLEAN NOT NULL DEFAULT 0"
                )
            )
```

- [ ] **Step 4: Run the tests, then commit**

Run: `uv run python -m pytest tests/test_models.py tests/test_betting_migration.py tests/test_db_integration.py -q`
Expected: PASS.

```bash
git add -A backend
git commit -m "feat: replace the unused betting tables with the new bet model"
```

### Part B: Money rules

- [ ] **Step 5: Write the failing service tests**

Create `backend/tests/test_betting.py`:

```python
"""Tests for the money rules of the betting system."""

from __future__ import annotations

import random

import pytest

from app.models.bet import Bet
from app.models.match import Match, MatchStatus, RoundType
from app.services.betting import (
    Account,
    compute_accounts,
    compute_odds,
    compute_payouts,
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
    assert odds == {1: pytest.approx(1.545, abs=0.001), 2: pytest.approx(2.833, abs=0.001)}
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
```

- [ ] **Step 6: Run to verify failure**

Run: `uv run python -m pytest tests/test_betting.py -q`
Expected: FAIL with `ModuleNotFoundError: No module named 'app.services.betting'`.

- [ ] **Step 7: Create `backend/app/services/betting.py`**

```python
"""Money rules of the betting system (blind pari-mutuel).

Pure functions without database access. Stakes are whole ¥$; payouts and
balances are integers in cents, so that nothing gets lost by rounding.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass

from app.models.bet import Bet
from app.models.match import Match, MatchStatus, RoundType

START_BALANCE_CENTS = 100_000

# Free stake per match player on themselves, in whole ¥$.
_SYSTEM_STAKES = {
    RoundType.vorrunde: 10,
    RoundType.lightning: 10,
    RoundType.ko: 50,
}


@dataclass
class Account:
    """Balance of one person within a tournament."""

    available_cents: int = START_BALANCE_CENTS
    open_cents: int = 0  # stakes of matches that are not decided yet

    @property
    def total_cents(self) -> int:
        return self.available_cents + self.open_cents


def system_stake(match: Match) -> int:
    return _SYSTEM_STAKES[match.round_type]


def team_ids(match: Match, side: int) -> list[int]:
    """Player ids of side 1 (player1 + player3) or side 2 (player2 + player4)."""
    ids = (
        (match.player1_id, match.player3_id)
        if side == 1
        else (match.player2_id, match.player4_id)
    )
    return [pid for pid in ids if pid is not None]


def side_of(match: Match, player_id: int) -> int | None:
    """Side the player plays on, or None if they do not take part."""
    for side in (1, 2):
        if player_id in team_ids(match, side):
            return side
    return None


def is_betting_open(match: Match) -> bool:
    return match.status == MatchStatus.pending and not match.betting_closed


def winning_side(match: Match) -> int | None:
    """Winning side of a finished match, None while it is undecided."""
    if match.status != MatchStatus.finished or match.winner_id is None:
        return None
    return side_of(match, match.winner_id)


def side_totals(match: Match, bets: Iterable[Bet]) -> dict[int, int]:
    """Stakes per side in whole ¥$, including the system stakes."""
    totals = {side: len(team_ids(match, side)) * system_stake(match) for side in (1, 2)}
    for bet in bets:
        totals[bet.side] += bet.amount
    return totals


def compute_odds(match: Match, bets: Iterable[Bet]) -> dict[int, float]:
    totals = side_totals(match, bets)
    pot = sum(totals.values())
    return {side: pot / total for side, total in totals.items()}


def compute_payouts(match: Match, bets: list[Bet]) -> dict[int, int]:
    """Payouts in cents by player id; empty while the match is undecided.

    Contains the bettors on the winning side and the winning players themselves
    (for their system stake). Nobody bets on an own match, so the ids are unique.
    Left-over cents go to the largest remainders: the sum is exactly the pot.
    """
    side = winning_side(match)
    if side is None:
        return {}
    totals = side_totals(match, bets)
    pot_cents = sum(totals.values()) * 100
    stakes = {pid: system_stake(match) for pid in team_ids(match, side)}
    stakes.update({bet.player_id: bet.amount for bet in bets if bet.side == side})

    payouts = {pid: pot_cents * stake // totals[side] for pid, stake in stakes.items()}
    missing = pot_cents - sum(payouts.values())
    by_remainder = sorted(
        stakes, key=lambda pid: (-(pot_cents * stakes[pid] % totals[side]), pid)
    )
    for pid in by_remainder[:missing]:
        payouts[pid] += 1
    return payouts


def compute_accounts(
    player_ids: Iterable[int], matches: Iterable[Match], bets: Iterable[Bet]
) -> dict[int, Account]:
    """Balances of the given players and of everybody else with a bet or a payout."""
    accounts = {pid: Account() for pid in player_ids}
    bets_by_match: dict[int, list[Bet]] = {}
    for bet in bets:
        bets_by_match.setdefault(bet.match_id, []).append(bet)

    for match in matches:
        match_bets = bets_by_match.get(match.id, [])
        decided = winning_side(match) is not None
        for bet in match_bets:
            account = accounts.setdefault(bet.player_id, Account())
            account.available_cents -= bet.amount * 100
            if not decided:
                account.open_cents += bet.amount * 100
        for pid, cents in compute_payouts(match, match_bets).items():
            accounts.setdefault(pid, Account()).available_cents += cents
    return accounts


def rank_accounts(accounts: dict[int, Account]) -> list[tuple[int, int]]:
    """(rank, player id) pairs, richest first. Equal totals share a rank."""
    totals = {pid: account.total_cents for pid, account in accounts.items()}
    ordered = sorted(totals, key=lambda pid: (-totals[pid], pid))
    return [
        (1 + sum(other > totals[pid] for other in totals.values()), pid)
        for pid in ordered
    ]
```

- [ ] **Step 8: Run the tests, then commit**

Run: `uv run python -m pytest tests/test_betting.py -q` — Expected: PASS.

```bash
git add backend
git commit -m "feat: add the money rules of the betting system"
```

### Part C: Endpoints

- [ ] **Step 9: Write the failing API tests**

Create `backend/tests/test_api_betting.py`:

```python
"""API tests for the betting system."""

from __future__ import annotations

import asyncio

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

import app.models  # noqa: F401
from app.auth import create_mobile_token
from app.database import Base, get_db
from app.main import app
from app.websocket import manager


@pytest.fixture
def client():
    """TestClient wired to an isolated in-memory DB."""
    loop = asyncio.new_event_loop()
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:", connect_args={"check_same_thread": False}
    )
    session_factory = async_sessionmaker(
        engine, class_=AsyncSession, expire_on_commit=False
    )

    async def create_tables():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

    async def override_get_db():
        async with session_factory() as session:
            yield session

    loop.run_until_complete(create_tables())
    app.dependency_overrides[get_db] = override_get_db
    yield TestClient(app)
    app.dependency_overrides.clear()
    loop.run_until_complete(engine.dispose())
    loop.close()


# --- Helpers ---


def _start_tournament(client: TestClient, count: int = 9) -> int:
    existing = client.get("/players").json()
    ids = [p["id"] for p in existing if not p["is_spectator"]]
    for i in range(len(ids), count):
        ids.append(client.post("/players", json={"name": f"P{i}"}).json()["id"])
    body = {"player_ids": ids[:count], "mode": "fixed"}
    tournament_id = client.post("/tournaments", json=body).json()["id"]
    assert client.post(f"/tournaments/{tournament_id}/start").status_code == 201
    return tournament_id


def _guest(client: TestClient, name: str) -> dict[str, str]:
    """Register a spectator and return the auth header."""
    body = {"name": name, "pin": "1234"}
    token = client.post("/mobile/auth/register", json=body).json()["token"]
    return {"Authorization": f"Bearer {token}"}


def _player_auth(player_id: int) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_mobile_token(player_id, 'x')}"}


def _first_match(client: TestClient, tournament_id: int) -> dict:
    return client.get(f"/tournaments/{tournament_id}/matches").json()[0]


def _bet(client: TestClient, auth: dict, match_id: int, side: int, amount: int):
    body = {"side": side, "amount": amount}
    return client.put(f"/mobile/bets/{match_id}", json=body, headers=auth)


def _betting(client: TestClient, auth: dict) -> dict:
    response = client.get("/mobile/betting", headers=auth)
    assert response.status_code == 200
    return response.json()


def _view(overview: dict, match_id: int) -> dict:
    return next(m for m in overview["matches"] if m["match_id"] == match_id)


def _start_match(client: TestClient, match: dict) -> None:
    throw = {
        "winner_id": match["player1_id"],
        "best_player_id": match["player1_id"],
        "best_opponent_id": match["player2_id"],
    }
    url = f"/matches/{match['id']}"
    assert client.post(f"{url}/bull-throw", json=throw).status_code == 200
    assert client.post(f"{url}/start").status_code == 200


def _finish(client: TestClient, match: dict, winner_id: int) -> None:
    body = {"winner_id": winner_id}
    response = client.post(f"/matches/{match['id']}/finish", json=body)
    assert response.status_code == 200


def _visit(client: TestClient, match: dict, player_id: int, *darts) -> dict:
    """Each dart is a (score, band) pair."""
    body = {"player_id": player_id, "dart_bands": [band for _, band in darts]}
    body |= {f"dart{i}": score for i, (score, _) in enumerate(darts, start=1)}
    response = client.post(f"/matches/{match['id']}/visits", json=body)
    assert response.status_code == 201
    return response.json()


# --- Placing bets ---


def test_place_change_and_withdraw(client: TestClient):
    match = _first_match(client, _start_tournament(client))
    anna = _guest(client, "Anna")

    assert _bet(client, anna, match["id"], 1, 100).status_code == 204
    data = _betting(client, anna)
    assert (data["available"], data["open_stakes"]) == (900.0, 100)
    assert data["my_bets"] == [
        {"match_id": match["id"], "side": 1, "amount": 100, "payout": None}
    ]

    # The old stake is available again when a bet is changed.
    assert _bet(client, anna, match["id"], 2, 1000).status_code == 204
    data = _betting(client, anna)
    assert data["available"] == 0.0
    assert [(b["side"], b["amount"]) for b in data["my_bets"]] == [(2, 1000)]

    url = f"/mobile/bets/{match['id']}"
    assert client.delete(url, headers=anna).status_code == 204
    data = _betting(client, anna)
    assert (data["available"], data["my_bets"]) == (1000.0, [])


def test_rejected_bets(client: TestClient):
    tournament_id = _start_tournament(client)
    match = _first_match(client, tournament_id)
    anna = _guest(client, "Anna")

    assert client.put(f"/mobile/bets/{match['id']}").status_code in (401, 403)
    assert _bet(client, anna, 9999, 1, 10).status_code == 404
    assert _bet(client, anna, match["id"], 1, 1001).json()["code"] == (
        "insufficient_balance"
    )
    for side, amount in [(3, 10), (1, 0), (1, -5), (1, 1.5)]:
        assert _bet(client, anna, match["id"], side, amount).status_code == 422

    # Own match, on either side
    for player in ("player1_id", "player2_id"):
        response = _bet(client, _player_auth(match[player]), match["id"], 1, 10)
        assert (response.status_code, response.json()["code"]) == (403, "own_match")

    # Matches of an older tournament are over
    _start_tournament(client)
    assert _bet(client, anna, match["id"], 1, 10).status_code == 404


def test_split_is_hidden_until_closing(client: TestClient):
    tournament_id = _start_tournament(client)
    match = _first_match(client, tournament_id)
    anna, ben = _guest(client, "Anna"), _guest(client, "Ben")
    _bet(client, anna, match["id"], 1, 100)
    _bet(client, ben, match["id"], 2, 50)

    def views() -> list[dict]:
        main_screen = client.get(f"/tournaments/{tournament_id}/betting").json()
        return [_view(d, match["id"]) for d in (_betting(client, ben), main_screen)]

    for view in views():
        assert view["is_open"] is True
        assert (view["pot"], view["bet_count"]) == (170, 2)
        assert (view["odds1"], view["odds2"], view["stakes"]) == (None, None, [])
    # Open stakes count, so the leaderboard does not reveal them.
    ranking = _betting(client, ben)["leaderboard"]
    assert {entry["total"] for entry in ranking} == {1000.0}

    closed = client.post(f"/matches/{match['id']}/close-betting")
    assert closed.status_code == 200
    for view in views():
        assert view["is_open"] is False
        assert view["odds1"] == pytest.approx(170 / 110)
        assert view["odds2"] == pytest.approx(170 / 60)
        stakes = [(s["name"], s["side"], s["amount"]) for s in view["stakes"]]
        assert ("Anna", 1, 100) in stakes and ("Ben", 2, 50) in stakes
        system = [s for s in view["stakes"] if s["is_system"]]
        assert [(s["player_id"], s["amount"]) for s in system] == [
            (match["player1_id"], 10),
            (match["player2_id"], 10),
        ]


def test_closing(client: TestClient):
    tournament_id = _start_tournament(client)
    first, second = client.get(f"/tournaments/{tournament_id}/matches").json()[:2]
    anna = _guest(client, "Anna")
    _bet(client, anna, first["id"], 1, 100)

    # Walk-on: explicit, repeatable, and the match itself stays pending
    for _ in range(2):
        response = client.post(f"/matches/{first['id']}/close-betting")
        assert response.status_code == 200
    assert client.get(f"/matches/{first['id']}").json()["status"] == "pending"
    assert client.post("/matches/9999/close-betting").status_code == 404

    # Vorrunde: the bull throw closes
    _start_match(client, second)

    for match in (first, second):
        response = _bet(client, anna, match["id"], 1, 10)
        assert (response.status_code, response.json()["code"]) == (409, "betting_closed")
        url = f"/mobile/bets/{match['id']}"
        assert client.delete(url, headers=anna).status_code == 409


# --- Payouts ---


def test_payout_and_leaderboard(client: TestClient):
    match = _first_match(client, _start_tournament(client))
    p1, p2 = match["player1_id"], match["player2_id"]
    anna, ben, _idle = (_guest(client, n) for n in ("Anna", "Ben", "Idle"))
    _bet(client, anna, match["id"], 1, 100)
    _bet(client, ben, match["id"], 2, 50)
    _start_match(client, match)
    _finish(client, match, p1)

    data = _betting(client, anna)
    assert (data["available"], data["open_stakes"]) == (1054.55, 0)
    assert data["my_bets"][0]["payout"] == 154.55
    assert _betting(client, ben)["my_bets"][0]["payout"] == 0.0

    winner = _betting(client, _player_auth(p1))
    assert winner["available"] == 1015.45
    assert winner["my_winnings"] == [{"match_id": match["id"], "payout": 15.45}]
    assert _betting(client, _player_auth(p2))["my_winnings"] == []

    ranking = data["leaderboard"]
    assert (ranking[0]["name"], ranking[0]["is_guest"]) == ("Anna", True)
    assert (ranking[1]["player_id"], ranking[1]["is_guest"]) == (p1, False)
    assert [e["rank"] for e in ranking] == [1, 2] + [3] * 8 + [11]
    # Spectators without a bet are not listed.
    assert "Idle" not in [e["name"] for e in ranking]


def test_undo_corrects_balances_and_keeps_betting_closed(client: TestClient):
    match = _first_match(client, _start_tournament(client))
    p1, p2 = match["player1_id"], match["player2_id"]
    anna = _guest(client, "Anna")
    _bet(client, anna, match["id"], 1, 100)
    _start_match(client, match)

    triple20, miss = (60, "triple"), (0, "miss")
    _visit(client, match, p1, triple20, triple20, triple20)
    _visit(client, match, p2, miss, miss, miss)
    last = _visit(client, match, p1, triple20, (21, "triple"), (40, "double"))
    assert last["match_finished"] is True
    assert _betting(client, anna)["available"] > 1000

    assert client.delete(f"/matches/{match['id']}/visits/last").status_code == 200
    data = _betting(client, anna)
    assert (data["available"], data["open_stakes"]) == (900.0, 100)
    assert _view(data, match["id"])["is_open"] is False
    assert _bet(client, anna, match["id"], 2, 10).status_code == 409

    _finish(client, match, p2)
    assert _betting(client, anna)["available"] == 900.0


# --- Tournament life cycle ---


def test_every_tournament_starts_fresh(client: TestClient):
    match = _first_match(client, _start_tournament(client))
    anna = _guest(client, "Anna")
    _bet(client, anna, match["id"], 1, 100)

    _start_tournament(client)
    data = _betting(client, anna)
    assert (data["available"], data["my_bets"]) == (1000.0, [])


def test_deleted_tournament_leaves_no_bets(client: TestClient):
    tournament_id = _start_tournament(client)
    match = _first_match(client, tournament_id)
    anna = _guest(client, "Anna")
    _bet(client, anna, match["id"], 1, 100)
    assert client.delete(f"/tournaments/{tournament_id}").status_code == 204

    # SQLite reuses the ids: a leftover bet would show up in the next tournament.
    _start_tournament(client)
    data = _betting(client, anna)
    assert data["my_bets"] == []
    assert {m["bet_count"] for m in data["matches"]} == {0}


def test_clone_keeps_closing_but_no_bets(client: TestClient):
    tournament_id = _start_tournament(client)
    match = _first_match(client, tournament_id)
    _bet(client, _guest(client, "Anna"), match["id"], 1, 100)
    client.post(f"/matches/{match['id']}/close-betting")

    clone_id = client.post(f"/tournaments/{tournament_id}/clone").json()["id"]
    clone = client.get(f"/tournaments/{clone_id}/betting").json()
    assert sum(not m["is_open"] for m in clone["matches"]) == 1
    assert {m["bet_count"] for m in clone["matches"]} == {0}


def test_without_tournament(client: TestClient):
    data = _betting(client, _guest(client, "Anna"))
    assert data["tournament_id"] is None
    assert (data["matches"], data["leaderboard"]) == ([], [])
    assert client.get("/tournaments/1/betting").status_code == 404


def test_live_updates(client: TestClient, monkeypatch):
    tournament_id = _start_tournament(client)
    first, second = client.get(f"/tournaments/{tournament_id}/matches").json()[:2]
    anna = _guest(client, "Anna")
    messages: list[tuple[int, dict]] = []

    async def record(channel_id: int, message: dict) -> None:
        messages.append((channel_id, message))

    monkeypatch.setattr(manager, "broadcast_tournament", record)
    update = {"type": "betting_update", "data": {"tournament_id": tournament_id}}

    _bet(client, anna, first["id"], 1, 100)
    client.delete(f"/mobile/bets/{first['id']}", headers=anna)
    client.post(f"/matches/{first['id']}/close-betting")
    client.post(f"/matches/{second['id']}/bull-throw", json={"winner_id": second["player1_id"]})
    assert messages == [(tournament_id, update)] * 4
```

- [ ] **Step 10: Run to verify failure**

Run: `uv run python -m pytest tests/test_api_betting.py -q`
Expected: FAIL (404 for all betting endpoints).

- [ ] **Step 11: Repository, helpers and schemas**

Create `backend/app/repositories/bet_repo.py`:

```python
"""Repository for bets."""

from __future__ import annotations

import asyncio

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.bet import Bet
from app.models.match import Match

# Held while a bet is checked and saved and while betting closes. Without it, two
# quick taps could spend the same money and a bet could slip in after closing.
betting_lock = asyncio.Lock()


async def list_bets_by_tournament(db: AsyncSession, tournament_id: int) -> list[Bet]:
    result = await db.execute(
        select(Bet)
        .join(Match, Bet.match_id == Match.id)
        .where(Match.tournament_id == tournament_id)
        .order_by(Bet.id)
    )
    return list(result.scalars().all())


async def save_bet(
    db: AsyncSession, match_id: int, player_id: int, side: int, amount: int
) -> None:
    """Create the bet or replace the previous one of this person."""
    result = await db.execute(
        select(Bet).where(Bet.match_id == match_id, Bet.player_id == player_id)
    )
    bet = result.scalar_one_or_none()
    if bet is None:
        db.add(Bet(match_id=match_id, player_id=player_id, side=side, amount=amount))
    else:
        bet.side = side
        bet.amount = amount
    await db.flush()


async def delete_bet(db: AsyncSession, match_id: int, player_id: int) -> None:
    await db.execute(
        delete(Bet).where(Bet.match_id == match_id, Bet.player_id == player_id)
    )
```

`backend/app/exceptions.py` — append:

```python
def forbidden(detail: str, code: str) -> AppError:
    return AppError(status_code=403, detail=detail, code=code)
```

`backend/app/websocket.py` — append after `manager = ConnectionManager()`:

```python


async def broadcast_betting_update(tournament_id: int) -> None:
    """Tell tournament subscribers that a pot changed or betting closed."""
    await manager.broadcast_tournament(
        tournament_id,
        {"type": "betting_update", "data": {"tournament_id": tournament_id}},
    )
```

Create `backend/app/schemas/betting.py`:

```python
"""API types of the betting system. Stakes are whole ¥$, payouts have cents."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from app.models.match import RoundType


class BetRequest(BaseModel):
    side: Literal[1, 2]
    amount: int = Field(..., ge=1)


class BettingStake(BaseModel):
    player_id: int
    name: str
    side: int
    amount: int
    is_system: bool  # free stake of a match player on themselves


class BettingMatch(BaseModel):
    match_id: int
    round_type: RoundType
    round_number: int
    legs_to_win: int
    team1_ids: list[int]
    team2_ids: list[int]
    team1_name: str  # "A & B" in doubles
    team2_name: str
    is_open: bool
    pot: int
    bet_count: int
    # Hidden while betting is open
    odds1: float | None
    odds2: float | None
    stakes: list[BettingStake]
    winner_side: int | None


class LeaderboardEntry(BaseModel):
    rank: int
    player_id: int
    name: str
    is_guest: bool  # does not play in this tournament
    total: float


class BettingOverview(BaseModel):
    tournament_id: int | None = None
    tournament_name: str | None = None
    is_finished: bool = False
    matches: list[BettingMatch] = []
    leaderboard: list[LeaderboardEntry] = []


class MobileBet(BaseModel):
    match_id: int
    side: int
    amount: int
    payout: float | None  # None while the match is undecided, 0 for a lost bet


class MobileWinning(BaseModel):
    """Payout of the system stake for an own win."""

    match_id: int
    payout: float


class MobileBettingResponse(BettingOverview):
    player_id: int
    available: float
    open_stakes: int = 0
    my_bets: list[MobileBet] = []
    my_winnings: list[MobileWinning] = []
```

- [ ] **Step 12: Create the router**

First make the two helpers in `backend/app/routers/mobile.py` public, because the new router needs them:

```bash
sed -i 's/_get_active_tournament/get_active_tournament/g; s/_get_current_player/get_current_player/g' backend/app/routers/mobile.py backend/tests/test_mobile.py
```

Create `backend/app/routers/betting.py`:

```python
"""Betting endpoints for phones and the main screen."""

from __future__ import annotations

from dataclasses import dataclass

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.exceptions import bad_request, conflict, forbidden, not_found
from app.models.bet import Bet
from app.models.match import Match
from app.models.player import Player
from app.models.tournament import Tournament, TournamentStatus
from app.repositories.bet_repo import (
    betting_lock,
    delete_bet,
    list_bets_by_tournament,
    save_bet,
)
from app.repositories.match_repo import get_match_by_id, list_matches_by_tournament
from app.repositories.player_repo import list_all_players
from app.repositories.tournament_player_repo import list_tournament_players
from app.repositories.tournament_repo import get_tournament_by_id
from app.routers.mobile import get_active_tournament, get_current_player
from app.schemas.betting import (
    BetRequest,
    BettingMatch,
    BettingOverview,
    BettingStake,
    LeaderboardEntry,
    MobileBet,
    MobileBettingResponse,
    MobileWinning,
)
from app.services.betting import (
    START_BALANCE_CENTS,
    Account,
    compute_accounts,
    compute_odds,
    compute_payouts,
    is_betting_open,
    rank_accounts,
    side_of,
    side_totals,
    system_stake,
    team_ids,
    winning_side,
)
from app.websocket import broadcast_betting_update

router = APIRouter(tags=["betting"])


# ---------------------------------------------------------------------------
# Overview
# ---------------------------------------------------------------------------


@dataclass
class _BettingData:
    """Everything the responses are derived from."""

    tournament: Tournament
    matches: list[Match]
    bets: list[Bet]
    names: dict[int, str]
    participant_ids: set[int]
    accounts: dict[int, Account]

    def bets_on(self, match: Match) -> list[Bet]:
        return [bet for bet in self.bets if bet.match_id == match.id]


async def _load_betting_data(db: AsyncSession, tournament: Tournament) -> _BettingData:
    matches = await list_matches_by_tournament(db, tournament.id)
    bets = await list_bets_by_tournament(db, tournament.id)
    participants = await list_tournament_players(db, tournament.id)
    participant_ids = {entry.player_id for entry in participants}
    return _BettingData(
        tournament=tournament,
        matches=matches,
        bets=bets,
        names={player.id: player.name for player in await list_all_players(db)},
        participant_ids=participant_ids,
        accounts=compute_accounts(participant_ids, matches, bets),
    )


def _match_view(data: _BettingData, match: Match) -> BettingMatch:
    bets = data.bets_on(match)
    is_open = is_betting_open(match)
    odds: dict[int, float] = {}
    stakes: list[BettingStake] = []
    # The split of the pot stays secret until betting is closed.
    if not is_open:
        odds = compute_odds(match, bets)
        entries = [(b.player_id, b.side, b.amount, False) for b in bets]
        entries += [
            (pid, side, system_stake(match), True)
            for side in (1, 2)
            for pid in team_ids(match, side)
        ]
        stakes = [
            BettingStake(
                player_id=pid,
                name=data.names[pid],
                side=side,
                amount=amount,
                is_system=is_system,
            )
            for pid, side, amount, is_system in entries
        ]
    return BettingMatch(
        match_id=match.id,
        round_type=match.round_type,
        round_number=match.round_number,
        legs_to_win=match.legs_to_win,
        team1_ids=team_ids(match, 1),
        team2_ids=team_ids(match, 2),
        team1_name=" & ".join(data.names[pid] for pid in team_ids(match, 1)),
        team2_name=" & ".join(data.names[pid] for pid in team_ids(match, 2)),
        is_open=is_open,
        pot=sum(side_totals(match, bets).values()),
        bet_count=len(bets),
        odds1=odds.get(1),
        odds2=odds.get(2),
        stakes=stakes,
        winner_side=winning_side(match),
    )


def _overview(data: _BettingData) -> BettingOverview:
    return BettingOverview(
        tournament_id=data.tournament.id,
        tournament_name=data.tournament.name,
        is_finished=data.tournament.status == TournamentStatus.finished,
        matches=[_match_view(data, match) for match in data.matches],
        leaderboard=[
            LeaderboardEntry(
                rank=rank,
                player_id=pid,
                name=data.names[pid],
                is_guest=pid not in data.participant_ids,
                total=data.accounts[pid].total_cents / 100,
            )
            for rank, pid in rank_accounts(data.accounts)
        ],
    )


@router.get("/tournaments/{tournament_id}/betting", response_model=BettingOverview)
async def get_betting(
    tournament_id: int, db: AsyncSession = Depends(get_db)
) -> BettingOverview:
    """Pots, odds and leaderboard for the main screen."""
    tournament = await get_tournament_by_id(db, tournament_id)
    if tournament is None:
        raise not_found("Tournament", tournament_id)
    return _overview(await _load_betting_data(db, tournament))


@router.get("/mobile/betting", response_model=MobileBettingResponse)
async def get_mobile_betting(
    player: Player = Depends(get_current_player), db: AsyncSession = Depends(get_db)
) -> MobileBettingResponse:
    tournament = await get_active_tournament(db)
    if tournament is None:
        return MobileBettingResponse(
            player_id=player.id, available=START_BALANCE_CENTS / 100
        )

    data = await _load_betting_data(db, tournament)
    account = data.accounts.get(player.id, Account())
    my_bets: list[MobileBet] = []
    my_winnings: list[MobileWinning] = []
    for match in data.matches:
        payouts = compute_payouts(match, data.bets_on(match))
        payout = payouts.get(player.id, 0) / 100 if payouts else None
        if side_of(match, player.id) is not None:
            if payout:
                my_winnings.append(MobileWinning(match_id=match.id, payout=payout))
            continue
        for bet in data.bets_on(match):
            if bet.player_id == player.id:
                my_bets.append(
                    MobileBet(
                        match_id=match.id,
                        side=bet.side,
                        amount=bet.amount,
                        payout=payout,
                    )
                )
    return MobileBettingResponse(
        **_overview(data).model_dump(),
        player_id=player.id,
        available=account.available_cents / 100,
        open_stakes=account.open_cents // 100,
        my_bets=my_bets,
        my_winnings=my_winnings,
    )


# ---------------------------------------------------------------------------
# Placing and withdrawing bets
# ---------------------------------------------------------------------------


async def _get_open_match(db: AsyncSession, match_id: int, player_id: int) -> Match:
    """Match of the active tournament on which this person may bet right now."""
    tournament = await get_active_tournament(db)
    match = await get_match_by_id(db, match_id)
    if match is None or tournament is None or match.tournament_id != tournament.id:
        raise not_found("Match", match_id)
    if side_of(match, player_id) is not None:
        raise forbidden(
            "Auf eigene Matches kannst du nicht wetten.", "own_match"
        )
    if not is_betting_open(match):
        raise conflict(
            "Die Wetten für dieses Match sind geschlossen.", "betting_closed"
        )
    return match


@router.put("/mobile/bets/{match_id}", status_code=204)
async def place_bet(
    match_id: int,
    body: BetRequest,
    player: Player = Depends(get_current_player),
    db: AsyncSession = Depends(get_db),
) -> None:
    """Place a bet or change the existing one."""
    async with betting_lock:
        match = await _get_open_match(db, match_id, player.id)
        matches = await list_matches_by_tournament(db, match.tournament_id)
        # A changed bet replaces the old one, so its stake is available again.
        other_bets = [
            bet
            for bet in await list_bets_by_tournament(db, match.tournament_id)
            if (bet.match_id, bet.player_id) != (match_id, player.id)
        ]
        account = compute_accounts([player.id], matches, other_bets)[player.id]
        if body.amount * 100 > account.available_cents:
            raise bad_request(
                "Dein Guthaben reicht dafür nicht.", "insufficient_balance"
            )
        await save_bet(db, match_id, player.id, body.side, body.amount)
        await db.commit()
    await broadcast_betting_update(match.tournament_id)


@router.delete("/mobile/bets/{match_id}", status_code=204)
async def withdraw_bet(
    match_id: int,
    player: Player = Depends(get_current_player),
    db: AsyncSession = Depends(get_db),
) -> None:
    async with betting_lock:
        match = await _get_open_match(db, match_id, player.id)
        await delete_bet(db, match_id, player.id)
        await db.commit()
    await broadcast_betting_update(match.tournament_id)


# ---------------------------------------------------------------------------
# Closing
# ---------------------------------------------------------------------------


@router.post("/matches/{match_id}/close-betting", response_model=dict)
async def close_betting(match_id: int, db: AsyncSession = Depends(get_db)) -> dict:
    """Called when the walk-on music starts; the bull throw closes betting as well."""
    async with betting_lock:
        match = await get_match_by_id(db, match_id)
        if match is None:
            raise not_found("Match", match_id)
        match.betting_closed = True
        await db.commit()
    await broadcast_betting_update(match.tournament_id)
    return {"match_id": match_id, "betting_closed": True}
```

- [ ] **Step 13: Connect it to the existing code**

- `backend/app/main.py`: import `betting` from `app.routers` and add `app.include_router(betting.router)` after the mobile router.
- `backend/app/repositories/match_repo.py`, `set_starting_player()`: add before `match.status = MatchStatus.bull_throw`:

```python
    match.betting_closed = True
```

- `backend/app/routers/matches.py`: import `betting_lock` from `app.repositories.bet_repo` and `broadcast_betting_update, manager` from `app.websocket`. In `record_bull_throw`, wrap the save and announce it:

```python
    async with betting_lock:
        await set_starting_player(
            db,
            match_id=match_id,
            starting_player_id=starting_player_id,
            second_player_id=second_player_id,
        )
        await db.commit()
    await broadcast_betting_update(match.tournament_id)
```

- `backend/app/repositories/tournament_repo.py`, `delete_tournament()`: import `Bet` from `app.models.bet` and add before `await db.execute(delete(Visit)…)`:

```python
        await db.execute(delete(Bet).where(Bet.match_id.in_(match_ids)))
```

- `backend/app/routers/tournaments.py`, `clone_tournament()`: add `betting_closed=orig_match.betting_closed,` to the new `Match(...)`.
- `backend/app/routers/ws.py`: mention `betting_update` in the docstring of `ws_tournament` next to `matches_update`.

- [ ] **Step 14: Run the new tests, then the full backend run**

Run: `uv run python -m pytest tests/test_api_betting.py -q` — Expected: PASS.
Then the full backend test run and `ruff` (still 31 findings, none in new files).

- [ ] **Step 15: Commit and ask for approval**

```bash
git add -A backend
git commit -m "feat: add betting endpoints with live updates"
```

Summarise, ask the user for approval, merge only afterwards.

---

## Task 32: Mobile Betting Page

**Branch:** `feature/mobile-betting`

**Files:**
- Create: `frontend/src/utils/money.ts`, `frontend/src/components/BettingLeaderboard.tsx` + `.css`, `frontend/src/mobile/betting/bettingLabels.ts`, `BetCard.tsx`, `RunningMatchCard.tsx`, `MyBets.tsx`, `frontend/src/mobile/screens/WettenPage.tsx` + `.css`
- Modify: `frontend/src/api/types.ts`, `frontend/src/api/client.ts`, `frontend/src/mobile/TournamentData.tsx`, `frontend/src/App.tsx`, `frontend/src/mobile/screens/HomeScreen.tsx` + `.css`
- Test: create `frontend/src/__tests__/bettingFixtures.ts`, `money.test.ts`, `WettenPage.test.tsx`; modify `MobileHomeScreen.test.tsx`

- [ ] **Step 1: Types and API client**

`frontend/src/api/types.ts` — append:

```ts
// ---------------------------------------------------------------------------
// Betting — stakes are whole ¥$, payouts and balances have cents
// ---------------------------------------------------------------------------

export type BetSide = 1 | 2

export interface BettingStake {
  player_id: number
  name: string
  side: BetSide
  amount: number
  // Free stake of a match player on themselves
  is_system: boolean
}

export interface BettingMatch {
  match_id: number
  round_type: RoundType
  round_number: number
  legs_to_win: number
  team1_ids: number[]
  team2_ids: number[]
  team1_name: string
  team2_name: string
  is_open: boolean
  pot: number
  bet_count: number
  // Null / empty while betting is open
  odds1: number | null
  odds2: number | null
  stakes: BettingStake[]
  winner_side: BetSide | null
}

export interface BettingLeaderboardEntry {
  rank: number
  player_id: number
  name: string
  is_guest: boolean
  total: number
}

export interface BettingOverview {
  tournament_id: number | null
  tournament_name: string | null
  is_finished: boolean
  matches: BettingMatch[]
  leaderboard: BettingLeaderboardEntry[]
}

export interface MobileBet {
  match_id: number
  side: BetSide
  amount: number
  // Null while the match is undecided, 0 for a lost bet
  payout: number | null
}

export interface MobileWinning {
  match_id: number
  payout: number
}

export interface MobileBettingResponse extends BettingOverview {
  player_id: number
  available: number
  open_stakes: number
  my_bets: MobileBet[]
  my_winnings: MobileWinning[]
}
```

`frontend/src/api/client.ts` — import `BetSide` and `MobileBettingResponse`, add after `apiGetAuth`:

```ts
async function apiSendAuth(
  method: 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<void> {
  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${getToken() ?? ''}`,
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) {
    const err = await response.json().catch(() => ({ detail: response.statusText }))
    throw new Error((err as { detail?: string }).detail ?? response.statusText)
  }
}
```

and at the end:

```ts
export const getMobileBetting = (): Promise<MobileBettingResponse> =>
  apiGetAuth<MobileBettingResponse>('/mobile/betting')

export const placeBet = (matchId: number, side: BetSide, amount: number): Promise<void> =>
  apiSendAuth('PUT', `/mobile/bets/${matchId}`, { side, amount })

export const withdrawBet = (matchId: number): Promise<void> =>
  apiSendAuth('DELETE', `/mobile/bets/${matchId}`)
```

- [ ] **Step 2: Test fixtures and failing tests**

Create `frontend/src/__tests__/bettingFixtures.ts`:

```ts
import type { BettingMatch, BettingOverview, MobileBettingResponse } from '../api/types'

export const makeBettingMatch = (overrides: Partial<BettingMatch> = {}): BettingMatch => ({
  match_id: 1,
  round_type: 'vorrunde',
  round_number: 2,
  legs_to_win: 1,
  team1_ids: [1],
  team2_ids: [2],
  team1_name: 'Lars',
  team2_name: 'Mike',
  is_open: true,
  pot: 20,
  bet_count: 0,
  odds1: null,
  odds2: null,
  stakes: [],
  winner_side: null,
  ...overrides,
})

/** Lars against Mike after closing: Anna bet 100 on Lars, Ben 50 on Mike. */
export const makeClosedMatch = (overrides: Partial<BettingMatch> = {}): BettingMatch =>
  makeBettingMatch({
    is_open: false,
    pot: 170,
    bet_count: 2,
    odds1: 170 / 110,
    odds2: 170 / 60,
    stakes: [
      { player_id: 5, name: 'Anna', side: 1, amount: 100, is_system: false },
      { player_id: 6, name: 'Ben', side: 2, amount: 50, is_system: false },
      { player_id: 1, name: 'Lars', side: 1, amount: 10, is_system: true },
      { player_id: 2, name: 'Mike', side: 2, amount: 10, is_system: true },
    ],
    ...overrides,
  })

export const makeOverview = (overrides: Partial<BettingOverview> = {}): BettingOverview => ({
  tournament_id: 1,
  tournament_name: 'Backsberger Open 2027',
  is_finished: false,
  matches: [],
  leaderboard: [
    { rank: 1, player_id: 3, name: 'Lena', is_guest: false, total: 1142.5 },
    { rank: 2, player_id: 5, name: 'Anna', is_guest: true, total: 1025 },
    { rank: 3, player_id: 1, name: 'Lars', is_guest: false, total: 1020 },
    { rank: 4, player_id: 6, name: 'Ben', is_guest: true, total: 950 },
  ],
  ...overrides,
})

/** Betting data as seen by the spectator Anna (id 5). */
export const makeMobileBetting = (
  overrides: Partial<MobileBettingResponse> = {},
): MobileBettingResponse => ({
  ...makeOverview(),
  player_id: 5,
  available: 875,
  open_stakes: 0,
  my_bets: [],
  my_winnings: [],
  ...overrides,
})
```

Create `frontend/src/__tests__/money.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { formatMoney, formatOdds, formatProfit, formatStake } from '../utils/money'

describe('money', () => {
  it('formats amounts the German way', () => {
    expect(formatMoney(1142.5)).toBe('1.142,50 ¥$')
    expect(formatStake(1500)).toBe('1.500 ¥$')
    expect(formatOdds(170 / 110)).toBe('1,55')
  })

  it('always shows the sign of a profit', () => {
    expect(formatProfit(54.55)).toBe('+54,55 ¥$')
    expect(formatProfit(-30)).toBe('−30,00 ¥$')
    expect(formatProfit(0)).toBe('±0,00 ¥$')
  })
})
```

Create `frontend/src/__tests__/WettenPage.test.tsx`:

```tsx
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { getMobileBetting, placeBet, withdrawBet } from '../api/client'
import { useWebSocket, type WsEvent } from '../hooks/useWebSocket'
import WettenPage from '../mobile/screens/WettenPage'
import { makeBettingMatch, makeClosedMatch, makeMobileBetting } from './bettingFixtures'

vi.mock('../api/client', () => ({
  getMobileBetting: vi.fn(),
  placeBet: vi.fn(),
  withdrawBet: vi.fn(),
}))
vi.mock('../hooks/useWebSocket', () => ({ useWebSocket: vi.fn() }))

let event: WsEvent | null

const user = userEvent.setup()
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const openTab = (name: string) => user.click(screen.getByRole('tab', { name }))

describe('WettenPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    event = null
    vi.mocked(useWebSocket).mockImplementation(() => ({ lastEvent: event, isConnected: true }))
    vi.mocked(getMobileBetting).mockResolvedValue(
      makeMobileBetting({ matches: [makeBettingMatch({ pot: 95 })] }),
    )
    vi.mocked(placeBet).mockResolvedValue(undefined)
    vi.mocked(withdrawBet).mockResolvedValue(undefined)
  })

  it('shows balance and pot, but no odds before closing', async () => {
    render(<WettenPage />)
    expect(await screen.findByText('875,00 ¥$')).toBeInTheDocument()
    expect(screen.getByText('Topf 95 ¥$')).toBeInTheDocument()
    expect(screen.queryByText(/quote/i)).not.toBeInTheDocument()
  })

  it('places a bet inside the match card', async () => {
    render(<WettenPage />)
    await user.click(await screen.findByRole('button', { name: 'Mike' }))
    await user.click(button('+50'))
    await user.click(button('+10'))
    expect(screen.getByLabelText('Einsatz in ¥$')).toHaveValue('60')
    await user.click(button('60 ¥$ auf Mike setzen'))
    expect(placeBet).toHaveBeenCalledWith(1, 2, 60)
    await waitFor(() => expect(getMobileBetting).toHaveBeenCalledTimes(2))
    expect(screen.queryByLabelText('Einsatz in ¥$')).not.toBeInTheDocument()
  })

  it('limits the stake to the available balance', async () => {
    render(<WettenPage />)
    await user.click(await screen.findByRole('button', { name: 'Lars' }))
    await user.click(button('All-in'))
    expect(button('875 ¥$ auf Lars setzen')).toBeEnabled()
    await user.click(button('+10'))
    expect(screen.getByLabelText('Einsatz in ¥$')).toHaveValue('875')

    await user.clear(screen.getByLabelText('Einsatz in ¥$'))
    expect(button(/setzen/)).toBeDisabled()
    await user.type(screen.getByLabelText('Einsatz in ¥$'), '876')
    expect(button(/setzen/)).toBeDisabled()
    expect(screen.getByText('Du kannst höchstens 875 ¥$ setzen.')).toBeInTheDocument()
  })

  it('changes and withdraws an existing bet', async () => {
    vi.mocked(getMobileBetting).mockResolvedValue(
      makeMobileBetting({
        available: 0,
        matches: [makeBettingMatch()],
        my_bets: [{ match_id: 1, side: 2, amount: 50, payout: null }],
      }),
    )
    render(<WettenPage />)
    expect(await screen.findByText('50 ¥$ auf Mike')).toBeInTheDocument()

    await user.click(button('Ändern'))
    // The old stake is available again.
    await user.click(button('All-in'))
    await user.click(button('Lars'))
    await user.click(button('50 ¥$ auf Lars setzen'))
    expect(placeBet).toHaveBeenCalledWith(1, 1, 50)

    await user.click(await screen.findByRole('button', { name: 'Ändern' }))
    await user.click(button('Wette zurückziehen'))
    expect(withdrawBet).toHaveBeenCalledWith(1)
  })

  it('locks own matches', async () => {
    vi.mocked(getMobileBetting).mockResolvedValue(
      makeMobileBetting({ player_id: 2, matches: [makeBettingMatch()] }),
    )
    render(<WettenPage />)
    expect(await screen.findByText(/dein eigenes match/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mike' })).not.toBeInTheDocument()
  })

  it('keeps a half-entered bet when the pot changes', async () => {
    const { rerender } = render(<WettenPage />)
    await user.click(await screen.findByRole('button', { name: 'Lars' }))
    await user.type(screen.getByLabelText('Einsatz in ¥$'), '42')

    vi.mocked(getMobileBetting).mockResolvedValue(
      makeMobileBetting({ matches: [makeBettingMatch({ pot: 300 })] }),
    )
    event = { type: 'betting_update', data: {} }
    rerender(<WettenPage />)
    expect(await screen.findByText('Topf 300 ¥$')).toBeInTheDocument()
    expect(screen.getByLabelText('Einsatz in ¥$')).toHaveValue('42')
  })

  it('explains when betting closes while a bet is being entered', async () => {
    const { rerender } = render(<WettenPage />)
    await user.click(await screen.findByRole('button', { name: 'Lars' }))

    vi.mocked(getMobileBetting).mockResolvedValue(
      makeMobileBetting({ matches: [makeClosedMatch()] }),
    )
    event = { type: 'betting_update', data: {} }
    rerender(<WettenPage />)
    expect(
      await screen.findByText('Zu spät: Die Wetten für Lars – Mike sind geschlossen.'),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText('Einsatz in ¥$')).not.toBeInTheDocument()
  })

  it('shows why a bet was rejected', async () => {
    vi.mocked(placeBet).mockRejectedValue(new Error('Dein Guthaben reicht dafür nicht.'))
    render(<WettenPage />)
    await user.click(await screen.findByRole('button', { name: 'Lars' }))
    await user.click(button('+10'))
    await user.click(button('10 ¥$ auf Lars setzen'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Dein Guthaben reicht dafür nicht.')
    expect(screen.getByLabelText('Einsatz in ¥$')).toHaveValue('10')
  })

  it('reveals odds and all bets of a running match', async () => {
    vi.mocked(getMobileBetting).mockResolvedValue(
      makeMobileBetting({ matches: [makeBettingMatch({ match_id: 9 }), makeClosedMatch()] }),
    )
    render(<WettenPage />)
    const running = await screen.findByRole('region', { name: 'Laufende Matches' })
    expect(within(running).getByText('1,55')).toBeInTheDocument()
    expect(within(running).getByText('2,83')).toBeInTheDocument()
    expect(within(running).getByText('Anna (du)')).toBeInTheDocument()
    expect(within(running).getByText('Ben')).toBeInTheDocument()
    expect(within(running).getByText('Lars 🎁')).toBeInTheDocument()
  })

  it('lists open bets, settled bets and own winnings', async () => {
    vi.mocked(getMobileBetting).mockResolvedValue(
      makeMobileBetting({
        open_stakes: 100,
        matches: [
          makeClosedMatch(),
          makeClosedMatch({ match_id: 2, team1_name: 'Lena', team2_name: 'Henrik', winner_side: 1 }),
          makeClosedMatch({ match_id: 3, team1_name: 'Jonas', team2_name: 'Janni', winner_side: 2 }),
          makeClosedMatch({ match_id: 4, team1_name: 'Anna', team2_name: 'Jens', winner_side: 1 }),
        ],
        my_bets: [
          { match_id: 1, side: 1, amount: 100, payout: null },
          { match_id: 2, side: 1, amount: 100, payout: 154.55 },
          { match_id: 3, side: 1, amount: 30, payout: 0 },
        ],
        my_winnings: [{ match_id: 4, payout: 15.45 }],
      }),
    )
    render(<WettenPage />)
    await screen.findByText('875,00 ¥$')
    await openTab('Meine')
    expect(screen.getByRole('heading', { name: 'Offen · 100 ¥$ gesetzt' })).toBeInTheDocument()
    expect(screen.getByText('+54,55 ¥$')).toBeInTheDocument()
    expect(screen.getByText('−30,00 ¥$')).toBeInTheDocument()
    expect(screen.getByText('+15,45 ¥$')).toBeInTheDocument()
  })

  it('shows the leaderboard with guests and the own row', async () => {
    render(<WettenPage />)
    await screen.findByText('875,00 ¥$')
    await openTab('Rangliste')
    const rows = screen.getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual([
      '🥇Lena1.142,50 ¥$',
      '🥈Anna (du)Gast1.025,00 ¥$',
      '🥉Lars1.020,00 ¥$',
      '4.BenGast950,00 ¥$',
    ])
  })
})
```

- [ ] **Step 3: Run to verify failure**

Run (in `frontend/`): `npx vitest run src/__tests__/money.test.ts src/__tests__/WettenPage.test.tsx`
Expected: FAIL (modules do not exist).

- [ ] **Step 4: Formatting and labels**

Create `frontend/src/utils/money.ts`:

```ts
const twoDecimals = new Intl.NumberFormat('de-DE', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})
const noDecimals = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 })

/** Balance or payout, e.g. "1.142,50 ¥$". */
export const formatMoney = (amount: number): string => `${twoDecimals.format(amount)} ¥$`

/** Stake or pot in whole ¥$, e.g. "1.500 ¥$". */
export const formatStake = (amount: number): string => `${noDecimals.format(amount)} ¥$`

export const formatOdds = (odds: number): string => twoDecimals.format(odds)

/** Profit with its sign, e.g. "+54,55 ¥$". */
export const formatProfit = (amount: number): string => {
  let sign = '±'
  if (amount > 0) sign = '+'
  if (amount < 0) sign = '−'
  return `${sign}${formatMoney(Math.abs(amount))}`
}
```

Create `frontend/src/mobile/betting/bettingLabels.ts`:

```ts
import type { BettingMatch, BetSide } from '../../api/types'

const KO_ROUNDS: Record<number, string> = { 1: 'Viertelfinale', 2: 'Halbfinale' }

export const roundLabel = (match: BettingMatch): string => {
  if (match.round_type === 'ko') {
    // Round 3 holds the third-place match and the final (the only match with legs).
    const lastRound = match.legs_to_win > 1 ? 'Finale' : 'Spiel um Platz 3'
    return KO_ROUNDS[match.round_number] ?? lastRound
  }
  const name = match.round_type === 'vorrunde' ? 'Vorrunde' : 'Nebenrunde'
  return `${name} · Runde ${match.round_number}`
}

export const teamName = (match: BettingMatch, side: BetSide): string =>
  side === 1 ? match.team1_name : match.team2_name

export const opponentName = (match: BettingMatch, side: BetSide): string =>
  side === 1 ? match.team2_name : match.team1_name
```

- [ ] **Step 5: Leaderboard component**

Create `frontend/src/components/BettingLeaderboard.tsx`:

```tsx
import type { BettingLeaderboardEntry } from '../api/types'
import { formatMoney } from '../utils/money'
import './BettingLeaderboard.css'

const MEDALS: Record<number, string> = { 1: '🥇', 2: '🥈', 3: '🥉' }

interface BettingLeaderboardProps {
  entries: BettingLeaderboardEntry[]
  /** Highlights the row of the logged-in person. */
  ownId?: number
}

export default function BettingLeaderboard({ entries, ownId }: BettingLeaderboardProps) {
  return (
    <ol className="betting-ranking">
      {entries.map((entry) => {
        const isOwn = entry.player_id === ownId
        return (
          <li
            key={entry.player_id}
            className={`betting-ranking-row${isOwn ? ' betting-ranking-row--own' : ''}`}
          >
            <span className="betting-ranking-rank">{MEDALS[entry.rank] ?? `${entry.rank}.`}</span>
            <span className="betting-ranking-name">{isOwn ? `${entry.name} (du)` : entry.name}</span>
            {entry.is_guest && <span className="betting-ranking-guest">Gast</span>}
            <span className="betting-ranking-total">{formatMoney(entry.total)}</span>
          </li>
        )
      })}
    </ol>
  )
}
```

Create `frontend/src/components/BettingLeaderboard.css`:

```css
/* ¥$ leaderboard, shared by the phone and the main screen */

.betting-ranking {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.betting-ranking-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 11px 14px;
  background: #1a1a2e;
  border: 1px solid transparent;
  border-radius: 9px;
  color: #f3f4f6;
}

.betting-ranking-row--own {
  border-color: #4fc3f7;
}

.betting-ranking-rank {
  min-width: 1.8em;
  text-align: center;
}

.betting-ranking-name {
  font-weight: 700;
  overflow-wrap: anywhere;
}

.betting-ranking-guest {
  color: #9ca3af;
  font-size: 0.8em;
}

.betting-ranking-total {
  margin-left: auto;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
```

- [ ] **Step 6: Match cards and own bets**

Create `frontend/src/mobile/betting/BetCard.tsx`:

```tsx
import type { BettingMatch, BetSide, MobileBet } from '../../api/types'
import { formatStake } from '../../utils/money'
import { roundLabel, teamName } from './bettingLabels'

/** Bet that is being entered but not placed yet. */
export interface BetDraft {
  matchId: number
  side: BetSide
  amount: string
}

const SIDES: BetSide[] = [1, 2]
const QUICK_STAKES = [10, 50, 100]

interface BetCardProps {
  match: BettingMatch
  isOwnMatch: boolean
  bet: MobileBet | undefined
  draft: BetDraft | null
  available: number
  busy: boolean
  error: string | null
  onDraftChange: (draft: BetDraft | null) => void
  onPlace: (draft: BetDraft) => void
  onWithdraw: (matchId: number) => void
}

/** Open match: tapping a name expands the card with the stake input. */
export default function BetCard({
  match,
  isOwnMatch,
  bet,
  draft,
  available,
  busy,
  error,
  onDraftChange,
  onPlace,
  onWithdraw,
}: BetCardProps) {
  // The stake of the current bet is available again when it is changed.
  const maxStake = Math.max(0, Math.floor(available) + (bet?.amount ?? 0))
  const stake = Number(draft?.amount ?? 0)
  const isLocked = isOwnMatch || (bet !== undefined && draft === null)

  const selectSide = (side: BetSide) =>
    onDraftChange({ matchId: match.match_id, side, amount: draft?.amount ?? '' })

  return (
    <article className="bet-card">
      <div className="bet-card-top">
        <span>{roundLabel(match)}</span>
        <span className="bet-pot">{`Topf ${formatStake(match.pot)}`}</span>
      </div>

      <div className="bet-teams">
        {SIDES.map((side) =>
          isLocked ? (
            <span key={side} className="bet-team bet-team--locked">
              {teamName(match, side)}
            </span>
          ) : (
            <button
              key={side}
              type="button"
              className="bet-team"
              aria-pressed={draft?.side === side}
              onClick={() => selectSide(side)}
            >
              {teamName(match, side)}
            </button>
          ),
        )}
      </div>

      {isOwnMatch && (
        <p className="bet-note">Dein eigenes Match – hier kannst du nicht wetten.</p>
      )}

      {bet !== undefined && draft === null && (
        <div className="bet-current">
          <span>{`${formatStake(bet.amount)} auf ${teamName(match, bet.side)}`}</span>
          <button
            type="button"
            className="bet-link"
            onClick={() =>
              onDraftChange({
                matchId: match.match_id,
                side: bet.side,
                amount: String(bet.amount),
              })
            }
          >
            Ändern
          </button>
        </div>
      )}

      {draft !== null && (
        <div className="bet-form">
          <label className="bet-amount">
            Einsatz in ¥$
            <input
              inputMode="numeric"
              autoComplete="off"
              value={draft.amount}
              onChange={(event) =>
                onDraftChange({ ...draft, amount: event.target.value.replace(/\D/g, '') })
              }
            />
          </label>
          <div className="bet-chips">
            {QUICK_STAKES.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() =>
                  onDraftChange({ ...draft, amount: String(Math.min(maxStake, stake + value)) })
                }
              >
                {`+${value}`}
              </button>
            ))}
            <button
              type="button"
              onClick={() => onDraftChange({ ...draft, amount: String(maxStake) })}
            >
              All-in
            </button>
          </div>
          {stake > maxStake && (
            <p className="bet-note">{`Du kannst höchstens ${formatStake(maxStake)} setzen.`}</p>
          )}
          {error !== null && (
            <p className="bet-error" role="alert">
              {error}
            </p>
          )}
          <button
            type="button"
            className="bet-submit"
            disabled={busy || stake < 1 || stake > maxStake}
            onClick={() => onPlace(draft)}
          >
            {`${formatStake(stake)} auf ${teamName(match, draft.side)} setzen`}
          </button>
          <div className="bet-form-links">
            {bet !== undefined && (
              <button
                type="button"
                className="bet-link"
                disabled={busy}
                onClick={() => onWithdraw(match.match_id)}
              >
                Wette zurückziehen
              </button>
            )}
            <button type="button" className="bet-link" onClick={() => onDraftChange(null)}>
              Abbrechen
            </button>
          </div>
        </div>
      )}
    </article>
  )
}
```

Create `frontend/src/mobile/betting/RunningMatchCard.tsx`:

```tsx
import type { BettingMatch, BetSide } from '../../api/types'
import { formatOdds, formatStake } from '../../utils/money'
import { roundLabel, teamName } from './bettingLabels'

const SIDES: BetSide[] = [1, 2]

/** Match after closing: odds and all bets are public. */
export default function RunningMatchCard({
  match,
  ownId,
}: {
  match: BettingMatch
  ownId: number
}) {
  const odds = { 1: match.odds1, 2: match.odds2 }

  return (
    <article className="bet-card bet-card--running">
      <div className="bet-card-top">
        <span>{`${roundLabel(match)} · Wetten geschlossen`}</span>
        <span className="bet-pot">{`Topf ${formatStake(match.pot)}`}</span>
      </div>
      <div className="bet-teams">
        {SIDES.map((side) => (
          <div key={side} className="bet-side">
            <span className="bet-side-name">{teamName(match, side)}</span>
            <span className="bet-odds">{formatOdds(odds[side] ?? 0)}</span>
            <ul className="bet-stakes">
              {match.stakes
                .filter((stake) => stake.side === side)
                .map((stake) => (
                  <li key={stake.player_id}>
                    <span>
                      {stake.name}
                      {stake.player_id === ownId && ' (du)'}
                      {stake.is_system && ' 🎁'}
                    </span>
                    <span>{stake.amount}</span>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="bet-note">🎁 = Einsatz vom System für die Spieler</p>
    </article>
  )
}
```

Create `frontend/src/mobile/betting/MyBets.tsx`:

```tsx
import type { BettingMatch, MobileBet, MobileBettingResponse } from '../../api/types'
import { formatOdds, formatProfit, formatStake } from '../../utils/money'
import { opponentName, teamName } from './bettingLabels'

const describeBet = (match: BettingMatch, bet: MobileBet): string => {
  const odds = bet.side === 1 ? match.odds1 : match.odds2
  const parts = [`gegen ${opponentName(match, bet.side)}`]
  if (bet.payout !== null) parts.push(formatStake(bet.amount))
  parts.push(odds !== null ? `Quote ${formatOdds(odds)}` : 'Quote noch offen')
  return parts.join(' · ')
}

const profitClass = (profit: number): string =>
  profit < 0 ? 'my-bet-value my-bet-value--loss' : 'my-bet-value my-bet-value--win'

export default function MyBets({ data }: { data: MobileBettingResponse }) {
  const matches = new Map(data.matches.map((match) => [match.match_id, match]))
  const rows = data.my_bets.flatMap((bet) => {
    const match = matches.get(bet.match_id)
    return match !== undefined ? [{ bet, match }] : []
  })
  const open = rows.filter(({ bet }) => bet.payout === null)
  // Latest result first
  const settled = rows.filter(({ bet }) => bet.payout !== null).reverse()

  return (
    <>
      <section>
        <h2 className="mobile-heading">{`Offen · ${formatStake(data.open_stakes)} gesetzt`}</h2>
        {open.length === 0 && <p className="mobile-hint">Du hast gerade keine offenen Wetten.</p>}
        <ul className="mobile-list">
          {open.map(({ bet, match }) => (
            <li key={bet.match_id} className="mobile-row">
              <span>
                <strong>{teamName(match, bet.side)}</strong>
                <small className="my-bet-details">{describeBet(match, bet)}</small>
              </span>
              <span className="my-bet-value">{formatStake(bet.amount)}</span>
            </li>
          ))}
        </ul>
      </section>

      {settled.length > 0 && (
        <section>
          <h2 className="mobile-heading">Abgerechnet</h2>
          <ul className="mobile-list">
            {settled.map(({ bet, match }) => {
              const profit = (bet.payout ?? 0) - bet.amount
              return (
                <li key={bet.match_id} className="mobile-row">
                  <span>
                    <strong>{teamName(match, bet.side)}</strong>
                    <small className="my-bet-details">{describeBet(match, bet)}</small>
                  </span>
                  <span className={profitClass(profit)}>{formatProfit(profit)}</span>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {data.my_winnings.length > 0 && (
        <section>
          <h2 className="mobile-heading">Einnahmen aus eigenen Siegen</h2>
          <ul className="mobile-list">
            {data.my_winnings.map(({ match_id: matchId, payout }) => {
              const match = matches.get(matchId)
              return (
                <li key={matchId} className="mobile-row">
                  <span>{match !== undefined && `${match.team1_name} – ${match.team2_name}`}</span>
                  <span className={profitClass(payout)}>{formatProfit(payout)}</span>
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </>
  )
}
```

- [ ] **Step 7: The page**

`frontend/src/mobile/TournamentData.tsx` — pass `reload` to the children: change the prop to

```tsx
  /** `reload` fetches the data again, e.g. after an own change. */
  children: (data: T, reload: () => void) => ReactNode
```

and the call at the end to `children(data, reload)`.

Create `frontend/src/mobile/screens/WettenPage.tsx`:

```tsx
import { useState } from 'react'
import { getMobileBetting, placeBet, withdrawBet } from '../../api/client'
import type { MobileBettingResponse } from '../../api/types'
import BettingLeaderboard from '../../components/BettingLeaderboard'
import { formatMoney } from '../../utils/money'
import BetCard, { type BetDraft } from '../betting/BetCard'
import MyBets from '../betting/MyBets'
import RunningMatchCard from '../betting/RunningMatchCard'
import TournamentData from '../TournamentData'
import './WettenPage.css'

type Tab = 'bets' | 'mine' | 'ranking'

const TABS: { id: Tab; label: string }[] = [
  { id: 'bets', label: 'Wetten' },
  { id: 'mine', label: 'Meine' },
  { id: 'ranking', label: 'Rangliste' },
]

interface BettingViewProps {
  data: MobileBettingResponse
  reload: () => void
}

function MatchList({ data, reload }: BettingViewProps) {
  // Only one card is expanded at a time. The draft lives here, so that live updates
  // of the match list do not discard it.
  const [draft, setDraft] = useState<BetDraft | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const running = data.matches.filter((match) => !match.is_open && match.winner_side === null)
  const open = data.matches.filter((match) => match.is_open)
  const missed = data.matches.find((match) => match.match_id === draft?.matchId && !match.is_open)

  const changeDraft = (next: BetDraft | null) => {
    setError(null)
    setDraft(next)
  }

  const submit = async (action: Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await action
      setDraft(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Das hat nicht geklappt.')
    } finally {
      setBusy(false)
      reload()
    }
  }

  return (
    <>
      {missed !== undefined && (
        <p className="bet-missed" role="status">
          {`Zu spät: Die Wetten für ${missed.team1_name} – ${missed.team2_name} sind geschlossen.`}
        </p>
      )}
      {running.length > 0 && (
        <section aria-label="Laufende Matches" className="bet-list">
          {running.map((match) => (
            <RunningMatchCard key={match.match_id} match={match} ownId={data.player_id} />
          ))}
        </section>
      )}
      <section aria-label="Offene Matches" className="bet-list">
        {open.length === 0 && (
          <p className="mobile-hint">Gerade gibt es kein Match, auf das du wetten kannst.</p>
        )}
        {open.map((match) => (
          <BetCard
            key={match.match_id}
            match={match}
            isOwnMatch={[...match.team1_ids, ...match.team2_ids].includes(data.player_id)}
            bet={data.my_bets.find((bet) => bet.match_id === match.match_id)}
            draft={draft?.matchId === match.match_id ? draft : null}
            available={data.available}
            busy={busy}
            error={error}
            onDraftChange={changeDraft}
            onPlace={({ matchId, side, amount }) =>
              void submit(placeBet(matchId, side, Number(amount)))
            }
            onWithdraw={(matchId) => void submit(withdrawBet(matchId))}
          />
        ))}
      </section>
    </>
  )
}

function BettingView({ data, reload }: BettingViewProps) {
  const [tab, setTab] = useState<Tab>('bets')

  return (
    <>
      <div className="betting-head">
        <p className="betting-balance">
          Verfügbar <strong>{formatMoney(data.available)}</strong>
        </p>
        <div className="betting-tabs" role="tablist">
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`betting-tab-${id}`}
              aria-selected={tab === id}
              aria-controls="betting-panel"
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div
        className="mobile-page"
        role="tabpanel"
        id="betting-panel"
        aria-labelledby={`betting-tab-${tab}`}
      >
        {tab === 'bets' && <MatchList data={data} reload={reload} />}
        {tab === 'mine' && <MyBets data={data} />}
        {tab === 'ranking' && (
          <>
            <BettingLeaderboard entries={data.leaderboard} ownId={data.player_id} />
            <p className="bet-note">
              Offene Einsätze zählen mit, bis das Match entschieden ist.
            </p>
          </>
        )}
      </div>
    </>
  )
}

export default function WettenPage() {
  return (
    <TournamentData load={getMobileBetting} errorText="Wetten konnten nicht geladen werden.">
      {(data, reload) => <BettingView data={data} reload={reload} />}
    </TournamentData>
  )
}
```

Create `frontend/src/mobile/screens/WettenPage.css`:

```css
/* Mobile WettenPage — balance, tabs and match cards */

/* Balance and tabs stay visible while the match list scrolls. */
.betting-head {
  position: sticky;
  top: 0;
  z-index: 1;
  margin: -16px -16px 0;
  padding: 0 16px;
  background: #0f0f1a;
}

.betting-balance {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: 12px 0 8px;
}

.betting-balance strong {
  color: #fbbf24;
  font-size: 1.5rem;
  font-variant-numeric: tabular-nums;
}

.betting-tabs {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  border-bottom: 1px solid #2a2a4a;
}

.betting-tabs button {
  padding: 12px 4px;
  background: none;
  border: none;
  border-bottom: 3px solid transparent;
  color: #9ca3af;
  font: inherit;
  cursor: pointer;
}

.betting-tabs button[aria-selected='true'] {
  border-bottom-color: #4fc3f7;
  color: #4fc3f7;
  font-weight: 700;
}

.betting-tabs button:focus-visible {
  outline: 2px solid #4fc3f7;
  outline-offset: -2px;
}

/* ----- Match cards ----- */

.bet-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.bet-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  background: #1a1a2e;
  border: 1px solid #2a2a4a;
  border-radius: 12px;
}

.bet-card--running {
  background: #1e2a1e;
  border-color: #2a4a2a;
}

.bet-card-top {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: 0.8rem;
}

.bet-pot {
  color: #fbbf24;
  font-weight: 700;
  white-space: nowrap;
}

.bet-teams {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.bet-team {
  min-height: 48px;
  padding: 8px;
  box-sizing: border-box;
  background: #16213e;
  border: 2px solid #374151;
  border-radius: 9px;
  color: #f3f4f6;
  font: inherit;
  font-weight: 700;
  overflow-wrap: anywhere;
  cursor: pointer;
}

.bet-team[aria-pressed='true'] {
  background: #1e3a5f;
  border-color: #4fc3f7;
}

.bet-team--locked {
  display: flex;
  align-items: center;
  justify-content: center;
  background: none;
  border-color: transparent;
  text-align: center;
  cursor: default;
}

.bet-current {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 4px 2px 12px;
  background: #0f0f1a;
  border-radius: 8px;
}

.bet-link {
  padding: 10px;
  background: none;
  border: none;
  color: #4fc3f7;
  font: inherit;
  cursor: pointer;
}

.bet-note {
  font-size: 0.8rem;
}

.bet-error {
  color: #fecaca;
}

.bet-missed {
  padding: 12px 14px;
  background: #3b1d22;
  border: 1px solid #7f2d38;
  border-radius: 8px;
  color: #fecaca;
}

/* ----- Stake input ----- */

.bet-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.bet-amount {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.bet-amount input {
  width: 50%;
  padding: 10px 12px;
  box-sizing: border-box;
  background: #0f0f1a;
  border: 1px solid #374151;
  border-radius: 8px;
  color: #f3f4f6;
  font: inherit;
  font-size: 1.25rem;
  font-weight: 700;
  text-align: right;
}

.bet-chips {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
}

.bet-chips button {
  padding: 11px 0;
  background: #2a2a4a;
  border: none;
  border-radius: 8px;
  color: #f3f4f6;
  font: inherit;
  cursor: pointer;
}

.bet-submit {
  padding: 13px;
  background: #fbbf24;
  border: none;
  border-radius: 9px;
  color: #1a1a2e;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}

.bet-submit:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.bet-form-links {
  display: flex;
  justify-content: space-around;
}

/* ----- Running match ----- */

.bet-side {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 0;
}

.bet-side-name {
  color: #f3f4f6;
  font-weight: 700;
  text-align: center;
  overflow-wrap: anywhere;
}

.bet-odds {
  color: #fbbf24;
  font-size: 1.6rem;
  font-weight: 700;
  line-height: 1.4;
}

.bet-stakes {
  width: 100%;
  margin: 0;
  padding: 0;
  font-size: 0.85rem;
  list-style: none;
}

.bet-stakes li {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}

/* ----- Own bets ----- */

.my-bet-details {
  display: block;
  color: #9ca3af;
}

.my-bet-value {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.my-bet-value--win {
  color: #81c784;
}

.my-bet-value--loss {
  color: #ef9a9a;
}
```

- [ ] **Step 8: Run the page tests**

Run: `npx vitest run src/__tests__/money.test.ts src/__tests__/WettenPage.test.tsx`
Expected: PASS.

- [ ] **Step 9: Route and home tile**

`frontend/src/__tests__/MobileHomeScreen.test.tsx`: add `[/wetten/i, '/mobile/wetten'],` to the `tile %s links to %s` list and delete the test "shows Wetten as disabled and not as a link". Run it: the new case must FAIL.

`frontend/src/App.tsx`: import `WettenPage` and add `{ path: 'wetten', element: <WettenPage /> },` after `profil`.

`frontend/src/mobile/screens/HomeScreen.tsx`: replace the Wetten tile and its comment by

```tsx
    { icon: '¥$', label: 'Wetten', subtext: 'Tippen + Rangliste', path: '/mobile/wetten' },
```

and, since every tile is a link now, simplify the list:

```tsx
        {tiles.map(({ icon, label, subtext, path }) => (
          <Link key={label} to={path} className="mobile-tile">
            <span className="mobile-tile-icon" aria-hidden="true">
              {icon}
            </span>
            <span className="mobile-tile-label">{label}</span>
            <span className="mobile-tile-subtext">{subtext}</span>
          </Link>
        ))}
```

`frontend/src/mobile/screens/HomeScreen.css`: remove the three `.mobile-tile--disabled` rules.

- [ ] **Step 10: Full frontend check, manual check, commit, ask for approval**

Run the full frontend check. Then start isolated servers (see Working Rules), place, change and withdraw a bet, close betting through the main screen API and compare with the approved mockup.

```bash
git add frontend
git commit -m "feat: add the mobile betting page"
```

Summarise, ask the user to test on a phone, merge only after approval.

---

## Task 33: Main Screen — Pots, Odds Bar and ¥$ Tab

**Branch:** `feature/main-screen-betting`

**Files:**
- Create: `frontend/src/hooks/useBetting.ts`, `frontend/src/components/OddsBar.tsx` + `.css`, `frontend/src/screens/BettingScreen.tsx` + `.css`
- Modify: `frontend/src/api/client.ts`, `frontend/src/components/NextMatchesPanel.tsx` + `.css`, `frontend/src/components/NavBar.tsx`, `frontend/src/screens/WalkOnScreen.tsx` + `.css`, `frontend/src/screens/BullThrowScreen.tsx` + `.css`, `frontend/src/App.tsx`
- Test: create `frontend/src/__tests__/BettingScreen.test.tsx`; modify `NextMatchesPanel.test.tsx`, `WalkOnScreen.test.tsx`, `BullThrowScreen.test.tsx`

- [ ] **Step 1: API client**

`frontend/src/api/client.ts` — import `BettingOverview` and add to the tournament endpoints:

```ts
export const getBetting = (tournamentId: number): Promise<BettingOverview> =>
  apiGet<BettingOverview>(`/tournaments/${tournamentId}/betting`)

export const closeBetting = (matchId: number): Promise<unknown> =>
  apiPost<unknown>(`/matches/${matchId}/close-betting`)
```

- [ ] **Step 2: Write the failing tests**

`NextMatchesPanel.test.tsx`: add `getBetting: vi.fn(),` to the client mock, import `getBetting` and the fixtures, make the default harmless in `renderPanel` (first line: `vi.mocked(getBetting).mockResolvedValue(overview)`), and add the test:

```tsx
import { makeBettingMatch, makeClosedMatch, makeOverview } from './bettingFixtures'

function renderPanel(matches: MatchRead[], overview = makeOverview()) {
  vi.mocked(getBetting).mockResolvedValue(overview)
  vi.mocked(getNextMatches).mockResolvedValue(matches)
  return render(
    <MemoryRouter>
      <NextMatchesPanel tournamentId={1} playerMap={{}} lastWsEvent={null} />
    </MemoryRouter>,
  )
}
```

```tsx
describe('NextMatchesPanel — betting', () => {
  it('shows the pot of open matches only', async () => {
    renderPanel(
      [makeMatch({ id: 1 }), makeMatch({ id: 2 }), makeMatch({ id: 3 })],
      makeOverview({
        matches: [
          makeBettingMatch({ match_id: 1, pot: 95, bet_count: 1 }),
          makeBettingMatch({ match_id: 2, pot: 130, bet_count: 3 }),
          makeClosedMatch({ match_id: 3 }),
        ],
      }),
    )
    expect(await screen.findByText('Topf 95 ¥$ · 1 Wette')).toBeInTheDocument()
    expect(screen.getByText('Topf 130 ¥$ · 3 Wetten')).toBeInTheDocument()
    expect(screen.queryByText(/Topf 170/)).not.toBeInTheDocument()
  })
})
```

`WalkOnScreen.test.tsx`: add `getBetting: vi.fn(),` and `closeBetting: vi.fn(),` to the client mock and to the import, import `makeBettingMatch, makeClosedMatch, makeOverview`, add to `beforeEach` after `resetAllMocks`:

```tsx
    vi.mocked(getBetting).mockResolvedValue(
      makeOverview({ matches: [makeBettingMatch({ match_id: 42 })] }),
    )
    vi.mocked(closeBetting).mockResolvedValue({})
```

and the tests:

```tsx
  const renderReady = async () => {
    vi.mocked(getMatch).mockResolvedValue(makeMatch())
    vi.mocked(getPlayers).mockResolvedValue([makePlayer(10, 'Lars'), makePlayer(20, 'Mike')])
    vi.mocked(getStandings).mockResolvedValue([])
    renderWalkOn()
    return screen.findByRole('button', { name: /musik starten/i })
  }

  it('closes betting with the music of player 1 and reveals the odds', async () => {
    const user = userEvent.setup()
    const startButton = await renderReady()
    expect(closeBetting).not.toHaveBeenCalled()
    expect(screen.queryByText('Wetten geschlossen')).not.toBeInTheDocument()

    vi.mocked(getBetting).mockResolvedValue(
      makeOverview({ matches: [makeClosedMatch({ match_id: 42 })] }),
    )
    await user.click(startButton)
    expect(closeBetting).toHaveBeenCalledWith(42)
    expect(await screen.findByText('Wetten geschlossen')).toBeInTheDocument()
    expect(screen.getByText('1,55')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /ready/i }))
    await user.click(screen.getByRole('button', { name: /musik starten/i }))
    expect(closeBetting).toHaveBeenCalledTimes(1)
  })

  it('goes on without the odds bar when betting fails', async () => {
    vi.mocked(getBetting).mockRejectedValue(new Error('offline'))
    vi.mocked(closeBetting).mockRejectedValue(new Error('offline'))
    const user = userEvent.setup()
    await user.click(await renderReady())
    expect(await screen.findByRole('button', { name: /ready/i })).toBeInTheDocument()
    expect(mockPlay).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Wetten geschlossen')).not.toBeInTheDocument()
  })
```

`BullThrowScreen.test.tsx`: add `getBetting: vi.fn(),` to the client mock and import, import the fixtures, add to `beforeEach`:

```tsx
    vi.mocked(getBetting).mockResolvedValue(makeOverview({ matches: [makeBettingMatch()] }))
```

and the test:

```tsx
  it('reveals the odds with the bull throw result', async () => {
    vi.mocked(getMatch).mockResolvedValue(makeMatch())
    vi.mocked(getPlayers).mockResolvedValue([makePlayer(10, 'Lars'), makePlayer(20, 'Mike')])
    vi.mocked(recordBullThrow).mockResolvedValue(makeBullResult(10, [10, 20]))
    const user = userEvent.setup()
    renderBullThrow()

    await user.click(await screen.findByRole('button', { name: /lars/i }))
    expect(screen.queryByText('Wetten geschlossen')).not.toBeInTheDocument()

    vi.mocked(getBetting).mockResolvedValue(makeOverview({ matches: [makeClosedMatch()] }))
    await user.click(screen.getByRole('button', { name: /auswerten/i }))
    expect(await screen.findByText('Wetten geschlossen')).toBeInTheDocument()
    expect(screen.getByText('2,83')).toBeInTheDocument()
  })
```

Create `frontend/src/__tests__/BettingScreen.test.tsx`:

```tsx
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { getBetting } from '../api/client'
import BettingScreen from '../screens/BettingScreen'
import { makeOverview } from './bettingFixtures'

vi.mock('../api/client', () => ({ getBetting: vi.fn() }))
vi.mock('../hooks/useWebSocket', () => ({
  useWebSocket: () => ({ lastEvent: null, isConnected: true }),
}))

let tournamentId: number | null
vi.mock('../contexts/TournamentContext', () => ({ useTournament: () => ({ tournamentId }) }))

const renderScreen = () =>
  render(
    <MemoryRouter>
      <BettingScreen />
    </MemoryRouter>,
  )

describe('BettingScreen', () => {
  beforeEach(() => {
    tournamentId = 1
    vi.mocked(getBetting).mockResolvedValue(makeOverview())
  })

  it('shows the leaderboard', async () => {
    renderScreen()
    expect(await screen.findByText('Lena')).toBeInTheDocument()
    expect(screen.getByText('1.142,50 ¥$')).toBeInTheDocument()
    expect(screen.getAllByText('Gast')).toHaveLength(2)
  })

  it('asks for a tournament if none is selected', () => {
    tournamentId = null
    renderScreen()
    expect(screen.getByText(/kein aktives turnier/i)).toBeInTheDocument()
  })
})
```

- [ ] **Step 3: Run to verify failure**

Run: `npx vitest run src/__tests__/NextMatchesPanel.test.tsx src/__tests__/WalkOnScreen.test.tsx src/__tests__/BullThrowScreen.test.tsx src/__tests__/BettingScreen.test.tsx`
Expected: the new tests FAIL.

- [ ] **Step 4: Hook and odds bar**

Create `frontend/src/hooks/useBetting.ts`:

```ts
import { useEffect, useState } from 'react'
import { getBetting } from '../api/client'
import type { BettingOverview } from '../api/types'

/**
 * Loads pots, odds and leaderboard for the main screen, again on every change of
 * `refresh`. Returns null until the first success: a betting problem must never
 * block the referee, so errors only keep the last known data.
 */
export function useBetting(
  tournamentId: number | null,
  refresh: unknown,
): BettingOverview | null {
  const [overview, setOverview] = useState<BettingOverview | null>(null)

  useEffect(() => {
    if (tournamentId === null) return undefined
    let cancelled = false
    getBetting(tournamentId)
      .then((next) => {
        if (!cancelled) setOverview(next)
      })
      .catch((err: unknown) => {
        console.warn('[useBetting] Loading failed:', err)
      })
    return () => {
      cancelled = true
    }
  }, [tournamentId, refresh])

  return overview
}
```

Create `frontend/src/components/OddsBar.tsx`:

```tsx
import type { BettingOverview } from '../api/types'
import { formatOdds, formatStake } from '../utils/money'
import './OddsBar.css'

interface OddsBarProps {
  overview: BettingOverview | null
  matchId: number
}

/** Reveals the odds as soon as betting is closed; renders nothing before. */
export default function OddsBar({ overview, matchId }: OddsBarProps) {
  const match = overview?.matches.find((candidate) => candidate.match_id === matchId)
  if (match === undefined || match.odds1 === null || match.odds2 === null) return null

  return (
    <div className="odds-bar">
      <div className="odds-bar-side">
        <span>{match.team1_name}</span>
        <strong>{formatOdds(match.odds1)}</strong>
      </div>
      <div className="odds-bar-center">
        <span>Wetten geschlossen</span>
        <span className="odds-bar-pot">{`Topf ${formatStake(match.pot)}`}</span>
      </div>
      <div className="odds-bar-side odds-bar-side--right">
        <span>{match.team2_name}</span>
        <strong>{formatOdds(match.odds2)}</strong>
      </div>
    </div>
  )
}
```

Create `frontend/src/components/OddsBar.css`:

```css
/* OddsBar — bottom bar of the walk-on and bull throw screens */

.odds-bar {
  flex: none;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 1rem;
  width: 100%;
  padding: 0.75rem 2rem;
  box-sizing: border-box;
  background: #1a1a2e;
  border-top: 3px solid #fbbf24;
  color: #f3f4f6;
}

.odds-bar-side {
  display: flex;
  align-items: baseline;
  gap: 1rem;
  font-size: 1.3rem;
  font-weight: 700;
}

.odds-bar-side--right {
  justify-content: flex-end;
}

.odds-bar-side strong {
  color: #fbbf24;
  font-size: 2.2rem;
  line-height: 1.2;
}

.odds-bar-center {
  display: flex;
  flex-direction: column;
  align-items: center;
  color: #9ca3af;
}

.odds-bar-pot {
  color: #fbbf24;
  font-weight: 700;
}
```

- [ ] **Step 5: Next matches**

`frontend/src/components/NextMatchesPanel.tsx`: import `useBetting`, `formatStake` and the type `BettingMatch`. Add `betting?: BettingMatch` to `MatchCardProps`, destructure it in `MatchCard`, and extend the card header:

```tsx
      <div className="nm-card-header">
        <span className="nm-round-label">{roundLabel(match)}</span>
        {betting?.is_open && (
          <span className="nm-pot">
            {`Topf ${formatStake(betting.pot)} · ${betting.bet_count} ${betting.bet_count === 1 ? 'Wette' : 'Wetten'}`}
          </span>
        )}
      </div>
```

In `NextMatchesPanel`, add after the `matches` state `const overview = useBetting(tournamentId, lastWsEvent)` and pass to `MatchCard`:

```tsx
            <MatchCard
              match={match}
              playerMap={playerMap}
              betting={overview?.matches.find((entry) => entry.match_id === match.id)}
            />
```

`NextMatchesPanel.css`: add `gap: 1.5rem;` to `.nm-card-header` and append:

```css
.nm-pot {
  color: #fbbf24;
  font-size: 0.9rem;
  font-weight: 700;
}
```

- [ ] **Step 6: Walk-on screen**

`frontend/src/screens/WalkOnScreen.tsx`: import `closeBetting`, `OddsBar` and `useBetting`; add below the other state:

```tsx
  const [closedCount, setClosedCount] = useState(0)
  const betting = useBetting(match?.tournament_id ?? null, closedCount)
```

Add the function before `handleButton` and call `endBetting(match.id)` as the first line of `case 'p1-idle':`

```tsx
  // The walk-on never waits for this: the bull throw closes betting in any case.
  function endBetting(id: number): void {
    closeBetting(id)
      .then(() => setClosedCount((count) => count + 1))
      .catch((err: unknown) => {
        console.warn('[WalkOnScreen] Closing the bets failed:', err)
      })
  }
```

Wrap the returned `<div className="walkon-screen">…</div>`:

```tsx
    <div className="walkon-page">
      <div className="walkon-screen">…unchanged content…</div>
      <OddsBar overview={betting} matchId={match.id} />
    </div>
```

`WalkOnScreen.css`: add the wrapper and replace `height: 100vh;` of `.walkon-screen` (the button stays above the bar, because it is positioned inside `.walkon-screen`):

```css
.walkon-page {
  height: 100vh;
  display: flex;
  flex-direction: column;
}

.walkon-screen {
  flex: 1;
  min-height: 0;
  background: #0f0f1a;
  display: flex;
  position: relative;
  overflow: hidden;
}
```

- [ ] **Step 7: Bull throw screen**

`frontend/src/screens/BullThrowScreen.tsx`: import `OddsBar` and `useBetting`; add below the other state (before the early returns):

```tsx
  // The bull throw closes betting, so its result is the moment to reload.
  const betting = useBetting(match?.tournament_id ?? null, result)
```

Add as last child of `<div className="bull-screen">`:

```tsx
      <div className="bull-odds">
        <OddsBar overview={betting} matchId={match.id} />
      </div>
```

`BullThrowScreen.css`: change the bottom padding of `.bull-screen` to `7rem` (`padding: 2rem 1rem 7rem;`), so that the bar never covers a button, and append:

```css
.bull-odds {
  position: fixed;
  right: 0;
  bottom: 0;
  left: 0;
}
```

- [ ] **Step 8: ¥$ tab**

Create `frontend/src/screens/BettingScreen.tsx`:

```tsx
import BettingLeaderboard from '../components/BettingLeaderboard'
import NavBar from '../components/NavBar'
import { useTournament } from '../contexts/TournamentContext'
import { useBetting } from '../hooks/useBetting'
import { useWebSocket } from '../hooks/useWebSocket'
import './overview.css'
import './BettingScreen.css'

export default function BettingScreen() {
  const { tournamentId } = useTournament()
  const { lastEvent } = useWebSocket('tournament', tournamentId ?? 0)
  const overview = useBetting(tournamentId, lastEvent)

  if (tournamentId === null) {
    return (
      <div className="overview-screen">
        <NavBar />
        <p className="overview-empty">Kein aktives Turnier. Bitte zuerst ein Turnier starten.</p>
      </div>
    )
  }

  return (
    <div className="overview-screen">
      <NavBar />
      <div className="overview-content overview-content--single betting-screen">
        <div className="overview-title-row">
          <h1 className="overview-heading">¥$-Rangliste</h1>
        </div>
        {overview !== null && <BettingLeaderboard entries={overview.leaderboard} />}
      </div>
    </div>
  )
}
```

Create `frontend/src/screens/BettingScreen.css`:

```css
/* BettingScreen — ¥$ leaderboard on the main screen */

.betting-screen {
  width: 100%;
  margin: 0 auto;
  box-sizing: border-box;
  align-items: stretch;
  font-size: 1.15rem;
}
```

`frontend/src/components/NavBar.tsx`: add after the Lightning link:

```tsx
      <NavLink
        to="/betting"
        className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
      >
        ¥$
      </NavLink>
```

`frontend/src/App.tsx`: import `BettingScreen` and add `{ path: '/betting', element: <BettingScreen /> },` after `/lightning`.

- [ ] **Step 9: Run the four test files, then the full frontend check**

Expected: all PASS, no type errors, no new lint findings.

- [ ] **Step 10: Manual check, commit, ask for approval**

With isolated servers: pot on "Nächste Matches", walk-on in the KO phase (bar appears with the music, button not covered), bull throw in the Vorrunde (bar appears with the result), "¥$" tab updates live.

```bash
git add frontend
git commit -m "feat: show pots, odds and the leaderboard on the main screen"
```

Summarise, ask the user to test, merge only after approval.

---

## Task 34: Certificates

**Branch:** `feature/betting-certificates`

**Files:**
- Create: `frontend/src/screens/CertificatesScreen.tsx` + `.css`
- Modify: `frontend/src/screens/BettingScreen.tsx` + `.css`, `frontend/src/App.tsx`
- Test: create `frontend/src/__tests__/CertificatesScreen.test.tsx`; modify `BettingScreen.test.tsx`

- [ ] **Step 1: Write the failing tests**

Add to `BettingScreen.test.tsx`:

```tsx
  it('offers the certificates only after the tournament', async () => {
    const { unmount } = renderScreen()
    await screen.findByText('Lena')
    expect(screen.queryByRole('link', { name: /zertifikate/i })).not.toBeInTheDocument()
    unmount()

    vi.mocked(getBetting).mockResolvedValue(makeOverview({ is_finished: true }))
    renderScreen()
    const link = await screen.findByRole('link', { name: 'Zertifikate drucken' })
    expect(link).toHaveAttribute('href', '/certificates')
  })
```

Create `frontend/src/__tests__/CertificatesScreen.test.tsx`:

```tsx
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { getBetting } from '../api/client'
import CertificatesScreen from '../screens/CertificatesScreen'
import { makeOverview } from './bettingFixtures'

vi.mock('../api/client', () => ({ getBetting: vi.fn() }))
vi.mock('../contexts/TournamentContext', () => ({ useTournament: () => ({ tournamentId: 1 }) }))

const renderScreen = () =>
  render(
    <MemoryRouter>
      <CertificatesScreen />
    </MemoryRouter>,
  )

describe('CertificatesScreen', () => {
  beforeEach(() => {
    vi.mocked(getBetting).mockResolvedValue(makeOverview({ is_finished: true }))
  })

  it('creates one certificate for each of the top 3', async () => {
    renderScreen()
    const pages = await screen.findAllByRole('article')
    expect(pages).toHaveLength(3)
    expect(within(pages[0]).getByText('Lena')).toBeInTheDocument()
    expect(within(pages[0]).getByText('1. Platz der ¥$-Rangliste')).toBeInTheDocument()
    expect(within(pages[0]).getByText('1.142,50 ¥$')).toBeInTheDocument()
    expect(within(pages[0]).getByText('Backsberger Open 2027')).toBeInTheDocument()
    expect(screen.queryByText('Ben')).not.toBeInTheDocument()
  })

  it('includes everybody who shares a rank', async () => {
    const [first, second, third, fourth] = makeOverview().leaderboard
    vi.mocked(getBetting).mockResolvedValue(
      makeOverview({
        is_finished: true,
        tournament_name: null,
        leaderboard: [first, second, third, { ...fourth, rank: 3, total: 1020 }],
      }),
    )
    renderScreen()
    expect(await screen.findAllByRole('article')).toHaveLength(4)
    expect(screen.getAllByText('Backsberger Open')).toHaveLength(4)
  })

  it('opens the print dialog', async () => {
    const print = vi.fn()
    vi.stubGlobal('print', print)
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Drucken' }))
    expect(print).toHaveBeenCalledTimes(1)
    vi.unstubAllGlobals()
  })

  it('has nothing to print while the tournament is running', async () => {
    vi.mocked(getBetting).mockResolvedValue(makeOverview())
    renderScreen()
    expect(await screen.findByText(/erst nach dem turnier/i)).toBeInTheDocument()
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
  })
})
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run src/__tests__/CertificatesScreen.test.tsx src/__tests__/BettingScreen.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement**

Create `frontend/src/screens/CertificatesScreen.tsx`:

```tsx
import { Link } from 'react-router-dom'
import { useTournament } from '../contexts/TournamentContext'
import { useBetting } from '../hooks/useBetting'
import { formatMoney } from '../utils/money'
import './CertificatesScreen.css'

const LAST_AWARDED_RANK = 3

/** Print view: one A4 page in landscape for each of the top 3 ¥$ earners. */
export default function CertificatesScreen() {
  const { tournamentId } = useTournament()
  const overview = useBetting(tournamentId, null)
  const isReady = overview !== null && overview.is_finished
  const date = new Date().toLocaleDateString('de-DE', { dateStyle: 'long' })

  return (
    <div className="certificates">
      <div className="certificates-actions">
        <Link to="/betting">← Zurück zur Rangliste</Link>
        {isReady && (
          <button type="button" onClick={() => window.print()}>
            Drucken
          </button>
        )}
      </div>
      {!isReady && (
        <p className="certificates-hint">Zertifikate gibt es erst nach dem Turnier.</p>
      )}
      {isReady &&
        overview.leaderboard
          .filter((entry) => entry.rank <= LAST_AWARDED_RANK)
          .map((entry) => (
            <article key={entry.player_id} className="certificate">
              <div className="certificate-frame">
                <p className="certificate-tournament">
                  {overview.tournament_name ?? 'Backsberger Open'}
                </p>
                <div>
                  <h1 className="certificate-title">Darts Expert</h1>
                  <p>{`${entry.rank}. Platz der ¥$-Rangliste`}</p>
                </div>
                <p className="certificate-name">{entry.name}</p>
                <p className="certificate-text">
                  hat mit Fachwissen, Nervenstärke und einer Prise Glück
                  <br />
                  aus 1.000 ¥$ stolze <strong>{formatMoney(entry.total)}</strong> gemacht.
                </p>
                <div className="certificate-footer">
                  <span>{date}</span>
                  <span className="certificate-signature">Turnierleitung</span>
                </div>
              </div>
            </article>
          ))}
    </div>
  )
}
```

Create `frontend/src/screens/CertificatesScreen.css`:

```css
/* CertificatesScreen — preview on screen, one A4 landscape page each in print */

@page {
  size: A4 landscape;
  margin: 0;
}

.certificates {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 24px;
  min-height: 100vh;
  padding: 24px;
  box-sizing: border-box;
  background: #0f0f1a;
}

.certificates-actions {
  display: flex;
  align-items: center;
  gap: 24px;
}

.certificates-actions a {
  color: #a78bfa;
}

.certificates-actions button {
  padding: 0.75rem 1.75rem;
  background: #6d28d9;
  border: none;
  border-radius: 6px;
  color: #fff;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}

.certificates-hint {
  color: #9ca3af;
}

.certificate {
  width: 297mm;
  height: 209mm; /* 1 mm less than A4: rounding must not create empty pages */
  padding: 12mm;
  box-sizing: border-box;
  background: #fffdf5;
  color: #2b2410;
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 6mm;
  line-height: 1.5;
  text-align: center;
  print-color-adjust: exact;
}

.certificate-frame {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  height: 100%;
  padding: 14mm 18mm;
  box-sizing: border-box;
  border: 2mm double #b8860b;
}

.certificate-tournament {
  letter-spacing: 0.15em;
  text-transform: uppercase;
}

.certificate-title {
  margin: 0;
  color: #8a6508;
  font-family: inherit;
  font-size: 20mm;
  font-weight: 700;
  letter-spacing: normal;
  line-height: 1.2;
}

.certificate-name {
  font-size: 16mm;
  font-weight: 700;
  line-height: 1.2;
}

.certificate-footer {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  width: 100%;
  font-size: 4.5mm;
}

.certificate-signature {
  min-width: 70mm;
  padding-top: 1mm;
  border-top: 0.3mm solid currentcolor;
}

@media print {
  .certificates {
    display: block;
    min-height: 0;
    padding: 0;
    background: none;
  }

  .certificates-actions {
    display: none;
  }

  .certificate {
    break-after: page;
  }

  .certificate:last-child {
    break-after: auto;
  }
}
```

`frontend/src/screens/BettingScreen.tsx`: import `Link` from `react-router-dom` and add after the heading:

```tsx
          {overview?.is_finished && (
            <Link to="/certificates" className="betting-certificates-link">
              Zertifikate drucken
            </Link>
          )}
```

`BettingScreen.css`: append:

```css
.betting-certificates-link {
  margin-left: auto;
  padding: 0.6rem 1.25rem;
  background: #6d28d9;
  border-radius: 6px;
  color: #fff;
  font-size: 1rem;
  font-weight: 600;
  text-decoration: none;
}
```

`frontend/src/App.tsx`: import `CertificatesScreen` and add `{ path: '/certificates', element: <CertificatesScreen /> },` after `/betting`.

- [ ] **Step 4: Run the two test files, then the full frontend check**

Expected: all PASS, no type errors, no new lint findings.

- [ ] **Step 5: Check the print result**

With isolated servers and a finished tournament in the database copy, open "¥$" → "Zertifikate drucken" → "Drucken" and look at the print preview: three pages, landscape, frame complete, no empty page.

- [ ] **Step 6: Commit and ask for approval**

```bash
git add frontend
git commit -m "feat: add printable Darts Expert certificates"
```

Summarise, ask the user to test, merge only after approval.

---

## End of Cycle

- [ ] Full backend and frontend run on `development`; `npm run build` succeeds.
- [ ] One complete tournament with bets on isolated servers: Vorrunde, KO, Lightning, final, undo of a match-winning visit, certificates.
- [ ] Tick off Cycle 4 in `ROADMAP.md`, write `lessons_learned/cycle_4.md` together with the user.
- [ ] After the user's approval: merge `development` into `master`, tag `v4.0`, `git push origin master` and `git push origin --tags`.
