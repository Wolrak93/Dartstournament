import json
from pathlib import Path

from sqlalchemy import text
from sqlalchemy.ext.asyncio import (
    AsyncConnection,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase

DATABASE_URL = "sqlite+aiosqlite:///./darts.db"

engine = create_async_engine(DATABASE_URL, echo=False)

AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


class Base(DeclarativeBase):
    pass


async def get_db() -> AsyncSession:
    async with AsyncSessionLocal() as session:
        yield session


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


def load_player_profiles() -> dict[str, dict[str, str]]:
    """Texts of the known players by name: nickname, fun_fact, best_performance."""
    path = Path(__file__).parent / "data" / "player_profiles.json"
    return json.loads(path.read_text(encoding="utf-8"))


async def _add_player_texts(conn: AsyncConnection, columns: list[str]) -> None:
    """Fill the texts only together with a new column, so edits are never lost."""
    for column, length in (
        ("nickname", 50),
        ("fun_fact", 200),
        ("best_performance", 200),
    ):
        if column in columns:
            continue
        await conn.execute(
            text(f"ALTER TABLE players ADD COLUMN {column} VARCHAR({length})")
        )
        for name, texts in load_player_profiles().items():
            await conn.execute(
                text(f"UPDATE players SET {column} = :value WHERE name = :name"),
                {"value": texts[column], "name": name},
            )


async def init_db() -> None:
    async with engine.begin() as conn:
        await _drop_legacy_betting_tables(conn)
        await conn.run_sync(Base.metadata.create_all)
        # Migration: add 'name' column to tournaments if it does not exist yet
        result = await conn.execute(text("PRAGMA table_info(tournaments)"))
        columns = [row[1] for row in result.fetchall()]
        if "name" not in columns:
            await conn.execute(text("ALTER TABLE tournaments ADD COLUMN name VARCHAR"))
        # Migration: the phones show the tournament last opened on the main screen
        if "activation" not in columns:
            await conn.execute(
                text(
                    "ALTER TABLE tournaments "
                    "ADD COLUMN activation INTEGER NOT NULL DEFAULT 0"
                )
            )
        # Migration: all tournaments so far were played with a Lightning Round
        if "has_lightning" not in columns:
            await conn.execute(
                text(
                    "ALTER TABLE tournaments "
                    "ADD COLUMN has_lightning BOOLEAN NOT NULL DEFAULT 1"
                )
            )
        result = await conn.execute(text("PRAGMA table_info(players)"))
        columns = [row[1] for row in result.fetchall()]
        if "pin" not in columns:
            await conn.execute(text("ALTER TABLE players ADD COLUMN pin VARCHAR(4)"))
        if "is_spectator" not in columns:
            await conn.execute(
                text(
                    "ALTER TABLE players "
                    "ADD COLUMN is_spectator BOOLEAN NOT NULL DEFAULT 0"
                )
            )
        await _add_player_texts(conn, columns)
        # Migration: legs (best of 3 in the final)
        for table, column in (("matches", "legs_to_win"), ("visits", "leg_number")):
            result = await conn.execute(text(f"PRAGMA table_info({table})"))
            if column not in [row[1] for row in result.fetchall()]:
                await conn.execute(
                    text(
                        f"ALTER TABLE {table} "
                        f"ADD COLUMN {column} INTEGER NOT NULL DEFAULT 1"
                    )
                )
        # Migration: betting closes before the match leaves the status 'pending'
        result = await conn.execute(text("PRAGMA table_info(matches)"))
        columns = [row[1] for row in result.fetchall()]
        if "betting_closed" not in columns:
            await conn.execute(
                text(
                    "ALTER TABLE matches "
                    "ADD COLUMN betting_closed BOOLEAN NOT NULL DEFAULT 0"
                )
            )
        # Migration: referees volunteer only for games opened on the main screen
        for table in ("matches", "rumbles"):
            result = await conn.execute(text(f"PRAGMA table_info({table})"))
            if "is_opened" not in [row[1] for row in result.fetchall()]:
                await conn.execute(
                    text(
                        f"ALTER TABLE {table} "
                        "ADD COLUMN is_opened BOOLEAN NOT NULL DEFAULT 0"
                    )
                )
        # Migration: referee on the phone
        if "referee_id" not in columns:
            await conn.execute(
                text(
                    "ALTER TABLE matches "
                    "ADD COLUMN referee_id INTEGER REFERENCES players(id)"
                )
            )
