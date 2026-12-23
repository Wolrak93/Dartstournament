"""Repository for throw profiles."""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.throw_profile import ThrowProfile


async def get_throw_profile(db: AsyncSession, player_id: int) -> ThrowProfile | None:
    return await db.get(ThrowProfile, player_id)


async def save_throw_profile(
    db: AsyncSession,
    player_id: int,
    sigma: int,
    strong_sigma: int,
    strong_fields: list[str],
) -> ThrowProfile:
    """Create the profile or replace the previous one of this player."""
    profile = await db.merge(
        ThrowProfile(
            player_id=player_id,
            sigma=sigma,
            strong_sigma=strong_sigma,
            strong_fields=strong_fields,
        )
    )
    await db.flush()
    return profile


async def delete_throw_profile(db: AsyncSession, player_id: int) -> None:
    profile = await get_throw_profile(db, player_id)
    if profile is not None:
        await db.delete(profile)
        await db.flush()
