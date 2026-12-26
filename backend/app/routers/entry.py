"""Dart entry shared by matches and the Rumble."""

from __future__ import annotations

import logging

from sqlalchemy.ext.asyncio import AsyncSession

from app.exceptions import bad_request
from app.repositories.throw_profile_repo import get_throw_profile
from app.schemas.match import CheckoutSuggestionResponse, VisitRequest
from app.services.checkout_plans import (
    STANDARD_VALUES,
    ThrowValues,
    VisitSuggestions,
    suggest_visit,
)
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
    db: AsyncSession, player_id: int, remaining: int, single_out: bool
) -> VisitSuggestions | None:
    """Suggestions for the accuracy of the player, or None if that fails."""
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
        logger.exception("No calculated checkouts for player %d", player_id)
        return None


async def suggest_checkout(
    db: AsyncSession,
    player_id: int,
    remaining: int,
    single_out: bool,
    *,
    is_last_visit: bool = False,
) -> tuple[CheckoutSuggestionResponse | None, dict[int, dict[int, str]] | None]:
    """Suggestion for three darts, and the calculated plan for the rest of the visit.

    The plan is None if the fixed tables are used: as a fallback, and for everybody in
    the last visit of a limited number. Calculated suggestions minimise the visits of a
    whole leg, so they may set up a finish for a visit that never comes.
    """
    calculated = None
    if not is_last_visit:
        calculated = await _calculated_suggestions(db, player_id, remaining, single_out)
    if calculated is not None:
        first = calculated.first
        if first is None:
            return None, calculated.later
        suggestion = CheckoutSuggestionResponse(
            darts=first.darts,
            is_finish=first.leave == 0,
            leave=first.leave,
            text=first.text,
        )
        return suggestion, calculated.later

    from_table = get_checkout_suggestion(
        remaining=remaining, darts_remaining=3, single_out=single_out
    )
    if from_table is None:
        return None, None
    suggestion = CheckoutSuggestionResponse(
        darts=from_table.darts,
        is_finish=from_table.is_finish,
        leave=from_table.leave,
        text=from_table.text,
    )
    return suggestion, None
