"""Admin PIN endpoints and the guard for everything the start page can change."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.exceptions import AppError, conflict
from app.models.admin_access import AdminAccess
from app.services import admin_pin

router = APIRouter(prefix="/admin", tags=["admin"])

_ROW_ID = 1
_optional_bearer = HTTPBearer(auto_error=False)

Pin = Annotated[str, Field(pattern=r"^[0-9]{4,8}$")]


class PinRequest(BaseModel):
    pin: Pin


class PinChangeRequest(BaseModel):
    current_pin: Pin
    new_pin: Pin


class AdminToken(BaseModel):
    token: str


class AdminStatus(BaseModel):
    configured: bool
    unlocked: bool


async def _is_unlocked(
    credentials: HTTPAuthorizationCredentials | None = Depends(_optional_bearer),
    db: AsyncSession = Depends(get_db),
) -> bool:
    access = await db.get(AdminAccess, _ROW_ID)
    return (
        access is not None
        and credentials is not None
        and admin_pin.is_valid_token(credentials.credentials, access.token_key)
    )


async def require_admin(unlocked: bool = Depends(_is_unlocked)) -> None:
    if not unlocked:
        raise AppError(401, "Bitte zuerst die Admin-PIN eingeben.", "admin_required")


async def _check_pin(db: AsyncSession, pin: str) -> AdminAccess:
    access = await db.get(AdminAccess, _ROW_ID)
    if access is None:
        raise conflict("Es ist noch keine Admin-PIN festgelegt.", "pin_not_set")
    # No await from here on, so parallel requests cannot get around the limit.
    if admin_pin.attempts.is_locked():
        raise AppError(
            429, "Zu viele Fehlversuche. Bitte eine Minute warten.", "pin_locked"
        )
    correct = admin_pin.verify_pin(pin, access.pin_hash)
    admin_pin.attempts.record(correct)
    if not correct:
        raise AppError(401, "Die PIN ist falsch.", "wrong_pin")
    return access


@router.get("/status", response_model=AdminStatus)
async def get_status(
    unlocked: bool = Depends(_is_unlocked), db: AsyncSession = Depends(get_db)
) -> AdminStatus:
    configured = await db.get(AdminAccess, _ROW_ID) is not None
    return AdminStatus(configured=configured, unlocked=unlocked)


@router.post("/setup", response_model=AdminToken, status_code=201)
async def set_first_pin(
    body: PinRequest, db: AsyncSession = Depends(get_db)
) -> AdminToken:
    key = admin_pin.new_token_key()
    db.add(
        AdminAccess(id=_ROW_ID, pin_hash=admin_pin.hash_pin(body.pin), token_key=key)
    )
    try:
        await db.commit()
    except IntegrityError as error:
        raise conflict(
            "Es ist schon eine Admin-PIN festgelegt.", "pin_already_set"
        ) from error
    return AdminToken(token=admin_pin.create_token(key))


@router.post("/login", response_model=AdminToken)
async def login(body: PinRequest, db: AsyncSession = Depends(get_db)) -> AdminToken:
    access = await _check_pin(db, body.pin)
    return AdminToken(token=admin_pin.create_token(access.token_key))


@router.put("/pin", response_model=AdminToken, dependencies=[Depends(require_admin)])
async def change_pin(
    body: PinChangeRequest, db: AsyncSession = Depends(get_db)
) -> AdminToken:
    access = await _check_pin(db, body.current_pin)
    access.pin_hash = admin_pin.hash_pin(body.new_pin)
    access.token_key = admin_pin.new_token_key()
    await db.commit()
    return AdminToken(token=admin_pin.create_token(access.token_key))
