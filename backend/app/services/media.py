"""Player photos and walk-on music in user_input/."""

from __future__ import annotations

from pathlib import Path
from uuid import uuid4

_ROOT = Path(__file__).resolve().parents[3] / "user_input"
PICS_DIR = _ROOT / "pics"
SOUND_DIR = _ROOT / "sound"
MUSIC_DIR = _ROOT / "music"

_MP4_AUDIO_BRANDS = (b"M4A ", b"M4B ", b"mp41", b"mp42", b"isom", b"iso2")


def photo_suffix(data: bytes) -> str | None:
    """File extension by content, None if browsers cannot show it (e.g. HEIC)."""
    if data.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return ".webp"
    return None


def music_suffix(data: bytes) -> str | None:
    """File extension by content, None if browsers cannot play it."""
    # Without an ID3 tag, an MP3 starts with a frame: eleven set bits.
    if data.startswith(b"ID3") or (data[:1] == b"\xff" and data[1:2] >= b"\xe0"):
        return ".mp3"
    if data.startswith(b"RIFF") and data[8:12] == b"WAVE":
        return ".wav"
    if data[4:8] == b"ftyp" and data[8:12] in _MP4_AUDIO_BRANDS:
        return ".m4a"
    return None


def save_file(directory: Path, player_id: int, suffix: str, data: bytes) -> str:
    """Store under a new name: old files stay, and no browser shows an old photo."""
    directory.mkdir(parents=True, exist_ok=True)
    name = f"player-{player_id}-{uuid4().hex[:8]}{suffix}"
    (directory / name).write_bytes(data)
    return name
