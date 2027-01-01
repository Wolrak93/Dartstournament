"""Setup and state of the cameras at the dartboard."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request

from app.routers.admin import require_admin
from app.schemas.camera import (
    CalibrateRequest,
    CalibrateResponse,
    CameraEnabledRequest,
    CameraExposures,
    CameraModeRequest,
    CameraPictures,
    CameraStatus,
)
from app.services.camera import camera


async def _keep_setup_alive(request: Request) -> None:
    """Every request does, except the status: the overview asks for it all the time.

    Otherwise a page loaded again during the setup would keep the webcam on.
    """
    if not request.url.path.endswith("/status"):
        camera.touch()


router = APIRouter(
    prefix="/camera",
    tags=["camera"],
    dependencies=[Depends(require_admin), Depends(_keep_setup_alive)],
)


@router.get("/status", response_model=CameraStatus)
async def get_status():
    return camera


@router.get("/pictures", response_model=CameraPictures)
async def get_pictures():
    return {"pictures": camera.setup_pictures()}


@router.post("/mode", response_model=CameraStatus)
async def set_mode(body: CameraModeRequest):
    match body.mode:
        case "choose":
            camera.choose()
        case "align":
            camera.align(body.indexes)
        case "off":
            camera.end_setup()
    return camera


@router.post("/exposure", response_model=CameraExposures)
async def lock_exposure():
    return {"exposures": await camera.lock_exposure()}


@router.post("/snapshot", response_model=CameraPictures)
async def take_snapshot():
    return {"pictures": await camera.take_snapshot()}


@router.post("/calibrate", response_model=CalibrateResponse)
async def calibrate(body: CalibrateRequest):
    return await camera.calibrate(body.camera, body.clicks)


@router.put("/calibration", response_model=CameraStatus)
async def save_calibration():
    await camera.save_calibration()
    return camera


@router.put("/enabled", response_model=CameraStatus)
async def set_enabled(body: CameraEnabledRequest):
    await camera.set_enabled(body.enabled)
    return camera


@router.post("/board-empty", response_model=CameraStatus)
async def report_empty_board():
    camera.report_empty_board()
    return camera
