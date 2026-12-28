"""Dart entry shared by matches and the Rumble."""

from __future__ import annotations

import logging
from dataclasses import dataclass, field

from sqlalchemy.ext.asyncio import AsyncSession

from app.exceptions import bad_request
from app.repositories.throw_profile_repo import get_throw_profile
from app.schemas.match import CheckoutSuggestionResponse, VisitRequest
from app.services.checkout_plans import (
    STANDARD_VALUES,
    PlanTexts,
    Route,
    ThrowValues,
    VisitSuggestions,
    suggest_visit,
)
from app.services.checkout_solver import DARTS_PER_VISIT
from app.services.match import (
    Dart,
    DartBand,
    dart_from_score,
    get_checkout_suggestion,
)

logger = logging.getLogger(__name__)

_BAND_MAP: dict[str, DartBand] = {
    "single": DartBand.SINGLE,
    "double": DartBand.DOUBLE,
    "triple": DartBand.TRIPLE,
    "bull": DartBand.BULL,
    "bullseye": DartBand.BULLSEYE,
    "miss": DartBand.MISS,
}


def _build_dart(score: int, bounce: bool, robin_hood: bool, band: str = "") -> Dart:
    """Build a Dart object from a raw score, special flags, and an explicit band.

    The explicit band avoids ambiguous inference: e.g. score=36 is both D18 and T12.
    If band is empty or unrecognised, the score is inferred via dart_from_score().
    """
    _miss = Dart(score=0, band=DartBand.MISS, number=0)

    if bounce:
        base = dart_from_score(score) if score > 0 else _miss
        return Dart(score=base.score, band=base.band, number=base.number, bounce=True)
    if robin_hood:
        base = dart_from_score(score) if score > 0 else _miss
        return Dart(
            score=base.score, band=base.band, number=base.number, robin_hood=True
        )
    if score == 0:
        return _miss

    explicit_band = _BAND_MAP.get(band)
    if explicit_band is not None:
        number = 0
        if explicit_band in (DartBand.BULL, DartBand.BULLSEYE):
            number = 25
        elif explicit_band == DartBand.SINGLE:
            number = score
        elif explicit_band == DartBand.DOUBLE:
            number = score // 2
        elif explicit_band == DartBand.TRIPLE:
            number = score // 3
        return Dart(score=score, band=explicit_band, number=number)

    return dart_from_score(score)


def parse_darts(body: VisitRequest) -> list[Dart]:
    """Build the three darts of a request."""
    if len(body.bounce_flags) != 3 or len(body.robin_hood_flags) != 3:
        raise bad_request(
            "bounce_flags and robin_hood_flags must each have exactly 3 elements.",
            "invalid_flags_length",
        )
    scores = [body.dart1, body.dart2, body.dart3]
    bands = body.dart_bands if len(body.dart_bands) == 3 else ["", "", ""]
    return [
        _build_dart(
            scores[i], body.bounce_flags[i], body.robin_hood_flags[i], bands[i]
        )
        for i in range(3)
    ]


async def _calculated_suggestions(
    db: AsyncSession, player_id: int | None, remaining: int, single_out: bool
) -> VisitSuggestions | None:
    """Suggestions for the accuracy of the player, or None if that fails.

    A guest without an id gets the standard values.
    """
    profile = None
    if player_id is not None:
        profile = await get_throw_profile(db, player_id)
    values = STANDARD_VALUES
    if profile is not None:
        values = ThrowValues(
            profile.sigma, profile.strong_sigma, frozenset(profile.strong_fields)
        )
    try:
        return await suggest_visit(values, remaining, single_out)
    except Exception:
        # The referee must be able to go on in any case.
        logger.exception("No calculated checkouts for player %s", player_id)
        return None


@dataclass(frozen=True)
class CheckoutAdvice:
    """Checkout fields of a match or Rumble state, see MatchStateResponse."""

    suggestion: CheckoutSuggestionResponse | None = None
    plan: PlanTexts | None = None
    finish_plan: PlanTexts = field(default_factory=dict)


def _to_response(route: Route | None) -> CheckoutSuggestionResponse | None:
    if route is None:
        return None
    return CheckoutSuggestionResponse(
        darts=route.darts,
        is_finish=route.leave == 0,
        leave=route.leave,
        text=route.text,
    )


def _other_finishes(calculated: VisitSuggestions, remaining: int) -> PlanTexts:
    """Finishes in this visit, without those that are the normal suggestion anyway."""
    finishes: PlanTexts = {
        darts_left: {
            score: text
            for score, text in texts.items()
            if text != calculated.later[darts_left].get(score)
        }
        for darts_left, texts in calculated.finish_later.items()
    }
    finish = calculated.finish_first
    if finish is not None and finish != calculated.first:
        finishes[DARTS_PER_VISIT] = {remaining: finish.text}
    return finishes


async def suggest_checkout(
    db: AsyncSession,
    player_id: int | None,
    remaining: int,
    single_out: bool,
    *,
    is_last_visit: bool = False,
) -> CheckoutAdvice:
    """Suggestions for three darts and for the rest of the visit.

    The normal suggestion minimises the visits of a whole leg, so it may set up a finish
    for a later visit. In the last visit of a limited number, only a finish in this
    visit counts. The fixed tables are the fallback if the calculation fails.
    """
    calculated = await _calculated_suggestions(db, player_id, remaining, single_out)
    if calculated is not None:
        if is_last_visit:
            return CheckoutAdvice(
                _to_response(calculated.finish_first), calculated.finish_later
            )
        return CheckoutAdvice(
            _to_response(calculated.first),
            calculated.later,
            _other_finishes(calculated, remaining),
        )

    from_table = get_checkout_suggestion(
        remaining=remaining, darts_remaining=3, single_out=single_out
    )
    if from_table is None:
        return CheckoutAdvice()
    return CheckoutAdvice(
        CheckoutSuggestionResponse(
            darts=from_table.darts,
            is_finish=from_table.is_finish,
            leave=from_table.leave,
            text=from_table.text,
        )
    )
