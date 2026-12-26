"""The admin PIN protects the start page and everything that it can change."""

from __future__ import annotations

import jwt
import pytest

import app.services.admin_pin as admin_pin
from app.main import app
from app.routers.admin import require_admin

PIN = "2468"


@pytest.fixture
def locked(client, monkeypatch):
    """The client without the bypass that all other tests use."""
    app.dependency_overrides.pop(require_admin)
    monkeypatch.setattr(admin_pin, "attempts", admin_pin.AttemptLimit())
    return client


@pytest.fixture
def clock(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(admin_pin, "monotonic", lambda: now[0])
    return now


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _setup(client, pin: str = PIN) -> str:
    response = client.post("/admin/setup", json={"pin": pin})
    assert response.status_code == 201
    return response.json()["token"]


def _login(client, pin: str):
    return client.post("/admin/login", json={"pin": pin})


def _status(client, token: str | None = None) -> dict:
    headers = _auth(token) if token else {}
    return client.get("/admin/status", headers=headers).json()


def test_the_first_visit_sets_the_pin_and_unlocks(locked):
    assert _status(locked) == {"configured": False, "unlocked": False}
    token = _setup(locked)
    assert _status(locked) == {"configured": True, "unlocked": False}
    assert _status(locked, token) == {"configured": True, "unlocked": True}


def test_the_pin_can_be_set_only_once(locked):
    _setup(locked)
    response = locked.post("/admin/setup", json={"pin": "1111"})
    assert response.status_code == 409
    assert _login(locked, "1111").status_code == 401
    assert _login(locked, PIN).status_code == 200


@pytest.mark.parametrize("pin", ["123", "123456789", "12a4", "", "١٢٣٤"])
def test_only_four_to_eight_digits_are_accepted(locked, pin):
    assert locked.post("/admin/setup", json={"pin": pin}).status_code == 422
    assert _status(locked)["configured"] is False


def test_login_before_the_pin_is_set(locked):
    assert _login(locked, PIN).status_code == 409


def test_login(locked):
    _setup(locked)
    wrong = _login(locked, "0000")
    assert wrong.status_code == 401
    assert wrong.json() == {"detail": "Die PIN ist falsch.", "code": "wrong_pin"}
    assert _status(locked, _login(locked, PIN).json()["token"])["unlocked"] is True


def test_five_wrong_entries_lock_the_entry_for_a_minute(locked, clock):
    token = _setup(locked)
    for _ in range(5):
        assert _login(locked, "0000").status_code == 401
    # Not even the right PIN helps, otherwise trying would go on.
    assert _login(locked, PIN).status_code == 429
    change = {"current_pin": PIN, "new_pin": "1111"}
    response = locked.put("/admin/pin", json=change, headers=_auth(token))
    assert response.status_code == 429
    assert _status(locked, token)["unlocked"] is True

    clock[0] += 59
    assert _login(locked, PIN).status_code == 429
    clock[0] += 1
    assert _login(locked, "0000").status_code == 401  # a full set of attempts again
    assert _login(locked, PIN).status_code == 200


def test_the_right_pin_resets_the_wrong_entries(locked, clock):
    _setup(locked)
    for _ in range(3):
        for _ in range(4):
            assert _login(locked, "0000").status_code == 401
        assert _login(locked, PIN).status_code == 200


def test_a_new_pin_locks_the_other_browsers(locked):
    old = _setup(locked)
    change = {"current_pin": PIN, "new_pin": "13579"}
    assert locked.put("/admin/pin", json=change).status_code == 401

    wrong = locked.put(
        "/admin/pin", json={**change, "current_pin": "0000"}, headers=_auth(old)
    )
    assert (wrong.status_code, wrong.json()["code"]) == (401, "wrong_pin")

    response = locked.put("/admin/pin", json=change, headers=_auth(old))
    assert response.status_code == 200
    assert _status(locked, old)["unlocked"] is False
    assert _status(locked, response.json()["token"])["unlocked"] is True
    assert _login(locked, PIN).status_code == 401
    assert _login(locked, "13579").status_code == 200


def test_the_lock_opens_for_a_day(locked, monkeypatch):
    monkeypatch.setattr(admin_pin, "TOKEN_HOURS", -1)
    expired = _setup(locked)
    assert _status(locked, expired)["unlocked"] is False
    monkeypatch.undo()
    assert admin_pin.TOKEN_HOURS == 24


def test_a_token_of_the_phones_does_not_unlock(locked):
    _setup(locked)
    body = {"name": "Anna", "pin": "1234"}
    phone = locked.post("/mobile/auth/register", json=body).json()["token"]
    forged = jwt.encode(
        {"sub": "admin"}, "backsberger-open-dev-secret-key-2024", algorithm="HS256"
    )
    for token in (phone, forged, "rubbish"):
        assert _status(locked, token)["unlocked"] is False


GUARDED = [
    ("POST", "/players"),
    ("POST", "/tournaments"),
    ("POST", "/tournaments/1/clone"),
    ("POST", "/tournaments/1/start"),
    ("POST", "/tournaments/1/activate"),
    ("PATCH", "/tournaments/1"),
    ("DELETE", "/tournaments/1"),
]


@pytest.mark.parametrize(("method", "path"), GUARDED)
def test_changes_need_the_pin(locked, method, path):
    token = _setup(locked)
    refused = locked.request(method, path)
    assert (refused.status_code, refused.json()["code"]) == (401, "admin_required")
    # Behind the guard, the request fails for other reasons.
    allowed = locked.request(method, path, headers=_auth(token))
    assert allowed.status_code in (404, 422)


def test_the_phones_need_no_admin_pin(locked):
    _setup(locked)
    assert locked.get("/players").status_code == 200
    assert locked.get("/tournaments").status_code == 200
