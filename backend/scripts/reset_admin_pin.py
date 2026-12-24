"""Remove a forgotten admin PIN. The start page then asks for a new one.

Usage:
    cd backend
    uv run python scripts/reset_admin_pin.py
"""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path

# Ensure the backend package is importable when run from the backend/ directory.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import delete

from app.database import AsyncSessionLocal, init_db
from app.models.admin_access import AdminAccess


async def main() -> None:
    await init_db()
    async with AsyncSessionLocal() as db:
        await db.execute(delete(AdminAccess))
        await db.commit()
    print("The admin PIN is removed. Open the start page now and set a new one.")


if __name__ == "__main__":
    asyncio.run(main())
