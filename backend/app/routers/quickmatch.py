"""Calculations for the quickmatch, which runs in the browser. Nothing is saved."""

from __future__ import annotations

import numpy as np
from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.routers.entry import suggest_checkout
from app.schemas.quickmatch import (
    ComputerVisitRequest,
    ComputerVisitResponse,
    QuickmatchSuggestionRequest,
    QuickmatchSuggestionResponse,
    ThrownDartResponse,
)
from app.services.checkout_plans import ThrowValues, prepare_profile
from app.services.computer_player import spread_for_average, throw_visit

router = APIRouter(prefix="/quickmatch", tags=["quickmatch"])


@router.post("/suggestions", response_model=QuickmatchSuggestionResponse)
async def get_suggestions(
    body: QuickmatchSuggestionRequest, db: AsyncSession = Depends(get_db)
) -> QuickmatchSuggestionResponse:
    advice = await suggest_checkout(
        db, body.player_id, body.remaining, body.single_out
    )
    return QuickmatchSuggestionResponse(
        checkout_suggestion=advice.suggestion,
        checkout_plan=advice.plan,
        finish_plan=advice.finish_plan,
    )


@router.post("/computer-visit", response_model=ComputerVisitResponse)
async def throw_computer_visit(body: ComputerVisitRequest) -> ComputerVisitResponse:
    spread = spread_for_average(body.average)
    solutions = await prepare_profile(ThrowValues(spread, spread, frozenset()))
    darts = throw_visit(
        solutions[not body.single_out],
        spread,
        body.remaining,
        body.single_out,
        np.random.default_rng(),
    )
    return ComputerVisitResponse(
        darts=[ThrownDartResponse.model_validate(dart) for dart in darts]
    )
