from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints

Name = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
]
Titles = Annotated[int, Field(ge=0, le=99)]
Pin = Annotated[str, Field(pattern=r"^[0-9]{4}$")]


def _optional_text(max_length: int) -> object:
    """Trimmed text; an empty one is stored as None."""
    constraints = StringConstraints(strip_whitespace=True, max_length=max_length)
    return Annotated[str, constraints, AfterValidator(lambda text: text or None)] | None


Nickname = _optional_text(50)
LongText = _optional_text(200)


class PlayerCreate(BaseModel):
    name: Name
    photo_path: str | None = None
    music_path: str | None = None
    championship_count: Titles = 0
    nickname: Nickname = None
    fun_fact: LongText = None
    best_performance: LongText = None
    pin: Pin | None = None


class PlayerUpdate(BaseModel):
    """Only the sent fields are changed; the defaults are never used."""

    name: Name = ""
    championship_count: Titles = 0
    nickname: Nickname = None
    fun_fact: LongText = None
    best_performance: LongText = None
    pin: Pin = ""


class PlayerRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    photo_path: str | None
    music_path: str | None
    championship_count: int
    nickname: str | None
    fun_fact: str | None
    best_performance: str | None
    has_pin: bool  # the PIN itself never leaves the server
    is_spectator: bool
