from __future__ import annotations

from typing import Annotated, Literal, Self

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    FiniteFloat,
    TypeAdapter,
    model_validator,
)


class CameraInfo(BaseModel):
    index: int
    name: str
    number: int | None  # in the order of the calibration, as far as known
    ok: bool  # has a picture


class CameraDart(BaseModel):
    field: str  # T20, B, BE, 0
    sure: bool
    neighbours: list[str]  # nearest first


class CameraStatus(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    enabled: bool
    calibrated: bool
    state: str
    cameras: list[CameraInfo]
    error: str | None
    darts: list[CameraDart]  # since the last empty board


class CameraPicture(BaseModel):
    index: int
    name: str
    kind: str
    jpeg: str  # base64
    sharpness: float


class CameraPictures(BaseModel):
    pictures: list[CameraPicture]


class CameraModeRequest(BaseModel):
    mode: Literal["choose", "align", "off"]
    indexes: list[int] | None = None  # for align, in the order of the calibration

    @model_validator(mode="after")
    def _check_indexes(self) -> Self:
        if self.mode == "align" and len(set(self.indexes or [])) != 3:
            raise ValueError("three different cameras are needed")
        return self


class CameraExposures(BaseModel):
    exposures: list[float]


class CalibrateRequest(BaseModel):
    camera: int = Field(..., ge=0, le=2)
    clicks: Annotated[
        list[tuple[FiniteFloat, FiniteFloat]], Field(min_length=4, max_length=4)
    ]


class CalibrateResponse(BaseModel):
    error: str | None
    deviation: float | None  # in mm
    jpeg: str | None  # with the grid


class CameraEnabledRequest(BaseModel):
    enabled: bool


# ---- messages of the clients of /ws/camera ----

_Name = Annotated[str, Field(min_length=1, max_length=100)]
_Number = Annotated[int, Field(ge=0, le=10_000)]


class EntryMessage(BaseModel):
    type: Literal["entry"]
    client: _Name
    opened: bool
    game: _Name  # match:12, rumble:3, quickmatch:<id>
    leg: _Number
    visit: _Number  # number of visits of the leg that were already recorded


class RemoveMessage(BaseModel):
    type: Literal["remove"]
    dart: int


class BoardEmptyMessage(BaseModel):
    type: Literal["board_empty"]


class PingMessage(BaseModel):
    type: Literal["ping"]


CameraMessage = Annotated[
    EntryMessage | RemoveMessage | BoardEmptyMessage | PingMessage,
    Field(discriminator="type"),
]
camera_message = TypeAdapter(CameraMessage)
