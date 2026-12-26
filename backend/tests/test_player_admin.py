"""Player management: editing, uploads and the move of the texts into the database."""

from __future__ import annotations

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

import app.database as database
import app.routers.players as players_router
from app.main import app
from app.routers.admin import require_admin
from app.services import media

JPEG = b"\xff\xd8\xff\xe0" + b"photo"
PNG = b"\x89PNG\r\n\x1a\n" + b"photo"
WEBP = b"RIFF\x00\x00\x00\x00WEBP"
HEIC = b"\x00\x00\x00\x18ftypheic"
MP3_TAG = b"ID3\x04" + b"music"
MP3_FRAME = b"\xff\xfb\x90\x00"
WAV = b"RIFF\x00\x00\x00\x00WAVE"
M4A = b"\x00\x00\x00\x20ftypM4A "


@pytest.fixture(autouse=True)
def media_dirs(tmp_path, monkeypatch):
    """Never write into the real user_input/ folder."""
    monkeypatch.setattr(media, "PICS_DIR", tmp_path / "pics")
    monkeypatch.setattr(media, "MUSIC_DIR", tmp_path / "music")
    return tmp_path


def _create(client, name: str = "Lars", **fields) -> dict:
    response = client.post("/players", json={"name": name, **fields})
    assert response.status_code == 201, response.text
    return response.json()


def _patch(client, player_id: int, **fields):
    return client.patch(f"/players/{player_id}", json=fields)


# --- Creating and editing ---


def test_create_with_all_texts(client):
    player = _create(
        client,
        name="  Nina ",
        nickname="The Arrow",
        fun_fact=" wirft links ",
        best_performance="",
        championship_count=1,
        pin="1234",
    )
    assert player == {
        "id": player["id"],
        "name": "Nina",
        "photo_path": None,
        "music_path": None,
        "championship_count": 1,
        "nickname": "The Arrow",
        "fun_fact": "wirft links",
        "best_performance": None,
        "has_pin": True,
        "is_spectator": False,
    }
    login = {"player_id": player["id"], "pin": "1234"}
    token = client.post("/mobile/auth/login", json=login).json()["token"]
    me = client.get("/mobile/me", headers={"Authorization": f"Bearer {token}"}).json()
    assert (me["nickname"], me["fun_fact"]) == ("The Arrow", "wirft links")


def test_only_the_sent_fields_change(client):
    before = _create(client, nickname="Nordhornet", championship_count=2, pin="1234")
    response = _patch(client, before["id"], championship_count=3)
    assert response.status_code == 200
    assert response.json() == {**before, "championship_count": 3}
    assert client.get(f"/players/{before['id']}").json() == response.json()

    # The PIN is still the old one.
    login = {"player_id": before["id"], "pin": "1234"}
    assert client.post("/mobile/auth/login", json=login).status_code == 200
    assert _patch(client, before["id"], pin="9876").status_code == 200
    assert client.post("/mobile/auth/login", json=login).status_code == 401


def test_a_text_can_be_cleared(client):
    player = _create(client, nickname="Nordhornet", fun_fact="laut")
    changed = _patch(client, player["id"], nickname=" ", fun_fact=None).json()
    assert (changed["nickname"], changed["fun_fact"]) == (None, None)


@pytest.mark.parametrize(
    "fields",
    [
        {"name": "  "},
        {"name": None},
        {"championship_count": -1},
        {"championship_count": None},
        {"pin": "123"},
        {"pin": None},
        {"nickname": "x" * 51},
        {"fun_fact": "x" * 201},
    ],
)
def test_invalid_values_are_refused(client, fields):
    before = _create(client)
    assert _patch(client, before["id"], **fields).status_code == 422
    assert client.get(f"/players/{before['id']}").json() == before


def test_names_stay_unique(client):
    lars = _create(client, "Lars")
    _create(client, "Jörg")
    body = {"name": "Anna", "pin": "1234"}
    assert client.post("/mobile/auth/register", json=body).status_code == 201
    for name in ("jÖRG", "anna "):
        refused = client.post("/players", json={"name": name})
        assert (refused.status_code, refused.json()["code"]) == (409, "name_taken")
        assert _patch(client, lars["id"], name=name).status_code == 409
    # The own name in another case is fine.
    assert _patch(client, lars["id"], name="LARS").json()["name"] == "LARS"


def test_joachim_keeps_his_name_and_with_it_his_right_as_referee(client):
    joachim = _create(client, "Joachim")
    response = _patch(client, joachim["id"], name="Jo")
    assert (response.status_code, response.json()["code"]) == (409, "head_referee_name")
    changed = _patch(client, joachim["id"], name="Joachim", championship_count=3)
    assert changed.json()["championship_count"] == 3


def test_unknown_player(client):
    assert _patch(client, 99, championship_count=1).status_code == 404
    assert client.put("/players/99/photo", content=JPEG).status_code == 404
    assert client.put("/players/99/music", content=MP3_TAG).status_code == 404


def test_changes_need_the_admin_pin(client):
    app.dependency_overrides.pop(require_admin)
    for method, path in (
        ("PATCH", "/players/1"),
        ("PUT", "/players/1/photo"),
        ("PUT", "/players/1/music"),
    ):
        assert client.request(method, path).json()["code"] == "admin_required"


# --- Uploads ---


@pytest.mark.parametrize(
    ("kind", "folder", "data", "suffix"),
    [
        ("photo", "pics", JPEG, ".jpg"),
        ("photo", "pics", PNG, ".png"),
        ("photo", "pics", WEBP, ".webp"),
        ("music", "music", MP3_TAG, ".mp3"),
        ("music", "music", MP3_FRAME, ".mp3"),
        ("music", "music", WAV, ".wav"),
        ("music", "music", M4A, ".m4a"),
    ],
)
def test_uploads_get_new_names_and_keep_the_old_files(
    client, media_dirs, kind, folder, data, suffix
):
    player = _create(client)
    names = []
    for content in (data, data + b"second"):
        response = client.put(f"/players/{player['id']}/{kind}", content=content)
        assert response.status_code == 200
        names.append(response.json()[f"{kind}_path"])
        assert names[-1].endswith(suffix)
        assert (media_dirs / folder / names[-1]).read_bytes() == content
    assert len(set(names)) == 2
    assert (media_dirs / folder / names[0]).read_bytes() == data


@pytest.mark.parametrize(
    ("kind", "data"),
    [
        ("photo", HEIC),
        ("photo", b"<svg></svg>"),
        ("photo", MP3_TAG),
        ("photo", b""),
        ("music", HEIC),
        ("music", JPEG),
        ("music", b""),
    ],
)
def test_other_files_are_refused(client, media_dirs, kind, data):
    player = _create(client)
    response = client.put(f"/players/{player['id']}/{kind}", content=data)
    assert response.status_code == 415
    assert "Bitte" in response.json()["detail"]
    assert client.get(f"/players/{player['id']}").json() == player
    assert not (media_dirs / "pics").exists()
    assert not (media_dirs / "music").exists()


def test_large_files_are_refused(client, monkeypatch):
    assert players_router.MAX_PHOTO_BYTES == 10 * 1024 * 1024
    assert players_router.MAX_MUSIC_BYTES == 30 * 1024 * 1024
    monkeypatch.setattr(players_router, "MAX_PHOTO_BYTES", len(JPEG))
    player = _create(client)
    path = f"/players/{player['id']}/photo"
    assert client.put(path, content=JPEG).status_code == 200
    assert client.put(path, content=JPEG + b"x").status_code == 413


# --- Move of the texts into the database ---


async def test_the_texts_move_into_the_database_only_once(tmp_path, monkeypatch):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path.as_posix()}/old.db")
    monkeypatch.setattr(database, "engine", engine)

    async def rows() -> dict[str, tuple]:
        query = "SELECT name, nickname, fun_fact, best_performance FROM players"
        async with engine.connect() as conn:
            return {row[0]: tuple(row[1:]) for row in await conn.execute(text(query))}

    async with engine.begin() as conn:
        await conn.execute(
            text("CREATE TABLE players (id INTEGER PRIMARY KEY, name VARCHAR(100))")
        )
        await conn.execute(text("INSERT INTO players (name) VALUES ('Lars'), ('Gast')"))

    await database.init_db()
    known = database.load_player_profiles()["Lars"]
    assert await rows() == {
        "Lars": (known["nickname"], known["fun_fact"], known["best_performance"]),
        "Gast": (None, None, None),
    }

    async with engine.begin() as conn:
        await conn.execute(text("UPDATE players SET nickname = NULL, fun_fact = 'neu'"))
    await database.init_db()
    assert (await rows())["Lars"] == (None, "neu", known["best_performance"])
    await engine.dispose()
