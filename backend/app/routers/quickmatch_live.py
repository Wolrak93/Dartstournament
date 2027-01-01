"""The phones enter the darts of the quickmatch that runs on the main screen."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from app.models.player import Player
from app.routers.mobile import get_current_player
from app.schemas.quickmatch_live import (
    LiveQuickmatchResponse,
    QuickmatchAction,
    QuickmatchPendingDarts,
)
from app.services.quickmatch_live import quickmatch_live

router = APIRouter(prefix="/mobile/quickmatch", tags=["quickmatch"])


@router.get(
    "",
    response_model=LiveQuickmatchResponse,
    dependencies=[Depends(get_current_player)],
)
async def get_live_quickmatch() -> LiveQuickmatchResponse:
    return LiveQuickmatchResponse(quickmatch=quickmatch_live.view())


@router.put("/control", status_code=204)
async def claim_control(player: Player = Depends(get_current_player)) -> None:
    """Everybody may take the entry over, also from another phone."""
    quickmatch_live.claim(player)


@router.delete("/control", status_code=204)
async def release_control(player: Player = Depends(get_current_player)) -> None:
    quickmatch_live.release(player)


@router.post("/darts", status_code=204)
async def show_pending_darts(
    body: QuickmatchPendingDarts, player: Player = Depends(get_current_player)
) -> None:
    quickmatch_live.show_darts(player, body)


@router.post("/actions", status_code=204)
async def act(
    body: QuickmatchAction, player: Player = Depends(get_current_player)
) -> None:
    """Answered when the main screen has carried the action out."""
    await quickmatch_live.act(player, body)
