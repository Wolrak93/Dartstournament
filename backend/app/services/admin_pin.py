"""Admin PIN: hashing, tokens for the browser and the limit for wrong entries."""

from __future__ import annotations

import hashlib
import hmac
import secrets
from datetime import UTC, datetime, timedelta
from time import monotonic

import jwt

TOKEN_HOURS = 24
MAX_WRONG_ENTRIES = 5
LOCK_SECONDS = 60

_ALGORITHM = "HS256"


def _derive(pin: str, salt: bytes) -> bytes:
    return hashlib.scrypt(pin.encode(), salt=salt, n=2**14, r=8, p=1)


def hash_pin(pin: str) -> str:
    salt = secrets.token_bytes(16)
    return f"{salt.hex()}:{_derive(pin, salt).hex()}"


def verify_pin(pin: str, pin_hash: str) -> bool:
    salt, expected = (bytes.fromhex(part) for part in pin_hash.split(":"))
    return hmac.compare_digest(_derive(pin, salt), expected)


def new_token_key() -> str:
    return secrets.token_hex(32)


def create_token(key: str) -> str:
    expires = datetime.now(UTC) + timedelta(hours=TOKEN_HOURS)
    return jwt.encode({"sub": "admin", "exp": expires}, key, algorithm=_ALGORITHM)


def is_valid_token(token: str, key: str) -> bool:
    try:
        jwt.decode(token, key, algorithms=[_ALGORITHM])
    except jwt.PyJWTError:
        return False
    return True


class AttemptLimit:
    """Counts wrong entries of all browsers together."""

    def __init__(self) -> None:
        self._wrong = 0
        self._locked_until = 0.0

    def is_locked(self) -> bool:
        return monotonic() < self._locked_until

    def record(self, correct: bool) -> None:
        self._wrong = 0 if correct else self._wrong + 1
        if self._wrong >= MAX_WRONG_ENTRIES:
            self._wrong = 0
            self._locked_until = monotonic() + LOCK_SECONDS


attempts = AttemptLimit()
