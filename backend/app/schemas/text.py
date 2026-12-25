"""Shared types for optional texts."""

from typing import Annotated

from pydantic import AfterValidator, StringConstraints


def optional_text(max_length: int) -> object:
    """Trimmed text; an empty one is stored as None."""
    constraints = StringConstraints(strip_whitespace=True, max_length=max_length)
    return Annotated[str, constraints, AfterValidator(lambda text: text or None)] | None
